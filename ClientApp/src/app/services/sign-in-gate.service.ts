import { Injectable, Signal, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import { AuthService } from './auth.service';
import { GUEST_OWNER_ID, OwnerScopeService } from './owner-scope.service';

export type SignInGateOutcome = 'signed-in' | 'cancelled' | 'redirected';

export interface SignInGateRequest {
    action: string;
    returnTarget: string;
}

interface PendingGate {
    request: SignInGateRequest;
    promise: Promise<SignInGateOutcome>;
    resolve: (outcome: SignInGateOutcome) => void;
}

/**
 * The single sign-in gate: account-requiring actions call `ensureSignedIn(action)`,
 * which opens one prompt naming the action. Cancelling leaves the guest untouched;
 * signing in continues the awaiting action.
 */
@Injectable({ providedIn: 'root' })
export class SignInGateService {
    private readonly ownerScope = inject(OwnerScopeService);
    private readonly auth = inject(AuthService);
    private readonly router = inject(Router);

    private readonly currentRequest = signal<SignInGateRequest | null>(null);
    readonly request: Signal<SignInGateRequest | null> = this.currentRequest.asReadonly();

    private pending: PendingGate | null = null;

    async ensureSignedIn(action: string, returnTarget?: string): Promise<SignInGateOutcome> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        if (ownerId !== GUEST_OWNER_ID) return 'signed-in';
        if (this.pending) return this.pending.promise;

        const request: SignInGateRequest = {
            action,
            returnTarget: returnTarget ?? this.router.url,
        };
        let resolvePending!: (outcome: SignInGateOutcome) => void;
        const promise = new Promise<SignInGateOutcome>((resolve) => {
            resolvePending = resolve;
        });
        this.pending = { request, promise, resolve: resolvePending };
        this.currentRequest.set(request);
        return promise;
    }

    async completeSignIn(): Promise<void> {
        await this.ownerScope.resolveOwnerId();
        if (this.ownerScope.activeOwnerId() === GUEST_OWNER_ID) {
            throw new Error('Sign-in did not complete. Your guest data is still safe on this device.');
        }
        const pending = this.pending;
        if (!pending) return;
        this.pending = null;
        this.currentRequest.set(null);
        pending.resolve('signed-in');
    }

    async startGoogleSignIn(): Promise<void> {
        const pending = this.pending;
        if (!pending) return;
        await this.auth.signInWithGoogle(pending.request.returnTarget);
        if (this.pending !== pending) return;
        this.pending = null;
        this.currentRequest.set(null);
        pending.resolve('redirected');
    }

    cancel(): void {
        const pending = this.pending;
        if (!pending) return;
        this.pending = null;
        this.currentRequest.set(null);
        pending.resolve('cancelled');
    }
}
