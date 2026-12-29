import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { User } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from './app';
import { routes } from './app.routes';
import { AppUpdateService } from './services/app-update.service';
import { APP_VERSION_LOADER } from './services/app-version.service';
import { AuthService } from './services/auth.service';
import { LayoutService } from './services/layout.service';
import { LibraryService } from './services/library.service';
import { OwnerScopeService } from './services/owner-scope.service';
import { PublicLibraryService } from './services/public-library.service';
import { SignInGateRequest, SignInGateService } from './services/sign-in-gate.service';

describe('App', () => {
    let library: {
        listStandaloneCollections: ReturnType<typeof vi.fn>;
        listBundles: ReturnType<typeof vi.fn>;
        getCollection: ReturnType<typeof vi.fn>;
        createCollection: ReturnType<typeof vi.fn>;
        createBundle: ReturnType<typeof vi.fn>;
        getBundle: ReturnType<typeof vi.fn>;
        getProfile: ReturnType<typeof vi.fn>;
        updateProfile: ReturnType<typeof vi.fn>;
    };
    let updates: { reloadApp: ReturnType<typeof vi.fn> };

    beforeEach(async () => {
        library = {
            listStandaloneCollections: vi.fn(async () => []),
            listBundles: vi.fn(async () => []),
            getCollection: vi.fn(async () => null),
            createCollection: vi.fn(),
            createBundle: vi.fn(),
            getBundle: vi.fn(async () => null),
            getProfile: vi.fn(async () => null),
            updateProfile: vi.fn(),
        };
        updates = {
            reloadApp: vi.fn(async () => undefined),
        };
        await TestBed.configureTestingModule({
            imports: [App],
            providers: [
                provideRouter(routes),
                { provide: LibraryService, useValue: library },
                {
                    provide: PublicLibraryService,
                    useValue: {
                        getPublicCollection: vi.fn(async () => null),
                        getPublicBundle: vi.fn(async () => null),
                        getPublicProfile: vi.fn(async () => null),
                    },
                },
                { provide: AppUpdateService, useValue: updates },
                { provide: APP_VERSION_LOADER, useValue: vi.fn(async () => null) },
                { provide: LayoutService, useValue: { isWide: signal(false) } },
                {
                    provide: AuthService,
                    useValue: {
                        initialized: signal(true),
                        user: signal<User | null>(null),
                        signInWithGoogle: vi.fn(async () => undefined),
                        signInWithPassword: vi.fn(async () => undefined),
                        signOut: vi.fn(async () => undefined),
                    },
                },
                {
                    provide: OwnerScopeService,
                    useValue: {
                        syncState: signal('synced').asReadonly(),
                        offline: signal(false).asReadonly(),
                        activeOwnerId: signal('guest').asReadonly(),
                        refreshVersion: signal(0).asReadonly(),
                        refreshData: vi.fn(async () => 'refreshed' as const),
                    },
                },
                {
                    provide: SignInGateService,
                    useValue: {
                        request: signal<SignInGateRequest | null>(null),
                        completeSignIn: vi.fn(async () => undefined),
                        startGoogleSignIn: vi.fn(async () => undefined),
                        ensureSignedIn: vi.fn(async () => 'signed-in' as const),
                        cancel: vi.fn(),
                    },
                },
            ],
        }).compileComponents();
    });

    it('renders the shell immediately with the title and no loading splash', () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        expect(host.querySelector('.app-shell')).not.toBeNull();
        expect(host.querySelector('.app-startup')).toBeNull();
        expect(host.querySelector('h1')?.textContent).toContain('MyCollections');
        expect(host.querySelector('app-app-menu')).not.toBeNull();
        expect(host.querySelector('router-outlet')).not.toBeNull();
    });

    it('links the brand back to the home screen', () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        const brandLink = host.querySelector<HTMLAnchorElement>('.app-brand a');
        expect(brandLink?.getAttribute('href')).toBe('/');
        expect(brandLink?.textContent).toContain('MyCollections');
    });

    it('opens the menu, exposes its state, and runs Reload app from it', async () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const trigger = host.querySelector<HTMLButtonElement>('.menu-trigger')!;

        expect(trigger.getAttribute('aria-label')).toBe('Menu');
        expect(trigger.getAttribute('aria-controls')).toBe('app-menu-panel');
        expect(trigger.getAttribute('aria-expanded')).toBe('false');

        trigger.click();
        fixture.detectChanges();

        expect(trigger.getAttribute('aria-expanded')).toBe('true');
        expect(host.querySelector('#app-menu-panel')).not.toBeNull();
        const reload = host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]')!;
        expect(reload.textContent).toContain('Reload app');

        reload.click();
        await fixture.whenStable();

        expect(updates.reloadApp).toHaveBeenCalledOnce();
    });

    it('closes the menu on Escape with focus returned and on an outside click', async () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const trigger = host.querySelector<HTMLButtonElement>('.menu-trigger')!;

        trigger.click();
        fixture.detectChanges();
        expect(host.querySelector('#app-menu-panel')).not.toBeNull();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('#app-menu-panel')).toBeNull();
        expect(document.activeElement).toBe(trigger);

        trigger.click();
        fixture.detectChanges();
        expect(host.querySelector('#app-menu-panel')).not.toBeNull();

        document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        fixture.detectChanges();

        expect(host.querySelector('#app-menu-panel')).toBeNull();
    });

    it('renders the sign-in gate host without a gate dialog when idle', () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        expect(host.querySelector('app-sign-in-gate-prompt')).not.toBeNull();
        expect(host.querySelector('[role="dialog"]')).toBeNull();
    });

    it('renders the shared not-found page for an unknown route', async () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const router = TestBed.inject(Router);

        await router.navigateByUrl('/does-not-exist');
        await fixture.whenStable();
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('#not-found-title')?.textContent).toContain('Not found');
        expect(host.querySelector('.not-found-link')).not.toBeNull();
    });

    it('routes /c/:collectionId to the reader collection page', async () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const router = TestBed.inject(Router);

        await router.navigateByUrl('/c/collection-1');
        await fixture.whenStable();
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('app-reader-collection-page')).not.toBeNull();
    });

    it('routes /b/:bundleId and tab URLs to the reader bundle page', async () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const router = TestBed.inject(Router);

        await router.navigateByUrl('/b/bundle-1');
        await fixture.whenStable();
        fixture.detectChanges();
        let host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('app-reader-bundle-page')).not.toBeNull();

        await router.navigateByUrl('/b/bundle-1/collections/collection-1');
        await fixture.whenStable();
        fixture.detectChanges();
        host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('app-reader-bundle-page')).not.toBeNull();
    });

    it('routes /profile to the own profile page', async () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const router = TestBed.inject(Router);

        await router.navigateByUrl('/profile');
        await fixture.whenStable();
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('app-own-profile-page')).not.toBeNull();
    });

    it('routes /u/:userId to the reader profile page', async () => {
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const router = TestBed.inject(Router);

        await router.navigateByUrl('/u/user-1');
        await fixture.whenStable();
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('app-reader-profile-page')).not.toBeNull();
    });
});
