import '@angular/compiler';

import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { User } from '@supabase/supabase-js';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import { environment } from '../../../environments/environment';
import { AppUpdateService } from '../../services/app-update.service';
import { AuthService } from '../../services/auth.service';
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
    let router: { url: string };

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
        router = { url: '/collections/collection-1' };

        await TestBed.configureTestingModule({
            imports: [AppMenuComponent],
            providers: [
                { provide: AuthService, useValue: authService },
                { provide: AppUpdateService, useValue: updateService },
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
});
