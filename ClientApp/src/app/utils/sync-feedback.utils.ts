import type { SyncState } from '../models/sync.model';

export type { SyncState } from '../models/sync.model';

export const SYNC_OFFLINE_MESSAGE = 'Offline. Changes are saved on this device.';
export const SYNC_FAILED_MESSAGE = 'Not synced yet. Changes are saved on this device.';
export const SYNC_PENDING_MESSAGE = 'Saving changes…';
export const SYNC_SYNCED_MESSAGE = 'All changes saved';
export const SYNC_LOCAL_ONLY_MESSAGE = 'Saved on this device only';

export function isConfirmedOffline(): boolean {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Summarizes an owner's outbox operations into one sync state: any failed operation
 * is failed, any remaining operation is pending, and an empty outbox is synced.
 */
export function summarizeSyncState(operations: readonly { failed: boolean }[]): SyncState {
    if (operations.some((operation) => operation.failed)) return 'failed';
    if (operations.length > 0) return 'pending';
    return 'synced';
}

/**
 * Decides whether a collection-level unsynced-change marker shows and what it says.
 * Pending changes only count while the device is confirmed offline, so a normal fast
 * save never flashes a marker.
 */
export function describeSyncState(input: {
    state: SyncState;
    offline: boolean;
}): { unsynced: boolean; message: string } {
    const unsynced = input.state === 'failed'
        || (input.state === 'pending' && input.offline);
    if (!unsynced) return { unsynced: false, message: '' };
    return {
        unsynced: true,
        message: input.offline ? SYNC_OFFLINE_MESSAGE : SYNC_FAILED_MESSAGE,
    };
}

/** Describes the current sync state for the menu's status line. */
export function describeMenuSyncState(input: {
    signedIn: boolean;
    state: SyncState;
    offline: boolean;
}): string {
    if (!input.signedIn) return SYNC_LOCAL_ONLY_MESSAGE;
    if (input.offline && (input.state === 'pending' || input.state === 'failed')) {
        return SYNC_OFFLINE_MESSAGE;
    }
    if (input.state === 'failed') return SYNC_FAILED_MESSAGE;
    if (input.state === 'pending') return SYNC_PENDING_MESSAGE;
    return SYNC_SYNCED_MESSAGE;
}
