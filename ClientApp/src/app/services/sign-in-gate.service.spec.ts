import '@angular/compiler';

import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import { GUEST_OWNER_ID, OwnerScopeService } from './owner-scope.service';
import { SignInGateService } from './sign-in-gate.service';

describe('SignInGateService', () => {
    let activeOwnerId: WritableSignal<string>;
    let resolveOwnerId: ReturnType<typeof vi.fn<() => Promise<string>>>;
    let signInWithGoogle: ReturnType<typeof vi.fn<(returnTarget?: string) => Promise<void>>>;
    let gate: SignInGateService;

    beforeEach(() => {
        TestBed.resetTestingModule();
        activeOwnerId = signal(GUEST_OWNER_ID);
        resolveOwnerId = vi.fn(async () => activeOwnerId());
        signInWithGoogle = vi.fn(async () => undefined);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: OwnerScopeService,
                    useValue: { activeOwnerId, resolveOwnerId },
                },
                { provide: AuthService, useValue: { signInWithGoogle } },
                { provide: Router, useValue: { url: '/collections/collection-1' } },
            ],
        });
        gate = TestBed.inject(SignInGateService);
    });

    it('resolves signed-in immediately without prompting when an account is active', async () => {
        activeOwnerId.set('account-a');
        resolveOwnerId.mockResolvedValue('account-a');

        await expect(gate.ensureSignedIn('share a collection')).resolves.toBe('signed-in');
        expect(gate.request()).toBeNull();
    });

    it('opens one prompt naming the action with the current route as the return target', async () => {
        const outcome = gate.ensureSignedIn('share a collection');
        await vi.waitFor(() => {
            expect(gate.request()).not.toBeNull();
        });

        expect(gate.request()).toEqual({
            action: 'share a collection',
            returnTarget: '/collections/collection-1',
        });
        expect(resolveOwnerId).toHaveBeenCalledOnce();

        gate.cancel();
        await expect(outcome).resolves.toBe('cancelled');
        expect(gate.request()).toBeNull();
        expect(activeOwnerId()).toBe(GUEST_OWNER_ID);
    });

    it('uses an explicit return target when given', async () => {
        const outcome = gate.ensureSignedIn('sync', '/bundles/bundle-1');
        await vi.waitFor(() => expect(gate.request()).not.toBeNull());
        expect(gate.request()?.returnTarget).toBe('/bundles/bundle-1');
        gate.cancel();
        await expect(outcome).resolves.toBe('cancelled');
    });

    it('shares one open prompt and outcome across concurrent callers', async () => {
        const first = gate.ensureSignedIn('first action');
        await vi.waitFor(() => expect(gate.request()).not.toBeNull());
        const second = gate.ensureSignedIn('second action', '/other');
        await Promise.resolve();
        await Promise.resolve();

        expect(gate.request()).toEqual({
            action: 'first action',
            returnTarget: '/collections/collection-1',
        });
        gate.cancel();
        await expect(Promise.all([first, second])).resolves.toEqual(['cancelled', 'cancelled']);
        expect(gate.request()).toBeNull();
    });

    it('waits for the scope transition before resolving completeSignIn as signed-in', async () => {
        const outcome = gate.ensureSignedIn('share a collection');
        await vi.waitFor(() => expect(gate.request()).not.toBeNull());

        let releaseScope!: () => void;
        resolveOwnerId.mockReturnValue(new Promise<string>((resolve) => {
            releaseScope = () => {
                activeOwnerId.set('account-a');
                resolve('account-a');
            };
        }));

        const completion = gate.completeSignIn();
        await Promise.resolve();
        expect(gate.request()).not.toBeNull();

        releaseScope();
        await expect(completion).resolves.toBeUndefined();
        await expect(outcome).resolves.toBe('signed-in');
        expect(gate.request()).toBeNull();
        expect(activeOwnerId()).toBe('account-a');
    });

    it('rejects completeSignIn and keeps the prompt open when the claim fails', async () => {
        const outcome = gate.ensureSignedIn('share a collection');
        await vi.waitFor(() => expect(gate.request()).not.toBeNull());
        resolveOwnerId.mockRejectedValueOnce(new Error('Claim failed'));

        await expect(gate.completeSignIn()).rejects.toThrow('Claim failed');
        expect(gate.request()).not.toBeNull();

        resolveOwnerId.mockImplementation(async () => {
            activeOwnerId.set('account-a');
            return 'account-a';
        });
        await gate.completeSignIn();
        await expect(outcome).resolves.toBe('signed-in');
        expect(gate.request()).toBeNull();
    });

    it('rejects completeSignIn when the scope is still guest after sign-in', async () => {
        const outcome = gate.ensureSignedIn('share a collection');
        await vi.waitFor(() => expect(gate.request()).not.toBeNull());

        await expect(gate.completeSignIn()).rejects.toThrow('Sign-in did not complete');
        expect(gate.request()).not.toBeNull();

        gate.cancel();
        await expect(outcome).resolves.toBe('cancelled');
    });

    it('passes the return target to Google sign-in and resolves redirected', async () => {
        const outcome = gate.ensureSignedIn('publish a bundle', '/bundles/bundle-1');
        await vi.waitFor(() => expect(gate.request()).not.toBeNull());

        await gate.startGoogleSignIn();
        expect(signInWithGoogle).toHaveBeenCalledWith('/bundles/bundle-1');
        await expect(outcome).resolves.toBe('redirected');
        expect(gate.request()).toBeNull();
    });

    it('keeps the prompt open when Google sign-in fails and is retryable', async () => {
        const outcome = gate.ensureSignedIn('publish a bundle', '/bundles/bundle-1');
        await vi.waitFor(() => expect(gate.request()).not.toBeNull());
        signInWithGoogle.mockRejectedValueOnce(new Error('OAuth unavailable'));

        await expect(gate.startGoogleSignIn()).rejects.toThrow('OAuth unavailable');
        expect(gate.request()).not.toBeNull();

        await gate.startGoogleSignIn();
        await expect(outcome).resolves.toBe('redirected');
        expect(gate.request()).toBeNull();
    });
});
