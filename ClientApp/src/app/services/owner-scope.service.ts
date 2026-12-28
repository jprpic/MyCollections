import { DestroyRef, Injectable, Signal, effect, inject, signal, untracked } from '@angular/core';

import { GUEST_OWNER_ID, SyncState } from '../models/sync.model';
import { summarizeSyncState } from '../utils/sync-feedback.utils';
import { AuthService } from './auth.service';
import { SyncEngine } from './sync-engine';
import { SyncRepository } from './sync-repository';
import { SyncWrites } from './sync-writes';

export { GUEST_OWNER_ID } from '../models/sync.model';
export const SESSION_RESTORE_TIMEOUT_MS = 5_000;
export const REFRESH_TIMEOUT_MS = 10_000;

export type RefreshOutcome = 'guest' | 'refreshed' | 'failed' | 'timed-out';

interface InFlightRefresh {
    promise: Promise<RefreshOutcome>;
}

/**
 * Owns the active owner scope. A guest starts in the guest scope; once auth settles
 * with an account, guest data is claimed into that account in one transaction before
 * the scope switches, and signing out returns to the guest scope without touching the
 * account's local records. It also owns the bounded refresh pass, its automatic
 * triggers, the refresh version screens re-read on, and the derived sync state.
 */
@Injectable({ providedIn: 'root' })
export class OwnerScopeService {
    private readonly auth = inject(AuthService);
    private readonly writes = inject(SyncWrites);
    private readonly syncEngine = inject(SyncEngine);
    private readonly repository = inject(SyncRepository);
    private readonly destroyRef = inject(DestroyRef);

    private readonly ownerId = signal(GUEST_OWNER_ID);
    readonly activeOwnerId: Signal<string> = this.ownerId.asReadonly();

    private readonly refreshVersionSignal = signal(0);
    readonly refreshVersion: Signal<number> = this.refreshVersionSignal.asReadonly();
    readonly syncVersion: Signal<number> = this.syncEngine.syncVersion;
    private readonly syncStateSignal = signal<SyncState>('synced');
    readonly syncState: Signal<SyncState> = this.syncStateSignal.asReadonly();
    private readonly offlineSignal = signal<boolean>(
        typeof navigator !== 'undefined' && navigator.onLine === false,
    );
    readonly offline: Signal<boolean> = this.offlineSignal.asReadonly();

    private initialSettled = false;
    private readonly initialResolved: Promise<void>;
    private resolveInitial!: () => void;
    private restoreTimer: ReturnType<typeof setTimeout> | null = null;
    private transitionChain: Promise<void> = Promise.resolve();
    private readonly pendingTransitions = new Map<string, Promise<void>>();
    private inFlightRefresh: InFlightRefresh | null = null;
    private syncStateRead = 0;

    constructor() {
        this.initialResolved = new Promise<void>((resolve) => {
            this.resolveInitial = resolve;
        });
        this.restoreTimer = setTimeout(() => {
            this.settleInitial();
        }, SESSION_RESTORE_TIMEOUT_MS);

        this.destroyRef.onDestroy(() => {
            this.settleInitial();
            document.removeEventListener('visibilitychange', this.handleVisibilityChange);
            window.removeEventListener('online', this.handleOnline);
            window.removeEventListener('offline', this.handleOffline);
        });
        document.addEventListener('visibilitychange', this.handleVisibilityChange);
        window.addEventListener('online', this.handleOnline);
        window.addEventListener('offline', this.handleOffline);

        effect(() => {
            const initialized = this.auth.initialized();
            const user = this.auth.user();
            if (!initialized) return;
            untracked(() => {
                this.settleInitial();
                void this.queueTransition(user?.id ?? GUEST_OWNER_ID).catch(() => undefined);
            });
        });

        effect(() => {
            const ownerId = this.ownerId();
            this.syncEngine.syncVersion();
            this.refreshVersionSignal();
            this.offlineSignal();
            untracked(() => {
                void this.readSyncState(ownerId);
            });
        });
    }

