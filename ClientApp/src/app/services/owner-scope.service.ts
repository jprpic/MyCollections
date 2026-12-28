import { DestroyRef, Injectable, Signal, effect, inject, signal, untracked } from '@angular/core';

import { GUEST_OWNER_ID } from '../models/sync.model';
import { AuthService } from './auth.service';
import { SyncEngine } from './sync-engine';
import { SyncRepository } from './sync-repository';

export { GUEST_OWNER_ID } from '../models/sync.model';
export const SESSION_RESTORE_TIMEOUT_MS = 5_000;

/**
 * Owns the active owner scope. A guest starts in the guest scope; once auth settles
 * with an account, guest data is claimed into that account in one transaction before
 * the scope switches, and signing out returns to the guest scope without touching the
 * account's local records.
 */
@Injectable({ providedIn: 'root' })
export class OwnerScopeService {
    private readonly auth = inject(AuthService);
    private readonly repository = inject(SyncRepository);
    private readonly syncEngine = inject(SyncEngine);
    private readonly destroyRef = inject(DestroyRef);

    private readonly ownerId = signal(GUEST_OWNER_ID);
    readonly activeOwnerId: Signal<string> = this.ownerId.asReadonly();

    private initialSettled = false;
    private readonly initialResolved: Promise<void>;
    private resolveInitial!: () => void;
    private restoreTimer: ReturnType<typeof setTimeout> | null = null;
    private transitionChain: Promise<void> = Promise.resolve();
    private readonly pendingTransitions = new Map<string, Promise<void>>();

    constructor() {
        this.initialResolved = new Promise<void>((resolve) => {
            this.resolveInitial = resolve;
        });
        this.restoreTimer = setTimeout(() => {
            this.settleInitial();
        }, SESSION_RESTORE_TIMEOUT_MS);

        this.destroyRef.onDestroy(() => {
            this.settleInitial();
        });

        effect(() => {
            const initialized = this.auth.initialized();
            const user = this.auth.user();
            if (!initialized) return;
            untracked(() => {
                this.settleInitial();
                void this.queueTransition(user?.id ?? GUEST_OWNER_ID).catch(() => undefined);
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
        await this.repository.claimScope(GUEST_OWNER_ID, target);
        this.ownerId.set(target);
        void this.syncEngine.requestSync(target).catch(() => undefined);
    }
}
