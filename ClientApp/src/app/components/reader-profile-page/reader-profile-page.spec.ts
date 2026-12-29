import '@angular/compiler';
import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Bundle, Collection } from '../../models/library.model';
import { PublicProfileDetails } from '../../models/public-library.model';
import { BackNavigationService } from '../../services/back-navigation.service';
import { PublicLibraryService } from '../../services/public-library.service';
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import { ReaderProfilePageComponent } from './reader-profile-page';

@Component({
    selector: 'app-test-reader-home',
    standalone: true,
    template: '<p class="test-reader-home">Home</p>',
})
class TestReaderHomeComponent {}

@Component({
    selector: 'app-test-reader-host',
    standalone: true,
    imports: [RouterOutlet],
    template: '<router-outlet></router-outlet>',
})
class TestReaderHostComponent {}

function collection(id: string, name: string, createdAt: string): Collection {
    return {
        id,
        name,
        description: `${name} description`,
        visibility: 'public',
        bundleId: null,
        bundlePosition: null,
        createdAt,
    };
}

function bundle(id: string, name: string, createdAt: string): Bundle {
    return {
        id,
        name,
        description: `${name} description`,
        visibility: 'public',
        createdAt,
    };
}

function profileDetails(options: {
    displayName?: string;
    items?: PublicProfileDetails['items'];
} = {}): PublicProfileDetails {
    return {
        userId: 'owner-1',
        displayName: options.displayName ?? 'Ada',
        items: options.items ?? [
            { kind: 'bundle', bundle: bundle('bundle-1', 'Records', '2026-12-27T11:00:00.000Z') },
            { kind: 'collection', collection: collection('collection-1', 'Vinyls', '2026-12-27T10:00:00.000Z') },
        ],
    };
}