    /**
     * Resolves the owner id to use for a read or write: waits for the bounded initial
     * auth resolution and any pending transition or guest claim, then returns the
     * active scope. Re-checks auth state directly so callers are safe before the
     * reactive effect has run.
     */
    async resolveOwnerId(): Promise<string> {
        if (this.auth.initialized()) {
            this.settleInitial();
        } else {
            await this.initialResolved;
        }
        if (this.auth.initialized()) {
            const desired = this.auth.user()?.id ?? GUEST_OWNER_ID;
            await this.queueTransition(desired);
        }
        return this.ownerId();
    }

    /**
     * Runs one bounded refresh pass for the active owner: flushes queued and failed
     * writes, then pulls every stream. Overlapping callers share one in-flight pass and
     * outcome. The returned promise always settles within REFRESH_TIMEOUT_MS and never
     * rejects; a guest resolves 'guest' without touching the engine.
     */
    refreshData(): Promise<RefreshOutcome> {
        if (this.inFlightRefresh) return this.inFlightRefresh.promise;
        const pass = this.runRefreshPass();
        const bounded = this.boundRefresh(pass);
        const inFlight: InFlightRefresh = { promise: bounded };
        this.inFlightRefresh = inFlight;
        void bounded.then(() => {
            if (this.inFlightRefresh === inFlight) this.inFlightRefresh = null;
        });
        return bounded;
    }

    private settleInitial(): void {
        if (this.initialSettled) return;
        this.initialSettled = true;
        if (this.restoreTimer !== null) {
            clearTimeout(this.restoreTimer);
            this.restoreTimer = null;
        }
        this.resolveInitial();
    }

    private queueTransition(target: string): Promise<void> {
        const existing = this.pendingTransitions.get(target);
        if (existing) return existing;
        const transition = this.transitionChain.then(() => this.applyTransition(target));
        this.transitionChain = transition.catch(() => undefined);
        this.pendingTransitions.set(target, transition);
        const clear = (): void => {
            if (this.pendingTransitions.get(target) === transition) {
                this.pendingTransitions.delete(target);
            }
        };
        transition.then(clear, clear);
        return transition;
    }

    private async applyTransition(target: string): Promise<void> {
        if (target === GUEST_OWNER_ID) {
            this.ownerId.set(GUEST_OWNER_ID);
            return;
        }
        if (this.ownerId() === target) return;
        await this.writes.claimScope(GUEST_OWNER_ID, target);
        this.ownerId.set(target);
        void this.refreshData();
    }

    private async runRefreshPass(): Promise<RefreshOutcome> {
        let owner: string;
        try {
            owner = await this.resolveOwnerId();
        } catch {
            return 'failed';
        }
        if (owner === GUEST_OWNER_ID) return 'guest';

        try {
            await this.syncEngine.requestSync(owner);
            await this.syncEngine.pull(owner);
            return 'refreshed';
        } catch {
            return 'failed';
        } finally {
            if (this.ownerId() === owner) {
                this.refreshVersionSignal.update((value) => value + 1);
            }
        }
    }

    private boundRefresh(pass: Promise<RefreshOutcome>): Promise<RefreshOutcome> {
        return new Promise<RefreshOutcome>((resolve) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                resolve('timed-out');
            }, REFRESH_TIMEOUT_MS);
            const finish = (outcome: RefreshOutcome): void => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(outcome);
            };
            pass.then(finish, () => finish('failed'));
        });
    }

    private async readSyncState(ownerId: string): Promise<void> {
        const generation = ++this.syncStateRead;
        if (ownerId === GUEST_OWNER_ID) {
            if (this.ownerId() === GUEST_OWNER_ID) this.syncStateSignal.set('synced');
            return;
        }
        try {
            const operations = await this.repository.listOutbox(ownerId);
            if (generation !== this.syncStateRead) return;
            if (this.ownerId() !== ownerId) return;
            this.syncStateSignal.set(summarizeSyncState(operations));
        } catch {
            // Keep the last known sync state when the outbox cannot be read.
        }
    }

    private readonly handleVisibilityChange = (): void => {
        if (document.visibilityState === 'visible') void this.refreshData();
    };

    private readonly handleOnline = (): void => {
        this.offlineSignal.set(false);
        void this.refreshData();
    };

    private readonly handleOffline = (): void => {
        this.offlineSignal.set(true);
    };
}
