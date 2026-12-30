import '@angular/compiler';
import { Component, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Bundle, CellValues, Collection, Column, EntryRow } from '../../models/library.model';
import {
    PublicBundleDetails,
    PublicCollectionDetails,
} from '../../models/public-library.model';
import { LayoutService } from '../../services/layout.service';
import { PublicLibraryService } from '../../services/public-library.service';
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import { ReaderBundlePageComponent } from './reader-bundle-page';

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

const bundle: Bundle = {
    id: 'bundle-1',
    name: 'Records',
    description: 'My vinyls',
    visibility: 'public',
    createdAt: '2026-12-27T10:00:00.000Z',
};

function member(id: string, name: string, position: number): Collection {
    return {
        id,
        name,
        description: `${name} description`,
        visibility: 'public',
        bundleId: 'bundle-1',
        bundlePosition: position,
        createdAt: `2026-12-27T10:0${position}:00.000Z`,
    };
}

function publicBundleDetails(options: {
    collections?: Collection[];
    ownerDisplayName?: string;
    name?: string;
    description?: string | null;
} = {}): PublicBundleDetails {
    return {
        bundle: {
            ...bundle,
            name: options.name ?? bundle.name,
            description: options.description === undefined ? bundle.description : options.description,
        },
        ownerId: 'owner-1',
        ownerDisplayName: options.ownerDisplayName ?? 'Ada',
        collections: options.collections ?? [
            member('collection-1', 'Vinyls', 1),
            member('collection-2', 'Wishlist', 2),
        ],
    };
}

function entryRow(
    collectionId: string,
    id: string,
    name: string,
    condition: string | null = null,
): EntryRow {
    const values: CellValues = { [`name-${collectionId}`]: name };
    if (condition !== null) values[`condition-${collectionId}`] = condition;
    return {
        entry: {
            id,
            collectionId,
            createdAt: '2026-12-27T10:05:00.000Z',
        },
        values,
    };
}

function publicCollectionDetails(
    collectionId = 'collection-1',
    options: {
        name?: string;
        description?: string | null;
        entries?: EntryRow[];
    } = {},
): PublicCollectionDetails {
    const name = options.name ?? (collectionId === 'collection-2' ? 'Wishlist' : 'Vinyls');
    const nameColumn: Column = {
        id: `name-${collectionId}`,
        collectionId,
        label: 'Name',
        dataType: 'text',
        position: 1,
        enumValues: null,
        createdAt: '2026-12-27T10:00:00.000Z',
    };
    const conditionColumn: Column = {
        id: `condition-${collectionId}`,
        collectionId,
        label: 'Condition',
        dataType: 'enum',
        position: 2,
        enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
        createdAt: '2026-12-27T10:00:00.000Z',
    };
    return {
        collection: {
            id: collectionId,
            name,
            description: options.description === undefined ? 'Records I own' : options.description,
            visibility: 'public',
            bundleId: 'bundle-1',
            bundlePosition: 1,
            createdAt: '2026-12-27T10:00:00.000Z',
        },
        ownerId: 'owner-1',
        ownerDisplayName: 'Ada',
        columns: [nameColumn, conditionColumn],
        entries: options.entries ?? [
            entryRow(collectionId, `entry-1-${collectionId}`, 'Dark Side', 'm'),
            entryRow(collectionId, `entry-2-${collectionId}`, 'Wish You Were Here', 'vg'),
        ],
    };
}

