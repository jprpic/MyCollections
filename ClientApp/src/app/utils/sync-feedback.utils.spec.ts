import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    SYNC_FAILED_MESSAGE,
    SYNC_LOCAL_ONLY_MESSAGE,
    SYNC_OFFLINE_MESSAGE,
    SYNC_PENDING_MESSAGE,
    SYNC_SYNCED_MESSAGE,
    describeMenuSyncState,
    describeSyncState,
    isConfirmedOffline,
    summarizeSyncState,
} from './sync-feedback.utils';

describe('sync feedback utils', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('summarizes an empty outbox as synced, queued operations as pending, and any failure as failed', () => {
        expect(summarizeSyncState([])).toBe('synced');
        expect(summarizeSyncState([{ failed: false }, { failed: false }])).toBe('pending');
        expect(summarizeSyncState([{ failed: false }, { failed: true }])).toBe('failed');
        expect(summarizeSyncState([{ failed: true }])).toBe('failed');
    });

    it('hides the marker when there are no unsynced changes', () => {
        expect(describeSyncState({ state: 'synced', offline: false }))
            .toEqual({ unsynced: false, message: '' });
        expect(describeSyncState({ state: 'synced', offline: true }))
            .toEqual({ unsynced: false, message: '' });
        expect(describeSyncState({ state: 'pending', offline: false }))
            .toEqual({ unsynced: false, message: '' });
    });

    it('shows the failed marker while online and the offline marker only when confirmed offline', () => {
        expect(describeSyncState({ state: 'failed', offline: false }))
            .toEqual({ unsynced: true, message: SYNC_FAILED_MESSAGE });
        expect(describeSyncState({ state: 'failed', offline: true }))
            .toEqual({ unsynced: true, message: SYNC_OFFLINE_MESSAGE });
        expect(describeSyncState({ state: 'pending', offline: true }))
            .toEqual({ unsynced: true, message: SYNC_OFFLINE_MESSAGE });
    });

    it('describes the menu sync state for guest, synced, pending, failed, and offline states', () => {
        expect(describeMenuSyncState({ signedIn: false, state: 'pending', offline: false }))
            .toBe(SYNC_LOCAL_ONLY_MESSAGE);
        expect(describeMenuSyncState({ signedIn: false, state: 'failed', offline: true }))
            .toBe(SYNC_LOCAL_ONLY_MESSAGE);
        expect(describeMenuSyncState({ signedIn: true, state: 'synced', offline: false }))
            .toBe(SYNC_SYNCED_MESSAGE);
        expect(describeMenuSyncState({ signedIn: true, state: 'pending', offline: false }))
            .toBe(SYNC_PENDING_MESSAGE);
        expect(describeMenuSyncState({ signedIn: true, state: 'failed', offline: false }))
            .toBe(SYNC_FAILED_MESSAGE);
        expect(describeMenuSyncState({ signedIn: true, state: 'pending', offline: true }))
            .toBe(SYNC_OFFLINE_MESSAGE);
        expect(describeMenuSyncState({ signedIn: true, state: 'failed', offline: true }))
            .toBe(SYNC_OFFLINE_MESSAGE);
    });

    it('reports confirmed offline only when navigator.onLine is false', () => {
        vi.stubGlobal('navigator', { onLine: true });
        expect(isConfirmedOffline()).toBe(false);
        vi.stubGlobal('navigator', { onLine: false });
        expect(isConfirmedOffline()).toBe(true);
    });
});
