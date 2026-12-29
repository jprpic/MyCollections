import '@angular/compiler';

import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { User } from '@supabase/supabase-js';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import { environment } from '../../../environments/environment';
import { SyncState } from '../../models/sync.model';
import { AppUpdateService } from '../../services/app-update.service';
import { APP_VERSION_LOADER } from '../../services/app-version.service';
import { AuthService } from '../../services/auth.service';
import { OwnerScopeService, RefreshOutcome } from '../../services/owner-scope.service';
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import type { AppVersionInfo } from '../../utils/app-version.utils';
import { AppMenuComponent } from './app-menu';

describe('AppMenuComponent', () => {
    const testUser: User = {
        id: 'user-id',
        app_metadata: {},
        user_metadata: {},
        aud: 'authenticated',
        created_at: '2026-12-28T00:00:00.000Z',
        email: 'collector@mycollections.test',
    };
    let authService: {
        initialized: WritableSignal<boolean>;
        user: WritableSignal<User | null>;
        signInWithGoogle: ReturnType<typeof vi.fn<(returnTarget?: string) => Promise<void>>>;
        signInWithPassword: ReturnType<typeof vi.fn<(email: string, password: string) => Promise<void>>>;
        signOut: ReturnType<typeof vi.fn<() => Promise<void>>>;
    };
    let updateService: { reloadApp: ReturnType<typeof vi.fn<() => Promise<void>>> };
    let versionLoader: ReturnType<typeof vi.fn<() => Promise<AppVersionInfo | null>>>;
    let syncState: WritableSignal<SyncState>;
    let offline: WritableSignal<boolean>;
    let refreshData: ReturnType<typeof vi.fn<() => Promise<RefreshOutcome>>>;
    let ensureSignedIn: ReturnType<
        typeof vi.fn<(action: string, returnTarget?: string) => Promise<SignInGateOutcome>>
    >;
    let router: {
        url: string;
        navigateByUrl: ReturnType<typeof vi.fn<(url: string) => Promise<boolean>>>;
    };

    beforeEach(async () => {
        TestBed.resetTestingModule();
        Object.assign(environment, { localPasswordSignIn: false });
        authService = {
            initialized: signal(true),
            user: signal<User | null>(null),
            signInWithGoogle: vi.fn(async () => undefined),
            signInWithPassword: vi.fn(async () => undefined),
            signOut: vi.fn(async () => undefined),
        };
        updateService = { reloadApp: vi.fn(async () => undefined) };
        versionLoader = vi.fn(async () => null);
        syncState = signal<SyncState>('synced');
        offline = signal(false);
        refreshData = vi.fn(async (): Promise<RefreshOutcome> => 'refreshed');
        ensureSignedIn = vi.fn(async (): Promise<SignInGateOutcome> => 'signed-in');
        router = {
            url: '/collections/collection-1',
            navigateByUrl: vi.fn(async () => true),
        };

        await TestBed.configureTestingModule({
            imports: [AppMenuComponent],
            providers: [
                { provide: AuthService, useValue: authService },
                { provide: AppUpdateService, useValue: updateService },
                { provide: APP_VERSION_LOADER, useValue: versionLoader },
                {
                    provide: OwnerScopeService,
                    useValue: {
                        syncState: syncState.asReadonly(),
                        offline: offline.asReadonly(),
                        refreshData,
                    },
                },
                { provide: SignInGateService, useValue: { ensureSignedIn } },
                { provide: Router, useValue: router },
            ],
        }).compileComponents();
    });

    function openMenu(): { fixture: ReturnType<typeof TestBed.createComponent<AppMenuComponent>>; host: HTMLElement } {
        const fixture = TestBed.createComponent(AppMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector<HTMLButtonElement>('.menu-trigger')!.click();
        fixture.detectChanges();
        return { fixture, host };
    }

    it('shows a checking status until auth initializes', () => {
        authService.initialized.set(false);
        const { host } = openMenu();

        expect(host.querySelector('.account-status')?.textContent).toContain('Checking sign-in status');
    });

    it('shows the local password form and no Google button in development', () => {
        Object.assign(environment, { localPasswordSignIn: true });
        const { host } = openMenu();

        expect(host.querySelector('app-local-sign-in')).not.toBeNull();
        expect(host.querySelector('input[type="email"]')).not.toBeNull();
        expect(host.querySelector('input[type="password"]')).not.toBeNull();
        expect(host.querySelector('.account-action')).toBeNull();
        expect(host.textContent).not.toContain('Continue with Google');
        expect(host.querySelector('[data-menu-action="reload"]')).not.toBeNull();
    });

    it('signs in with the local password form from the menu', async () => {
        Object.assign(environment, { localPasswordSignIn: true });
        authService.signInWithPassword.mockImplementation(async () => {
            authService.user.set(testUser);
        });
        const { fixture, host } = openMenu();

        host.querySelector<HTMLInputElement>('input[type="email"]')!.value = '  collector@mycollections.test  ';
        host.querySelector<HTMLInputElement>('input[type="password"]')!.value = 'LocalCollector123!';
        host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(authService.signInWithPassword).toHaveBeenCalledWith(
            'collector@mycollections.test',
            'LocalCollector123!',
        );
        expect(host.textContent).toContain('Signed in as');
        expect(host.textContent).toContain('collector@mycollections.test');
    });

    it('shows Continue with Google in production and passes the current route', async () => {
        const { fixture, host } = openMenu();

        expect(host.querySelector('input[type="password"]')).toBeNull();
        const action = host.querySelector<HTMLButtonElement>('.account-action');
        expect(action?.textContent).toContain('Continue with Google');

        action!.click();
        await fixture.whenStable();

        expect(authService.signInWithGoogle).toHaveBeenCalledWith('/collections/collection-1');
    });

    it('falls back to the root route for Google sign-in and shows auth errors quietly', async () => {
        router.url = '';
        authService.signInWithGoogle.mockRejectedValueOnce(new Error('OAuth unavailable'));
        const { fixture, host } = openMenu();

        host.querySelector<HTMLButtonElement>('.account-action')!.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(authService.signInWithGoogle).toHaveBeenCalledWith('/');
        expect(host.querySelector('.account-error[role="alert"]')?.textContent)
            .toContain('OAuth unavailable');
        expect(host.querySelector('#app-menu-panel')).not.toBeNull();
    });

    it('shows the signed-in account and signs out closing the panel', async () => {
        authService.user.set(testUser);
        authService.signOut.mockImplementation(async () => {
            authService.user.set(null);
        });
        const { fixture, host } = openMenu();

        expect(host.textContent).toContain('Signed in as');
        expect(host.textContent).toContain('collector@mycollections.test');

        host.querySelector<HTMLButtonElement>('.account-action')!.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(authService.signOut).toHaveBeenCalledOnce();
        expect(host.querySelector('#app-menu-panel')).toBeNull();
    });

    it('shows Google account connected when the signed-in user has no email', () => {
        authService.user.set({ ...testUser, email: undefined });
        const { host } = openMenu();

        expect(host.textContent).toContain('Google account connected');
    });

    it('keeps the panel open with a quiet error when sign-out fails', async () => {
        authService.user.set(testUser);
        authService.signOut.mockRejectedValue(new Error('Could not sign out'));
        const { fixture, host } = openMenu();

        host.querySelector<HTMLButtonElement>('.account-action')!.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('#app-menu-panel')).not.toBeNull();
        expect(host.querySelector('.account-error[role="alert"]')?.textContent)
            .toContain('Could not sign out');
    });

    it('still reloads the app from the menu', async () => {
        const { fixture, host } = openMenu();

        host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]')!.click();
        await fixture.whenStable();

        expect(updateService.reloadApp).toHaveBeenCalledOnce();
    });

    it('shows the running app version under Reload app when one is available', async () => {
        versionLoader.mockResolvedValueOnce({ version: '1.0.0' });
        const { fixture, host } = openMenu();

        await vi.waitFor(() => {
            fixture.detectChanges();
            expect(host.querySelector('.app-version')).not.toBeNull();
        });

        const label = host.querySelector('.app-version')!;
        expect(label.textContent).toBe('v1.0.0');
        const reload = host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]')!;
        expect(reload.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('hides the app version label when no version is readable', async () => {
        const { fixture, host } = openMenu();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('.app-version')).toBeNull();
    });

    it('opens the profile page from the menu and closes the panel', async () => {
        const { fixture, host } = openMenu();

        const profile = host.querySelector<HTMLButtonElement>('[data-menu-action="profile"]')!;
        expect(profile.textContent).toContain('Profile');
        profile.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/profile');
        expect(host.querySelector('#app-menu-panel')).toBeNull();
    });

    it('offers Refresh data as a separate menu row from Reload app', () => {
        const { host } = openMenu();

        const refresh = host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]');
        const reload = host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]');
        expect(refresh?.textContent).toContain('Refresh data');
        expect(reload?.textContent).toContain('Reload app');
        expect(refresh).not.toBe(reload);
        const rows = Array.from(host.querySelectorAll<HTMLButtonElement>('.menu-row'));
        expect(rows.indexOf(refresh!)).toBeLessThan(rows.indexOf(reload!));
    });

    it('gates Refresh data with the sign-in gate and refreshes after signing in', async () => {
        const { fixture, host } = openMenu();

        host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!.click();
        await vi.waitFor(() => {
            expect(refreshData).toHaveBeenCalledOnce();
        });
        expect(ensureSignedIn).toHaveBeenCalledWith('Refresh data');
        expect(refreshData).toHaveBeenCalledOnce();
        fixture.detectChanges();
        expect(host.querySelector('[role="alert"]')).toBeNull();
    });

    it('does not refresh when the sign-in gate is cancelled', async () => {
        ensureSignedIn.mockResolvedValueOnce('cancelled');
        const { fixture, host } = openMenu();

        host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(ensureSignedIn).toHaveBeenCalledWith('Refresh data');
        expect(refreshData).not.toHaveBeenCalled();
        expect(host.querySelector('#app-menu-panel')).not.toBeNull();
        expect(host.querySelector('[role="alert"]')).toBeNull();
    });

    it('does not refresh in place when Google sign-in redirects', async () => {
        ensureSignedIn.mockResolvedValueOnce('redirected');
        const { fixture, host } = openMenu();

        host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!.click();
        await fixture.whenStable();

        expect(refreshData).not.toHaveBeenCalled();
    });

    it('disables Refresh data while the refresh is pending', async () => {
        let resolveRefresh!: (outcome: RefreshOutcome) => void;
        refreshData.mockImplementationOnce(() => new Promise<RefreshOutcome>((resolve) => {
            resolveRefresh = resolve;
        }));
        const { fixture, host } = openMenu();

        const refresh = host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!;
        refresh.click();
        await vi.waitFor(() => {
            expect(refresh.disabled).toBe(true);
        });
        fixture.detectChanges();
        expect(refresh.textContent).toContain('Refreshing…');

        resolveRefresh('refreshed');
        await vi.waitFor(() => {
            expect(refresh.disabled).toBe(false);
        });
        fixture.detectChanges();
        expect(refresh.textContent).toContain('Refresh data');
    });

    it('shows a quiet alert when a refresh fails or times out and clears it on toggle', async () => {
        refreshData.mockResolvedValueOnce('failed');
        const { fixture, host } = openMenu();

        host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!.click();
        await vi.waitFor(() => {
            expect(host.querySelector('[role="alert"]')?.textContent)
                .toContain('Could not refresh data');
        });

        refreshData.mockResolvedValueOnce('timed-out');
        host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!.click();
        await vi.waitFor(() => {
            expect(host.querySelector('[role="alert"]')?.textContent)
                .toContain('Refreshing took too long');
        });

        host.querySelector<HTMLButtonElement>('.menu-trigger')!.click();
        fixture.detectChanges();
        expect(host.querySelector('#app-menu-panel')).toBeNull();

        host.querySelector<HTMLButtonElement>('.menu-trigger')!.click();
        fixture.detectChanges();
        expect(host.querySelector('[role="alert"]')).toBeNull();
    });

    it('reloads the app without refreshing data', async () => {
        const { fixture, host } = openMenu();

        host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]')!.click();
        await fixture.whenStable();

        expect(updateService.reloadApp).toHaveBeenCalledOnce();
        expect(ensureSignedIn).not.toHaveBeenCalled();
        expect(refreshData).not.toHaveBeenCalled();
    });

    it('shows the current sync state for guest, synced, pending, failed, and offline', () => {
        const statusText = () => {
            const { host } = openMenu();
            return host.querySelector('.sync-status[role="status"]')?.textContent?.trim();
        };

        authService.user.set(null);
        expect(statusText()).toBe('Saved on this device only');

        authService.user.set(testUser);
        syncState.set('synced');
        offline.set(false);
        expect(statusText()).toBe('All changes saved');

        syncState.set('pending');
        expect(statusText()).toBe('Saving changes…');

        offline.set(true);
        expect(statusText()).toBe('Offline. Changes are saved on this device.');

        offline.set(false);
        syncState.set('failed');
        expect(statusText()).toBe('Not synced yet. Changes are saved on this device.');
    });
});