describe('ReaderBundlePageComponent', () => {
    let isWide: WritableSignal<boolean>;
    let ensureSignedIn: ReturnType<
        typeof vi.fn<(action: string, returnTarget?: string) => Promise<SignInGateOutcome>>
    >;
    let getPublicBundle: ReturnType<
        typeof vi.fn<(bundleId: string) => Promise<PublicBundleDetails | null>>
    >;
    let getPublicCollection: ReturnType<
        typeof vi.fn<(collectionId: string) => Promise<PublicCollectionDetails | null>>
    >;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        isWide = signal(false);
        ensureSignedIn = vi.fn(async (): Promise<SignInGateOutcome> => 'signed-in');
        getPublicBundle = vi.fn(async (): Promise<PublicBundleDetails | null> => null);
        getPublicCollection = vi.fn(async (): Promise<PublicCollectionDetails | null> => null);
        await TestBed.configureTestingModule({
            imports: [TestReaderHostComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestReaderHomeComponent },
                    { path: 'u/:userId', component: TestReaderHomeComponent },
                    { path: 'b/:bundleId', pathMatch: 'full', component: ReaderBundlePageComponent },
                    {
                        path: 'b/:bundleId/collections/:collectionId',
                        component: ReaderBundlePageComponent,
                    },
                    { path: '**', component: TestReaderHomeComponent },
                ]),
                { provide: LayoutService, useValue: { isWide } },
                { provide: SignInGateService, useValue: { ensureSignedIn } },
                {
                    provide: PublicLibraryService,
                    useValue: { getPublicBundle, getPublicCollection },
                },
            ],
        }).compileComponents();
    });

    async function settle(fixture: ComponentFixture<TestReaderHostComponent>): Promise<void> {
        for (let round = 0; round < 3; round++) {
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

    function typeInto(
        fixture: ComponentFixture<TestReaderHostComponent>,
        element: HTMLInputElement | HTMLSelectElement,
        value: string,
    ): void {
        element.value = value;
        element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input'));
        fixture.detectChanges();
    }

    function tabLabels(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.bundle-tab'))
            .map((tab) => tab.textContent?.trim() ?? '');
    }

    function activeTabLabels(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.bundle-tab.active'))
            .map((tab) => tab.textContent?.trim() ?? '');
    }

    function tabLink(host: HTMLElement, label: string): HTMLAnchorElement {
        return Array.from(host.querySelectorAll<HTMLAnchorElement>('.bundle-tab'))
            .find((tab) => tab.textContent?.trim() === label)!;
    }

    function headerAt(host: HTMLElement, index: number): HTMLTableCellElement {
        return host.querySelectorAll<HTMLTableCellElement>('.collection-table th')[index];
    }

    function headerSortButton(host: HTMLElement, label: string): HTMLButtonElement {
        return Array.from(host.querySelectorAll<HTMLButtonElement>('.sort-header-button'))
            .find((button) =>
                button.querySelector('.sort-header-label')?.textContent?.trim() === label,
            )!;
    }

    function filterInput(host: HTMLElement, label: string): HTMLInputElement {
        return host.querySelector<HTMLInputElement>(
            `input.text-filter-input[aria-label="Filter ${label}"]`,
        )!;
    }

    function enumOption(
        fixture: ComponentFixture<TestReaderHostComponent>,
        host: HTMLElement,
        label: string,
    ): HTMLInputElement {
        const trigger = host.querySelector<HTMLButtonElement>('.enum-filter-trigger');
        if (trigger?.getAttribute('aria-expanded') === 'false') {
            trigger.click();
            fixture.detectChanges();
        }
        const option = Array.from(host.querySelectorAll<HTMLElement>('.enum-filter-option'))
            .find((element) => element.textContent?.trim() === label)!;
        return option.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    }

    function setCheckbox(
        fixture: ComponentFixture<TestReaderHostComponent>,
        checkbox: HTMLInputElement,
        checked: boolean,
    ): void {
        checkbox.checked = checked;
        checkbox.dispatchEvent(new Event('change'));
        fixture.detectChanges();
    }

    function visibleRowNames(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.collection-table tbody tr.entry-row'))
            .map((row) => {
                const cells = Array.from(row.querySelectorAll('td'))
                    .map((cell) => cell.textContent?.trim() ?? '');
                return cells[0] ?? '';
            });
    }

    function cardHeadlines(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.entry-card .entry-card-headline'))
            .map((element) => element.textContent?.trim() ?? '');
    }

    function mobileToolbarButton(host: HTMLElement): HTMLButtonElement {
        return host.querySelector<HTMLButtonElement>('.mobile-filter-button')!;
    }

    async function openMobileSheet(
        fixture: ComponentFixture<TestReaderHostComponent>,
        host: HTMLElement,
    ): Promise<HTMLElement> {
        mobileToolbarButton(host).click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        return host.querySelector<HTMLElement>('.mobile-sheet')!;
    }

    function mobileTextFilter(host: HTMLElement, label: string): HTMLInputElement {
        return host.querySelector<HTMLInputElement>(
            `input.mobile-text-filter-input[aria-label="Filter ${label}"]`,
        )!;
    }

    it('sorts and filters cards from the phone sheet and closes it on tab switch', async () => {
        isWide.set(false);
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockImplementation(async (collectionId) => {
            if (collectionId === 'collection-2') {
                return publicCollectionDetails('collection-2', {
                    entries: [
                        entryRow('collection-2', 'entry-3', 'Delta', 'vg'),
                        entryRow('collection-2', 'entry-4', 'Gamma', 'vg'),
                    ],
                });
            }
            return publicCollectionDetails('collection-1', {
                entries: [
                    entryRow('collection-1', 'entry-1', 'Beta', 'm'),
                    entryRow('collection-1', 'entry-2', 'Alpha', 'm'),
                ],
            });
        });
        const { fixture, host, router } = await renderAt('/b/bundle-1');

        expect(mobileToolbarButton(host).textContent?.trim()).toBe('Filter & sort');
        expect(cardHeadlines(host)).toEqual(['Alpha', 'Beta']);

        const sheet = await openMobileSheet(fixture, host);
        expect(document.activeElement).toBe(sheet.querySelector('.mobile-sheet-close'));

        typeInto(fixture, mobileTextFilter(host, 'Name'), 'b');
        expect(cardHeadlines(host)).toEqual(['Beta']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(host.querySelector('.mobile-sheet')).not.toBeNull();

        tabLink(host, 'Wishlist').click();
        await settle(fixture);

        expect(router.url).toBe('/b/bundle-1/collections/collection-2');
        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(cardHeadlines(host)).toEqual(['Delta', 'Gamma']);
    });

    it('loads a shared bundle read-only with public tabs and the first tab active', async () => {
        isWide.set(true);
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockImplementation(async (collectionId) =>
            publicCollectionDetails(collectionId),
        );
        const { fixture, host } = await renderAt('/b/bundle-1');

        expect(ensureSignedIn).toHaveBeenCalledWith('view this shared bundle', '/b/bundle-1');
        expect(getPublicBundle).toHaveBeenCalledWith('bundle-1');
        expect(getPublicCollection).toHaveBeenCalledWith('collection-1');
        expect(host.querySelector('.reader-bundle-name')?.textContent?.trim()).toBe('Records');
        expect(host.querySelector('.reader-bundle-description')?.textContent?.trim())
            .toBe('My vinyls');

        const ownerLink = host.querySelector<HTMLAnchorElement>('.reader-owner-link')!;
        expect(ownerLink.textContent?.trim()).toBe('Ada');
        expect(ownerLink.getAttribute('href')).toBe('/u/owner-1');
        expect(host.querySelector('.back-link')?.getAttribute('href')).toBe('/');

        expect(tabLabels(host)).toEqual(['Vinyls', 'Wishlist']);
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(tabLink(host, 'Vinyls').getAttribute('href')).toBe('/b/bundle-1');
        expect(tabLink(host, 'Wishlist').getAttribute('href'))
            .toBe('/b/bundle-1/collections/collection-2');
        expect(tabLink(host, 'Vinyls').getAttribute('aria-current')).toBe('page');
        expect(tabLink(host, 'Wishlist').getAttribute('aria-current')).toBeNull();

        expect(host.querySelector('.reader-collection-name')?.textContent?.trim()).toBe('Vinyls');
        expect(host.querySelector('.reader-description')?.textContent?.trim()).toBe('Records I own');
        expect(visibleRowNames(host)).toEqual(['Dark Side', 'Wish You Were Here']);

        expect(host.querySelector('.bundle-export-button')).toBeNull();
        expect(host.querySelector('.bundle-settings-button')).toBeNull();
        expect(host.querySelector('.edit-table-button')).toBeNull();
        expect(host.querySelector('.add-entry-button')).toBeNull();
        expect(host.querySelector('.collection-export-button')).toBeNull();
        expect(host.querySelector('.entry-open-button')).toBeNull();

        const row = host.querySelector('.collection-table tbody tr.entry-row')!;
        row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).toBeNull();
        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
    });

    it('renders read-only cards on phones with no controls or row form', async () => {
        isWide.set(false);
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockImplementation(async (collectionId) =>
            publicCollectionDetails(collectionId),
        );
        const { fixture, host } = await renderAt('/b/bundle-1');

        const cards = Array.from(host.querySelectorAll<HTMLElement>('.entry-card'));
        expect(cards).toHaveLength(2);
        expect(cards.every((card) => card.tagName === 'DIV')).toBe(true);
        expect(host.querySelectorAll('.entry-card button')).toHaveLength(0);
        expect(cardHeadlines(host)).toEqual(['Dark Side', 'Wish You Were Here']);
        expect(host.querySelector('.entry-card-line .entry-card-label')?.textContent)
            .toContain('Condition');

        cards[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).toBeNull();
    });

    it('renders the requested long-form tab active and keeps it in the address', async () => {
        isWide.set(true);
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockImplementation(async (collectionId) =>
            publicCollectionDetails(collectionId),
        );
        const { fixture, host, router } = await renderAt('/b/bundle-1/collections/collection-2');

        expect(ensureSignedIn).toHaveBeenCalledWith(
            'view this shared bundle',
            '/b/bundle-1/collections/collection-2',
        );
        expect(getPublicCollection).toHaveBeenCalledWith('collection-2');
        expect(router.url).toBe('/b/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(host.querySelector('.reader-collection-name')?.textContent?.trim()).toBe('Wishlist');

        await router.navigateByUrl('/');
        await settle(fixture);
        await router.navigateByUrl('/b/bundle-1/collections/collection-2');
        await settle(fixture);

        expect(router.url).toBe('/b/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(host.querySelector('.reader-collection-name')?.textContent?.trim()).toBe('Wishlist');
    });

    it('falls back to the first public tab and replaces the URL for a non-public tab id', async () => {
        isWide.set(true);
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockImplementation(async (collectionId) =>
            publicCollectionDetails(collectionId),
        );
        const { host, router } = await renderAt('/b/bundle-1/collections/private-id');

        expect(router.url).toBe('/b/bundle-1');
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(host.querySelector('.reader-collection-name')?.textContent?.trim()).toBe('Vinyls');
        expect(getPublicCollection).not.toHaveBeenCalledWith('private-id');
        expect(getPublicCollection).toHaveBeenCalledWith('collection-1');
    });

    it('switches tabs through the URL and resets sort and filter', async () => {
        isWide.set(true);
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockImplementation(async (collectionId) => {
            if (collectionId === 'collection-2') {
                return publicCollectionDetails('collection-2', {
                    entries: [
                        entryRow('collection-2', 'entry-3', 'Delta', 'vg'),
                        entryRow('collection-2', 'entry-4', 'Gamma', 'vg'),
                    ],
                });
            }
            return publicCollectionDetails('collection-1', {
                entries: [
                    entryRow('collection-1', 'entry-1', 'Beta', 'm'),
                    entryRow('collection-1', 'entry-2', 'Alpha', 'm'),
                ],
            });
        });
        const { fixture, host, router } = await renderAt('/b/bundle-1');

        typeInto(fixture, filterInput(host, 'Name'), 'b');
        headerSortButton(host, 'Name').click();
        fixture.detectChanges();
        expect(visibleRowNames(host)).toEqual(['Beta']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');

        tabLink(host, 'Wishlist').click();
        await settle(fixture);

        expect(router.url).toBe('/b/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
        expect(visibleRowNames(host)).toEqual(['Delta', 'Gamma']);

        tabLink(host, 'Vinyls').click();
        await settle(fixture);

        expect(router.url).toBe('/b/bundle-1');
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(visibleRowNames(host)).toEqual(['Alpha', 'Beta']);
    });

    it('replaces the current history entry when switching reader tabs', async () => {
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockResolvedValue(publicCollectionDetails('collection-1'));
        const { fixture, host, router } = await renderAt('/b/bundle-1');
        const navigateSpy = vi.spyOn(router, 'navigateByUrl');

        tabLink(host, 'Wishlist').click();
        await settle(fixture);

        expect(navigateSpy).toHaveBeenCalled();
        const extras = navigateSpy.mock.calls[navigateSpy.mock.calls.length - 1][1];
        expect(extras?.replaceUrl).toBe(true);
        expect(router.url).toBe('/b/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);

        navigateSpy.mockRestore();
    });

    it('sorts and filters entries with its own ephemeral state and chips across layouts', async () => {
        isWide.set(true);
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockResolvedValue(publicCollectionDetails('collection-1', {
            entries: [
                entryRow('collection-1', 'entry-1', 'Dark Side', 'm'),
                entryRow('collection-1', 'entry-2', 'dark moon', 'vg'),
                entryRow('collection-1', 'entry-3', 'Wish', 'm'),
                entryRow('collection-1', 'entry-4', 'Darker', 'm'),
            ],
        }));
        const { fixture, host } = await renderAt('/b/bundle-1');

        expect(visibleRowNames(host))
            .toEqual(['dark moon', 'Dark Side', 'Darker', 'Wish']);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');

        headerSortButton(host, 'Name').click();
        fixture.detectChanges();
        expect(visibleRowNames(host))
            .toEqual(['Wish', 'Darker', 'Dark Side', 'dark moon']);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');

        typeInto(fixture, filterInput(host, 'Name'), 'dark');
        setCheckbox(fixture, enumOption(fixture, host, 'M'), true);
        expect(visibleRowNames(host)).toEqual(['Darker', 'Dark Side']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(2);

        host.querySelector<HTMLButtonElement>('button[aria-label="Clear Name filter"]')!.click();
        fixture.detectChanges();
        expect(visibleRowNames(host)).toEqual(['Wish', 'Darker', 'Dark Side']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);

        isWide.set(false);
        fixture.detectChanges();
        expect(cardHeadlines(host)).toEqual(['Wish', 'Darker', 'Dark Side']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);

        isWide.set(true);
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'zzz');
        expect(host.querySelector('.collection-filtered-empty')?.textContent)
            .toContain('No entries match these filters');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(2);

        host.querySelector<HTMLButtonElement>('.clear-filters-button')!.click();
        fixture.detectChanges();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');
        expect(visibleRowNames(host)).toHaveLength(4);
    });

    it('shows a calm message when the public bundle has no public collections', async () => {
        getPublicBundle.mockResolvedValue(publicBundleDetails({ collections: [] }));
        const { host } = await renderAt('/b/bundle-1');

        expect(host.querySelector('.reader-bundle-name')?.textContent?.trim()).toBe('Records');
        expect(host.querySelectorAll('.bundle-tab')).toHaveLength(0);
        expect(host.querySelector('.bundle-public-empty')?.textContent)
            .toContain('This bundle has no public collections.');
        expect(host.querySelector('app-not-found-page')).toBeNull();
        expect(getPublicCollection).not.toHaveBeenCalled();
    });

    it('renders the shared not-found page when the bundle is not visible', async () => {
        getPublicBundle.mockResolvedValue(null);
        const { host } = await renderAt('/b/bundle-1');

        expect(host.querySelector('app-not-found-page')).not.toBeNull();
        expect(host.querySelector('#not-found-title')?.textContent).toContain('Not found');
        expect(host.querySelector('.reader-bundle-name')).toBeNull();
        expect(getPublicCollection).not.toHaveBeenCalled();
    });

    it('gates a signed-out visitor and lands on the requested bundle URL after signing in', async () => {
        ensureSignedIn
            .mockResolvedValueOnce('cancelled')
            .mockResolvedValueOnce('signed-in');
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockImplementation(async (collectionId) =>
            publicCollectionDetails(collectionId),
        );
        const { fixture, host, router } = await renderAt('/b/bundle-1/collections/collection-2');

        expect(ensureSignedIn).toHaveBeenCalledWith(
            'view this shared bundle',
            '/b/bundle-1/collections/collection-2',
        );
        expect(getPublicBundle).not.toHaveBeenCalled();
        expect(host.querySelector('.reader-signed-out-message')?.textContent)
            .toBe('Sign in to view this shared bundle.');
        expect(host.querySelector('.reader-bundle-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.reader-sign-in-button')!.click();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(ensureSignedIn).toHaveBeenLastCalledWith(
            'view this shared bundle',
            '/b/bundle-1/collections/collection-2',
        );
        expect(getPublicBundle).toHaveBeenCalledWith('bundle-1');
        expect(router.url).toBe('/b/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(host.querySelector('.reader-bundle-name')?.textContent?.trim()).toBe('Records');
    });

    it('keeps loading and does not fetch when the gate redirects to Google', async () => {
        ensureSignedIn.mockResolvedValueOnce('redirected');
        const { host } = await renderAt('/b/bundle-1');

        expect(getPublicBundle).not.toHaveBeenCalled();
        expect(host.querySelector('.reader-loading')?.getAttribute('role')).toBe('status');
        expect(host.querySelector('.reader-error')).toBeNull();
        expect(host.querySelector('app-not-found-page')).toBeNull();
    });

    it('shows a quiet bundle error and Retry re-gates and reloads', async () => {
        getPublicBundle
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(publicBundleDetails());
        getPublicCollection.mockImplementation(async (collectionId) =>
            publicCollectionDetails(collectionId),
        );
        const { fixture, host } = await renderAt('/b/bundle-1');

        const alert = host.querySelector('.reader-error-message');
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toBe('Could not load this shared bundle.');
        expect(host.querySelector('.reader-bundle-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.reader-retry-button')!.click();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(getPublicBundle).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.reader-bundle-name')?.textContent?.trim()).toBe('Records');
    });

    it('shows a quiet tab error whose Retry reloads only the active tab', async () => {
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection
            .mockRejectedValueOnce(new Error('tab failed'))
            .mockResolvedValueOnce(publicCollectionDetails('collection-1'));
        const { fixture, host } = await renderAt('/b/bundle-1');

        const alert = host.querySelector('.reader-tab-error-message');
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toContain('Could not load this collection.');
        expect(tabLabels(host)).toEqual(['Vinyls', 'Wishlist']);
        expect(host.querySelector('.reader-collection-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.reader-tab-retry-button')!.click();
        await settle(fixture);

        expect(getPublicBundle).toHaveBeenCalledTimes(1);
        expect(getPublicCollection).toHaveBeenCalledTimes(2);
        expect(getPublicCollection).toHaveBeenLastCalledWith('collection-1');
        expect(host.querySelector('.reader-collection-name')?.textContent?.trim()).toBe('Vinyls');
    });

    it('re-reads the bundle and falls back to a remaining public tab when the active collection is unreadable', async () => {
        const remaining = publicBundleDetails({
            collections: [member('collection-2', 'Wishlist', 2)],
        });
        getPublicBundle
            .mockResolvedValueOnce(publicBundleDetails())
            .mockResolvedValueOnce(remaining)
            .mockResolvedValue(remaining);
        getPublicCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-1'
                ? null
                : publicCollectionDetails(collectionId),
        );
        const { host } = await renderAt('/b/bundle-1');

        expect(getPublicBundle).toHaveBeenCalledTimes(2);
        expect(getPublicCollection).toHaveBeenCalledWith('collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(host.querySelector('.reader-collection-name')?.textContent?.trim()).toBe('Wishlist');
    });

    it('shows a tab error when an unreadable collection is still listed as a public member', async () => {
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        getPublicCollection.mockResolvedValue(null);
        const { fixture, host } = await renderAt('/b/bundle-1');

        expect(getPublicBundle).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.reader-tab-error-message')?.textContent)
            .toContain('Could not load this collection.');
        expect(host.querySelector('.reader-tab-retry-button')).not.toBeNull();
        expect(host.querySelector('.reader-collection-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.reader-tab-retry-button')!.click();
        await settle(fixture);

        expect(getPublicCollection).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.reader-tab-error-message')).not.toBeNull();
    });

    it('ignores a stale collection response when switching tabs while one is loading', async () => {
        getPublicBundle.mockResolvedValue(publicBundleDetails());
        let resolveFirst!: (value: PublicCollectionDetails | null) => void;
        let resolveSecond!: (value: PublicCollectionDetails | null) => void;
        getPublicCollection.mockImplementation((collectionId) =>
            new Promise<PublicCollectionDetails | null>((resolve) => {
                if (collectionId === 'collection-1') resolveFirst = resolve;
                else resolveSecond = resolve;
            }),
        );
        const { fixture, host, router } = await renderAt('/b/bundle-1');
        expect(getPublicCollection).toHaveBeenCalledWith('collection-1');

        tabLink(host, 'Wishlist').click();
        await settle(fixture);
        expect(router.url).toBe('/b/bundle-1/collections/collection-2');
        expect(getPublicCollection).toHaveBeenCalledWith('collection-2');

        resolveSecond(publicCollectionDetails('collection-2'));
        await settle(fixture);
        expect(host.querySelector('.reader-collection-name')?.textContent?.trim()).toBe('Wishlist');

        resolveFirst(publicCollectionDetails('collection-1'));
        await settle(fixture);
        expect(host.querySelector('.reader-collection-name')?.textContent?.trim()).toBe('Wishlist');
    });
});
