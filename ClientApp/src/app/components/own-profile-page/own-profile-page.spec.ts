import '@angular/compiler';
import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Profile, UpdateProfileInput, UpdateProfileResult } from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { RefreshOutcome } from '../../services/owner-scope.service';
import { OwnerScopeService } from '../../services/owner-scope.service';
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import { OwnProfilePageComponent } from './own-profile-page';

describe('OwnProfilePageComponent', () => {
    let ensureSignedIn: ReturnType<
        typeof vi.fn<(action: string, returnTarget?: string) => Promise<SignInGateOutcome>>
    >;
    let getProfile: ReturnType<typeof vi.fn<() => Promise<Profile | null>>>;
    let updateProfile: ReturnType<
        typeof vi.fn<(input: UpdateProfileInput) => Promise<UpdateProfileResult>>
    >;
    let refreshData: ReturnType<typeof vi.fn<() => Promise<RefreshOutcome>>>;
    let ownerId: WritableSignal<string>;
    let refreshVersion: WritableSignal<number>;

    const ada: Profile = { id: 'account-a', displayName: 'Ada' };

    beforeEach(async () => {
        TestBed.resetTestingModule();
        ensureSignedIn = vi.fn(async (): Promise<SignInGateOutcome> => 'signed-in');
        getProfile = vi.fn(async (): Promise<Profile | null> => ada);
        updateProfile = vi.fn(async (input: UpdateProfileInput): Promise<UpdateProfileResult> => ({
            status: 'saved',
            profile: { id: 'account-a', displayName: input.displayName.trim() },
        }));
        refreshData = vi.fn(async (): Promise<RefreshOutcome> => 'refreshed');
        ownerId = signal('account-a');
        refreshVersion = signal(0);
        await TestBed.configureTestingModule({
            imports: [OwnProfilePageComponent],
            providers: [
                provideRouter([{ path: 'profile', component: OwnProfilePageComponent }]),
                { provide: SignInGateService, useValue: { ensureSignedIn } },
                { provide: LibraryService, useValue: { getProfile, updateProfile } },
                {
                    provide: OwnerScopeService,
                    useValue: {
                        activeOwnerId: ownerId.asReadonly(),
                        refreshVersion: refreshVersion.asReadonly(),
                        refreshData,
                    },
                },
            ],
        }).compileComponents();
    });

    async function settle(fixture: ComponentFixture<OwnProfilePageComponent>): Promise<void> {
        for (let round = 0; round < 2; round++) {
            await fixture.whenStable();
            fixture.detectChanges();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        await fixture.whenStable();
        fixture.detectChanges();
    }

    async function render(): Promise<{
        fixture: ComponentFixture<OwnProfilePageComponent>;
        host: HTMLElement;
    }> {
        const fixture = TestBed.createComponent(OwnProfilePageComponent);
        fixture.detectChanges();
        await settle(fixture);
        return { fixture, host: fixture.nativeElement as HTMLElement };
    }

    function typeName(
        fixture: ComponentFixture<OwnProfilePageComponent>,
        host: HTMLElement,
        value: string,
    ): void {
        const input = host.querySelector<HTMLInputElement>('#profile-display-name')!;
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
    }

    function submit(fixture: ComponentFixture<OwnProfilePageComponent>, host: HTMLElement): void {
        host.querySelector('form')?.dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
        );
        fixture.detectChanges();
    }

    it('gates the page, loads the local profile, and links to the public profile', async () => {
        const { host } = await render();

        expect(ensureSignedIn).toHaveBeenCalledWith('view your profile', '/profile');
        expect(getProfile).toHaveBeenCalled();
        expect(host.querySelector('#own-profile-title')?.textContent).toContain('Your profile');
        expect(host.querySelector('.back-link')?.getAttribute('href')).toBe('/');
        const input = host.querySelector<HTMLInputElement>('#profile-display-name')!;
        expect(input.value).toBe('Ada');
        const link = host.querySelector<HTMLAnchorElement>('.profile-public-link')!;
        expect(link.textContent).toContain('View public profile');
        expect(link.getAttribute('href')).toBe('/u/account-a');
    });

    it('shows a signed-out panel when the gate is cancelled and signs in from it', async () => {
        ensureSignedIn
            .mockResolvedValueOnce('cancelled')
            .mockResolvedValueOnce('signed-in');
        const { fixture, host } = await render();

        expect(host.querySelector('.profile-signed-out-message')?.textContent)
            .toBe('Sign in to view your profile.');
        expect(getProfile).not.toHaveBeenCalled();
        expect(host.querySelector('#profile-display-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.profile-sign-in-button')!.click();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(getProfile).toHaveBeenCalledTimes(1);
        expect(host.querySelector<HTMLInputElement>('#profile-display-name')?.value).toBe('Ada');
    });

    it('stops without reading when the gate redirects to Google', async () => {
        ensureSignedIn.mockResolvedValueOnce('redirected');
        const { host } = await render();

        expect(getProfile).not.toHaveBeenCalled();
        expect(host.querySelector('.profile-loading')?.getAttribute('role')).toBe('status');
        expect(host.querySelector('.profile-unavailable')).toBeNull();
    });

    it('refreshes once when the local profile is missing and renders when it arrives', async () => {
        getProfile
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(ada);
        const { host } = await render();

        expect(refreshData).toHaveBeenCalledTimes(1);
        expect(getProfile).toHaveBeenCalledTimes(2);
        expect(host.querySelector<HTMLInputElement>('#profile-display-name')?.value).toBe('Ada');
        expect(host.querySelector('.profile-unavailable')).toBeNull();
    });

    it('shows an unavailable panel with Retry when the profile is still missing after refresh', async () => {
        getProfile
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(ada);
        const { fixture, host } = await render();

        const alert = host.querySelector('.profile-unavailable-message');
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toBe('Could not load your profile.');
        expect(host.querySelector('#profile-display-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.profile-retry-button')!.click();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(host.querySelector<HTMLInputElement>('#profile-display-name')?.value).toBe('Ada');
    });

    it('saves a changed trimmed display name and shows a saved notice', async () => {
        const { fixture, host } = await render();

        typeName(fixture, host, '  Ada Lovelace  ');
        submit(fixture, host);
        await settle(fixture);

        expect(updateProfile).toHaveBeenCalledWith({ displayName: '  Ada Lovelace  ' });
        expect(host.querySelector<HTMLInputElement>('#profile-display-name')?.value)
            .toBe('Ada Lovelace');
        const notice = host.querySelector('.profile-saved');
        expect(notice?.getAttribute('role')).toBe('status');
        expect(notice?.textContent).toBe('Display name saved.');
        expect(host.querySelector('.profile-error')).toBeNull();
    });

    it('shows an inline error for a blank display name without saving twice', async () => {
        updateProfile.mockResolvedValueOnce({ status: 'invalid-name' });
        const { fixture, host } = await render();

        typeName(fixture, host, '   ');
        submit(fixture, host);
        await settle(fixture);

        const error = host.querySelector('.profile-error');
        expect(error?.getAttribute('role')).toBe('alert');
        expect(error?.textContent).toBe('Enter a display name.');
        expect(host.querySelector<HTMLInputElement>('#profile-display-name')?.value).toBe('   ');
        expect(host.querySelector('.profile-saved')).toBeNull();
    });

    it('keeps the draft and shows a quiet alert when saving fails unexpectedly', async () => {
        updateProfile.mockRejectedValueOnce(new Error('offline'));
        const { fixture, host } = await render();

        typeName(fixture, host, 'Ada Lovelace');
        submit(fixture, host);
        await settle(fixture);

        const error = host.querySelector('.profile-error');
        expect(error?.getAttribute('role')).toBe('alert');
        expect(error?.textContent).toBe('Could not save your display name.');
        expect(host.querySelector<HTMLInputElement>('#profile-display-name')?.value)
            .toBe('Ada Lovelace');
        expect(host.querySelector('#profile-display-name')).not.toBeNull();
    });

    it('switches to signed-out or unavailable when a save reports it', async () => {
        updateProfile.mockResolvedValueOnce({ status: 'not-signed-in' });
        const first = await render();

        typeName(first.fixture, first.host, 'Changed');
        submit(first.fixture, first.host);
        await settle(first.fixture);
        expect(first.host.querySelector('.profile-signed-out-message')?.textContent)
            .toBe('Sign in to view your profile.');

        TestBed.resetTestingModule();
        ensureSignedIn = vi.fn(async (): Promise<SignInGateOutcome> => 'signed-in');
        getProfile = vi.fn(async (): Promise<Profile | null> => ada);
        updateProfile = vi.fn(async (): Promise<UpdateProfileResult> => ({
            status: 'profile-unavailable',
        }));
        refreshData = vi.fn(async (): Promise<RefreshOutcome> => 'refreshed');
        ownerId = signal('account-a');
        refreshVersion = signal(0);
        await TestBed.configureTestingModule({
            imports: [OwnProfilePageComponent],
            providers: [
                provideRouter([{ path: 'profile', component: OwnProfilePageComponent }]),
                { provide: SignInGateService, useValue: { ensureSignedIn } },
                { provide: LibraryService, useValue: { getProfile, updateProfile } },
                {
                    provide: OwnerScopeService,
                    useValue: {
                        activeOwnerId: ownerId.asReadonly(),
                        refreshVersion: refreshVersion.asReadonly(),
                        refreshData,
                    },
                },
            ],
        }).compileComponents();
        const second = await render();

        typeName(second.fixture, second.host, 'Changed');
        submit(second.fixture, second.host);
        await settle(second.fixture);
        expect(second.host.querySelector('.profile-unavailable-message')?.textContent)
            .toBe('Could not load your profile.');
    });

    it('updates a clean draft on refresh but keeps an unsaved edit', async () => {
        const { fixture, host } = await render();

        getProfile.mockResolvedValueOnce({ id: 'account-a', displayName: 'Ada Lovelace' });
        refreshVersion.set(1);
        await settle(fixture);

        expect(host.querySelector<HTMLInputElement>('#profile-display-name')?.value)
            .toBe('Ada Lovelace');

        typeName(fixture, host, 'My unsaved edit');
        getProfile.mockResolvedValueOnce({ id: 'account-a', displayName: 'Grace' });
        refreshVersion.set(2);
        await settle(fixture);

        expect(host.querySelector<HTMLInputElement>('#profile-display-name')?.value)
            .toBe('My unsaved edit');
    });

    it('re-opens the page when the active owner changes', async () => {
        ensureSignedIn
            .mockResolvedValueOnce('signed-in')
            .mockResolvedValueOnce('cancelled');
        const { fixture, host } = await render();
        expect(host.querySelector('#profile-display-name')).not.toBeNull();

        ownerId.set('guest');
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.profile-signed-out-message')?.textContent)
            .toBe('Sign in to view your profile.');
    });
});