describe('ReaderProfilePageComponent', () => {
    let ensureSignedIn: ReturnType<
        typeof vi.fn<(action: string, returnTarget?: string) => Promise<SignInGateOutcome>>
    >;
    let getPublicProfile: ReturnType<
        typeof vi.fn<(userId: string) => Promise<PublicProfileDetails | null>>
    >;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        ensureSignedIn = vi.fn(async (): Promise<SignInGateOutcome> => 'signed-in');
        getPublicProfile = vi.fn(async (): Promise<PublicProfileDetails | null> => null);
        await TestBed.configureTestingModule({
            imports: [TestReaderHostComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestReaderHomeComponent },
                    { path: 'u/:userId', component: ReaderProfilePageComponent },
                ]),
                { provide: SignInGateService, useValue: { ensureSignedIn } },
                { provide: PublicLibraryService, useValue: { getPublicProfile } },
            ],
        }).compileComponents();
    });

    async function settle(fixture: ComponentFixture<TestReaderHostComponent>): Promise<void> {
        for (let round = 0; round < 2; round++) {
            await fixture.whenStable();
            fixture.detectChanges();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        await fixture.whenStable();
        fixture.detectChanges();
    }

    async function renderAt(
        url: string,
    ): Promise<{
        fixture: ComponentFixture<TestReaderHostComponent>;
        host: HTMLElement;
        router: Router;
    }> {
        const router = TestBed.inject(Router);
        const fixture = TestBed.createComponent(TestReaderHostComponent);
        fixture.detectChanges();
        await router.navigateByUrl(url);
        await settle(fixture);
        return { fixture, host: fixture.nativeElement as HTMLElement, router };
    }

    it('gates the profile and lists public collections and bundles with links', async () => {
        getPublicProfile.mockResolvedValue(profileDetails());
        const { host } = await renderAt('/u/owner-1');

        expect(ensureSignedIn).toHaveBeenCalledWith('view this profile', '/u/owner-1');
        expect(getPublicProfile).toHaveBeenCalledWith('owner-1');
        expect(host.querySelector('.profile-display-name')?.textContent).toBe('Ada');
        expect(host.querySelector('.back-link')?.getAttribute('href')).toBe('/');

        const items = Array.from(host.querySelectorAll<HTMLAnchorElement>('.profile-item'));
        expect(items).toHaveLength(2);
        expect(items[0].getAttribute('href')).toBe('/b/bundle-1');
        expect(items[0].querySelector('.profile-item-kind')?.textContent?.trim()).toBe('Bundle');
        expect(items[0].querySelector('.profile-item-name')?.textContent?.trim()).toBe('Records');
        expect(items[0].querySelector('.profile-item-description')?.textContent?.trim())
            .toBe('Records description');
        expect(items[1].getAttribute('href')).toBe('/c/collection-1');
        expect(items[1].querySelector('.profile-item-kind')?.textContent?.trim()).toBe('Collection');
        expect(items[1].querySelector('.profile-item-name')?.textContent?.trim()).toBe('Vinyls');
        expect(host.querySelector('.profile-empty')).toBeNull();
    });

    it('returns to the previous in-app screen when one was visited before the profile', async () => {
        getPublicProfile.mockResolvedValue(profileDetails());
        const router = TestBed.inject(Router);
        TestBed.inject(BackNavigationService);
        await router.navigateByUrl('/');
        const { fixture, host } = await renderAt('/u/owner-1');
        const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);

        host.querySelector<HTMLAnchorElement>('.back-link')!.click();
        fixture.detectChanges();

        expect(back).toHaveBeenCalledTimes(1);
        expect(router.url).toBe('/u/owner-1');
    });

    it('shows a calm message when nothing is shared publicly', async () => {
        getPublicProfile.mockResolvedValue(profileDetails({ items: [] }));
        const { host } = await renderAt('/u/owner-1');

        expect(host.querySelector('.profile-empty')?.textContent)
            .toBe('Nothing shared publicly yet.');
        expect(host.querySelectorAll('.profile-item')).toHaveLength(0);
    });

    it('shows the shared not-found page for a nonexistent user', async () => {
        getPublicProfile.mockResolvedValue(null);
        const { host } = await renderAt('/u/missing');

        expect(host.querySelector('app-not-found-page')).not.toBeNull();
        expect(host.querySelector('#not-found-title')?.textContent).toContain('Not found');
        expect(host.querySelector('.profile-display-name')).toBeNull();
    });

    it('gates a signed-out visitor, keeps them signed out on cancel, and loads after signing in', async () => {
        ensureSignedIn
            .mockResolvedValueOnce('cancelled')
            .mockResolvedValueOnce('signed-in');
        getPublicProfile.mockResolvedValue(profileDetails());
        const { fixture, host } = await renderAt('/u/owner-1');

        expect(ensureSignedIn).toHaveBeenCalledWith('view this profile', '/u/owner-1');
        expect(getPublicProfile).not.toHaveBeenCalled();
        expect(host.querySelector('.profile-signed-out-message')?.textContent)
            .toBe('Sign in to view this profile.');
        expect(host.querySelector('.profile-display-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.profile-sign-in-button')!.click();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(ensureSignedIn).toHaveBeenLastCalledWith('view this profile', '/u/owner-1');
        expect(getPublicProfile).toHaveBeenCalledWith('owner-1');
        expect(host.querySelector('.profile-display-name')?.textContent).toBe('Ada');
    });

    it('stops without fetching when the gate redirects to Google', async () => {
        ensureSignedIn.mockResolvedValueOnce('redirected');
        const { host } = await renderAt('/u/owner-1');

        expect(getPublicProfile).not.toHaveBeenCalled();
        expect(host.querySelector('.profile-loading')?.getAttribute('role')).toBe('status');
        expect(host.querySelector('.profile-error-panel')).toBeNull();
        expect(host.querySelector('app-not-found-page')).toBeNull();
    });

    it('shows a quiet error and Retry re-gates and reloads', async () => {
        getPublicProfile
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(profileDetails());
        const { fixture, host } = await renderAt('/u/owner-1');

        const alert = host.querySelector('.profile-error-message');
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toBe('Could not load this profile.');
        expect(host.querySelector('.profile-display-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.profile-retry-button')!.click();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(getPublicProfile).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.profile-display-name')?.textContent).toBe('Ada');
    });

    it('ignores a stale response for a previous user id', async () => {
        let resolveFirst!: (value: PublicProfileDetails | null) => void;
        let resolveSecond!: (value: PublicProfileDetails | null) => void;
        getPublicProfile.mockImplementation((userId) =>
            new Promise<PublicProfileDetails | null>((resolve) => {
                if (userId === 'owner-1') resolveFirst = resolve;
                else resolveSecond = resolve;
            }),
        );
        const { fixture, host, router } = await renderAt('/u/owner-1');
        expect(getPublicProfile).toHaveBeenCalledWith('owner-1');

        await router.navigateByUrl('/u/owner-2');
        await settle(fixture);
        expect(getPublicProfile).toHaveBeenCalledWith('owner-2');

        resolveSecond(profileDetails({ displayName: 'Grace' }));
        await settle(fixture);
        expect(host.querySelector('.profile-display-name')?.textContent).toBe('Grace');

        resolveFirst(profileDetails({ displayName: 'Ada' }));
        await settle(fixture);
        expect(host.querySelector('.profile-display-name')?.textContent).toBe('Grace');
    });
});
