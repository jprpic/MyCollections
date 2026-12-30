import '@angular/compiler';
import { Component, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    AddCollectionToBundleResult,
    Bundle,
    BundleDetails,
    Collection,
    CollectionDetails,
    CreateCollectionInput,
    CreateCollectionResult,
    DeleteBundleResult,
    DeleteCollectionResult,
    EntryRow,
    RemoveCollectionFromBundleResult,
    UpdateBundleInput,
    UpdateBundleResult,
} from '../../models/library.model';
import { LayoutService } from '../../services/layout.service';
import { LibraryService } from '../../services/library.service';
import { OwnerScopeService, RefreshOutcome } from '../../services/owner-scope.service';
import { PDF_EXPORTER } from '../../services/pdf-exporter';
import { SignInGateService } from '../../services/sign-in-gate.service';
import { SyncState } from '../../models/sync.model';
import { ExportDocument } from '../../utils/export.utils';
import { BundlePageComponent } from './bundle-page';

@Component({
    selector: 'app-test-home-route',
    standalone: true,
    template: '<p class="test-home-route">Home</p>',
})
class TestHomeRouteComponent {}

@Component({
    selector: 'app-test-host',
    standalone: true,
    imports: [RouterOutlet],
    template: '<router-outlet></router-outlet>',
})
class TestHostComponent {}

function setupDownloadStubs(): void {
    Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: vi.fn(() => 'blob:export'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: vi.fn(),
    });
    const originalClick = HTMLAnchorElement.prototype.click;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
    ) {
        if (this.download) return;
        originalClick.call(this);
    });
}

function member(id: string, name: string, position: number): Collection {
    return {
        id,
        name,
        description: `Description for ${name}`,
        visibility: 'private',
        bundleId: 'bundle-1',
        bundlePosition: position,
        createdAt: `2026-12-27T10:0${position}:00.000Z`,
    };
}

const baseBundle: Bundle = {
    id: 'bundle-1',
    name: 'Records',
    description: 'My vinyls',
    visibility: 'private',
    createdAt: '2026-12-27T10:00:00.000Z',
};

function detailsFor(collection: Collection): CollectionDetails {
    return {
        collection,
        columns: [
            {
                id: `column-name-${collection.id}`,
                collectionId: collection.id,
                label: 'Name',
                dataType: 'text',
                position: 1,
                enumValues: null,
                createdAt: '2026-12-27T10:00:00.000Z',
            },
            {
                id: `column-artist-${collection.id}`,
                collectionId: collection.id,
                label: 'Artist',
                dataType: 'text',
                position: 2,
                enumValues: null,
                createdAt: '2026-12-27T10:00:00.000Z',
            },
        ],
    };
}

function entryRow(collectionId: string, id: string, name: string): EntryRow {
    return {
        entry: {
            id,
            collectionId,
            createdAt: `2026-12-27T10:0${id.slice(-1)}:00.000Z`,
        },
        values: { [`column-name-${collectionId}`]: name },
    };
}

describe('BundlePageComponent', () => {
    let library: {
        getBundle: ReturnType<typeof vi.fn<(id: string) => Promise<BundleDetails | null>>>;
        getCollection: ReturnType<typeof vi.fn<(id: string) => Promise<CollectionDetails | null>>>;
        listEntries: ReturnType<typeof vi.fn<(collectionId: string) => Promise<EntryRow[]>>>;
        createEntry: ReturnType<typeof vi.fn>;
        updateEntry: ReturnType<typeof vi.fn>;
        deleteEntry: ReturnType<typeof vi.fn>;
        updateCollection: ReturnType<typeof vi.fn>;
        deleteCollection: ReturnType<typeof vi.fn<(id: string) => Promise<DeleteCollectionResult>>>;
        createColumn: ReturnType<typeof vi.fn>;
        updateColumn: ReturnType<typeof vi.fn>;
        deleteColumn: ReturnType<typeof vi.fn>;
        reorderColumn: ReturnType<typeof vi.fn>;
        updateBundle: ReturnType<typeof vi.fn<(id: string, input: UpdateBundleInput) => Promise<UpdateBundleResult>>>;
        deleteBundle: ReturnType<typeof vi.fn<(id: string) => Promise<DeleteBundleResult>>>;
        removeCollectionFromBundle: ReturnType<
            typeof vi.fn<(bundleId: string, collectionId: string) => Promise<RemoveCollectionFromBundleResult>>
        >;
        createCollection: ReturnType<typeof vi.fn<(input: CreateCollectionInput) => Promise<CreateCollectionResult>>>;
        listStandaloneCollections: ReturnType<typeof vi.fn<() => Promise<Collection[]>>>;
        addCollectionToBundle: ReturnType<
            typeof vi.fn<(bundleId: string, collectionId: string) => Promise<AddCollectionToBundleResult>>
        >;
        getCollectionSyncState: ReturnType<typeof vi.fn<(collectionId: string) => Promise<SyncState>>>;
    };
    let isWide: WritableSignal<boolean>;
    let ownerId: WritableSignal<string>;
    let refreshVersion: WritableSignal<number>;
    let syncVersion: WritableSignal<number>;
    let offline: WritableSignal<boolean>;
    let refreshData: ReturnType<typeof vi.fn<() => Promise<RefreshOutcome>>>;
    let currentBundle: Bundle;
    let currentMembers: Collection[];
    let detailsById: Map<string, CollectionDetails>;
    let entriesById: Map<string, EntryRow[]>;
    let exporter: { generate: ReturnType<typeof vi.fn<(document: ExportDocument) => Promise<Blob>>> };

    beforeEach(async () => {
        TestBed.resetTestingModule();
        currentBundle = { ...baseBundle };
        currentMembers = [
            member('collection-1', 'Vinyls', 1),
            member('collection-2', 'Wishlist', 2),
            member('collection-3', 'Favourites', 3),
        ];
        detailsById = new Map(currentMembers.map((item) => [item.id, detailsFor(item)]));
        entriesById = new Map();

        library = {
            getBundle: vi.fn(async (id: string) =>
                id === currentBundle.id
                    ? { bundle: { ...currentBundle }, collections: [...currentMembers] }
                    : null,
            ),
            getCollection: vi.fn(async (id: string) => detailsById.get(id) ?? null),
            listEntries: vi.fn(async (collectionId: string) => entriesById.get(collectionId) ?? []),
            createEntry: vi.fn(async () => ({ status: 'empty' as const })),
            updateEntry: vi.fn(async () => ({ status: 'not-found' as const })),
            deleteEntry: vi.fn(async () => ({ status: 'not-found' as const })),
            updateCollection: vi.fn(async () => ({ status: 'not-found' as const })),
            deleteCollection: vi.fn(async (id: string) => {
                if (!currentMembers.some((item) => item.id === id)) {
                    return { status: 'not-found' as const };
                }
                currentMembers = currentMembers.filter((item) => item.id !== id);
                return { status: 'deleted' as const };
            }),
            createColumn: vi.fn(async () => ({ status: 'invalid-label' as const })),
            updateColumn: vi.fn(async () => ({ status: 'not-found' as const })),
            deleteColumn: vi.fn(async () => ({ status: 'not-found' as const })),
            reorderColumn: vi.fn(async () => ({ status: 'not-found' as const })),
            updateBundle: vi.fn(async (id: string, input: UpdateBundleInput) => {
                if (id !== currentBundle.id) return { status: 'not-found' as const };
                currentBundle = {
                    ...currentBundle,
                    name: input.name,
                    description: input.description ?? null,
                    visibility: input.visibility ?? currentBundle.visibility,
                };
                return { status: 'saved' as const, bundle: { ...currentBundle } };
            }),
            deleteBundle: vi.fn(async (id: string) =>
                id === currentBundle.id
                    ? { status: 'deleted' as const }
                    : { status: 'not-found' as const },
            ),
            removeCollectionFromBundle: vi.fn(async (bundleId: string, collectionId: string) => {
                const found = currentMembers.find((item) => item.id === collectionId);
                if (bundleId !== currentBundle.id) return { status: 'bundle-not-found' as const };
                if (!found) return { status: 'not-a-member' as const };
                currentMembers = currentMembers.filter((item) => item.id !== collectionId);
                return {
                    status: 'removed' as const,
                    collection: { ...found, bundleId: null, bundlePosition: null },
                };
            }),
            createCollection: vi.fn(async (input: CreateCollectionInput) => {
                const created: Collection = {
                    ...member('collection-new', input.name, currentMembers.length + 1),
                    bundleId: input.bundleId ?? null,
                    description: input.description ?? null,
                };
                if (created.bundleId === currentBundle.id) currentMembers = [...currentMembers, created];
                detailsById.set(created.id, detailsFor(created));
                return { status: 'created' as const, collection: created };
            }),
            listStandaloneCollections: vi.fn(async () => []),
            addCollectionToBundle: vi.fn(async (bundleId: string, collectionId: string) => {
                const standalone = {
                    ...member(collectionId, `Standalone ${collectionId}`, currentMembers.length + 1),
                    bundleId: null,
                    bundlePosition: null,
                };
                if (bundleId !== currentBundle.id) return { status: 'bundle-not-found' as const };
                const added = { ...standalone, bundleId, bundlePosition: currentMembers.length + 1 };
                currentMembers = [...currentMembers, added];
                detailsById.set(added.id, detailsFor(added));
                return { status: 'added' as const, collection: added };
            }),
            getCollectionSyncState: vi.fn(async () => 'synced' as SyncState),
        };
        ownerId = signal('guest');
        isWide = signal(false);
        refreshVersion = signal(0);
        syncVersion = signal(0);
        offline = signal(false);
        refreshData = vi.fn(async (): Promise<RefreshOutcome> => 'refreshed');
        exporter = {
            generate: vi.fn(async () => new Blob(['pdf'], { type: 'application/pdf' })),
        };
        setupDownloadStubs();
        await TestBed.configureTestingModule({
            imports: [TestHostComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestHomeRouteComponent },
                    {
                        path: 'bundles/:bundleId/collections/:collectionId',
                        component: BundlePageComponent,
                    },
                    { path: 'bundles/:bundleId', pathMatch: 'full', component: BundlePageComponent },
                    { path: '**', component: TestHomeRouteComponent },
                ]),
                { provide: LibraryService, useValue: library },
                {
                    provide: OwnerScopeService,
                    useValue: {
                        activeOwnerId: ownerId.asReadonly(),
                        refreshVersion: refreshVersion.asReadonly(),
                        syncVersion: syncVersion.asReadonly(),
                        offline: offline.asReadonly(),
                        refreshData,
                    },
                },
                { provide: LayoutService, useValue: { isWide } },
                { provide: PDF_EXPORTER, useValue: exporter },
                {
                    provide: SignInGateService,
                    useValue: { ensureSignedIn: vi.fn(async () => 'signed-in' as const) },
                },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function settle(fixture: ComponentFixture<TestHostComponent>): Promise<void> {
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
    ): Promise<{ fixture: ComponentFixture<TestHostComponent>; host: HTMLElement; router: Router }> {
        const router = TestBed.inject(Router);
        const fixture = TestBed.createComponent(TestHostComponent);
        fixture.detectChanges();
        await router.navigateByUrl(url);
        await settle(fixture);
        return { fixture, host: fixture.nativeElement as HTMLElement, router };
    }

    function typeInto(
        fixture: ComponentFixture<TestHostComponent>,
        element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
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

    function filterInput(host: HTMLElement, label: string): HTMLInputElement {
        return host.querySelector<HTMLInputElement>(
            `input.text-filter-input[aria-label="Filter ${label}"]`,
        )!;
    }

    function headerSortButton(host: HTMLElement, label: string): HTMLButtonElement {
        return Array.from(host.querySelectorAll<HTMLButtonElement>('.sort-header-button'))
            .find((button) =>
                button.querySelector('.sort-header-label')?.textContent?.trim() === label,
            )!;
    }

    function headerAt(host: HTMLElement, index: number): HTMLTableCellElement {
        return host.querySelectorAll<HTMLTableCellElement>('.collection-table th')[index];
    }

    function visibleRowNames(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.collection-table tbody tr.entry-row'))
            .map((row) => row.querySelector('.entry-open-button')?.textContent?.trim() ?? '');
    }

    it('renders the bundle header, tabs in addition order, and the first tab active', async () => {
        const { host, router } = await renderAt('/bundles/bundle-1');

        expect(library.getBundle).toHaveBeenCalledWith('bundle-1');
        expect(host.querySelector('.bundle-name')?.textContent).toContain('Records');
        expect(host.querySelector('.bundle-description')?.textContent).toContain('My vinyls');
        expect(host.querySelector('.back-link')?.getAttribute('href')).toBe('/');
        const actionOrder = Array.from(host.querySelectorAll('.bundle-actions > *'))
            .map((element) => element.className.trim());
        expect(actionOrder).toEqual(['bundle-settings-button', 'bundle-export-button']);
        expect(host.querySelector('.bundle-settings-button')?.textContent).toContain('Bundle settings');
        expect(tabLabels(host)).toEqual(['Vinyls', 'Wishlist', 'Favourites']);
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(tabLink(host, 'Vinyls').classList.contains('active')).toBe(true);
        expect(tabLink(host, 'Vinyls').getAttribute('aria-current')).toBe('page');
        expect(tabLink(host, 'Wishlist').getAttribute('aria-current')).toBeNull();
        expect(tabLink(host, 'Vinyls').getAttribute('href')).toBe('/bundles/bundle-1');
        expect(tabLink(host, 'Wishlist').getAttribute('href'))
            .toBe('/bundles/bundle-1/collections/collection-2');
        expect(tabLink(host, 'Favourites').getAttribute('href'))
            .toBe('/bundles/bundle-1/collections/collection-3');
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
        expect(host.querySelector('app-collection-view .back-link')).toBeNull();
        expect(router.url).toBe('/bundles/bundle-1');
    });

    it('reloads the bundle and re-resolves the active tab when the active owner scope changes', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);

        currentBundle = { ...currentBundle, name: 'Records updated' };
        currentMembers = currentMembers.filter((item) => item.id !== 'collection-2');
        ownerId.set('account-a');
        fixture.detectChanges();
        await settle(fixture);

        // Initial load, the scope reload, and the fallback URL reload after removing the tab.
        expect(library.getBundle).toHaveBeenCalledTimes(3);
        expect(host.querySelector('.bundle-name')?.textContent).toContain('Records updated');
        expect(tabLabels(host)).toEqual(['Vinyls', 'Favourites']);
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(router.url).toBe('/bundles/bundle-1');
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
    });

    it('renders the bundle on the long-form route with the requested tab active and keeps it after reload', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');

        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(tabLink(host, 'Wishlist').getAttribute('aria-current')).toBe('page');
        expect(host.querySelector('.collection-name')?.textContent).toContain('Wishlist');

        await router.navigateByUrl('/');
        await settle(fixture);
        await router.navigateByUrl('/bundles/bundle-1/collections/collection-2');
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(host.querySelector('.collection-name')?.textContent).toContain('Wishlist');
    });

    it('updates the URL and renders the clicked tab collection', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1');

        tabLink(host, 'Wishlist').click();
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(host.querySelector('.collection-name')?.textContent).toContain('Wishlist');

        tabLink(host, 'Vinyls').click();
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1');
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
    });

    it('replaces the current history entry when switching tabs', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1');
        const navigateSpy = vi.spyOn(router, 'navigateByUrl');

        tabLink(host, 'Wishlist').click();
        await settle(fixture);

        expect(navigateSpy).toHaveBeenCalled();
        const extras = navigateSpy.mock.calls[navigateSpy.mock.calls.length - 1][1];
        expect(extras?.replaceUrl).toBe(true);
        expect(router.url).toBe('/bundles/bundle-1/collections/collection-2');
        expect(activeTabLabels(host)).toEqual(['Wishlist']);

        navigateSpy.mockRestore();
    });

    it('closes the phone filter sheet and resets state when switching tabs', async () => {
        isWide.set(false);
        entriesById.set('collection-2', [
            entryRow('collection-2', 'entry-1', 'Beta'),
            entryRow('collection-2', 'entry-2', 'Alpha'),
        ]);
        entriesById.set('collection-3', [
            entryRow('collection-3', 'entry-3', 'Delta'),
            entryRow('collection-3', 'entry-4', 'Gamma'),
        ]);
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');

        const toolbar = host.querySelector<HTMLButtonElement>('.mobile-filter-button')!;
        expect(toolbar.textContent?.trim()).toBe('Filter & sort');
        toolbar.click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(host.querySelector('.mobile-sheet')).not.toBeNull();

        const filter = host.querySelector<HTMLInputElement>(
            'input.mobile-text-filter-input[aria-label="Filter Name"]',
        )!;
        typeInto(fixture, filter, 'b');
        expect(Array.from(host.querySelectorAll('.entry-card .entry-card-headline'))
            .map((element) => element.textContent?.trim())).toEqual(['Beta']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);

        tabLink(host, 'Favourites').click();
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1/collections/collection-3');
        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(Array.from(host.querySelectorAll('.entry-card .entry-card-headline'))
            .map((element) => element.textContent?.trim())).toEqual(['Delta', 'Gamma']);
    });

    it('resets sort and filter when switching tabs', async () => {
        isWide.set(true);
        entriesById.set('collection-2', [
            entryRow('collection-2', 'entry-1', 'Beta'),
            entryRow('collection-2', 'entry-2', 'Alpha'),
        ]);
        entriesById.set('collection-3', [
            entryRow('collection-3', 'entry-3', 'Delta'),
            entryRow('collection-3', 'entry-4', 'Gamma'),
        ]);
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');

        typeInto(fixture, filterInput(host, 'Name'), 'b');
        headerSortButton(host, 'Name').click();
        fixture.detectChanges();

        expect(visibleRowNames(host)).toEqual(['Beta']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');

        tabLink(host, 'Favourites').click();
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1/collections/collection-3');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('none');
        expect(visibleRowNames(host)).toEqual(['Delta', 'Gamma']);

        tabLink(host, 'Wishlist').click();
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1/collections/collection-2');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
        expect(visibleRowNames(host)).toEqual(['Alpha', 'Beta']);
    });

    it('falls back to the first tab and replaces the URL for an unknown tab id', async () => {
        const { host, router } = await renderAt('/bundles/bundle-1/collections/unknown');

        expect(router.url).toBe('/bundles/bundle-1');
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
    });

    it('shows the not-found page for an unknown bundle id', async () => {
        library.getBundle.mockResolvedValue(null);
        const { host, router } = await renderAt('/bundles/missing');

        expect(host.querySelector('app-not-found-page')).not.toBeNull();
        expect(host.querySelector('#not-found-title')?.textContent).toContain('Not found');
        expect(host.querySelector('.bundle-name')).toBeNull();
        expect(router.url).toBe('/bundles/missing');
    });

    it('shows an empty bundle message and falls back to the short URL for an unknown tab', async () => {
        currentMembers = [];
        const { fixture, host, router } = await renderAt('/bundles/bundle-1');

        expect(host.querySelector('.bundle-empty')?.textContent)
            .toContain('This bundle has no collections yet.');
        expect(host.querySelectorAll('.bundle-tab')).toHaveLength(0);
        expect(host.querySelector('app-collection-view')).toBeNull();

        await router.navigateByUrl('/bundles/bundle-1/collections/unknown');
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1');
        expect(host.querySelector('.bundle-empty')?.textContent)
            .toContain('This bundle has no collections yet.');
    });

    it('opens Bundle settings with the bundle and member collections', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1');

        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();

        const settings = host.querySelector('app-bundle-settings');
        expect(settings).not.toBeNull();
        expect(settings!.querySelector<HTMLInputElement>('#bundle-settings-name')!.value)
            .toBe('Records');
        expect(Array.from(settings!.querySelectorAll('.member-name'))
            .map((element) => element.textContent?.trim()))
            .toEqual(['Vinyls', 'Wishlist', 'Favourites']);

        settings!.querySelector<HTMLButtonElement>('.close-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-bundle-settings')).toBeNull();
    });

    it('reloads tabs and settings members after a settings change removes a non-active member', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');

        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        const settings = host.querySelector('app-bundle-settings')!;
        settings.querySelector<HTMLButtonElement>('.member-remove-button')!.click();
        fixture.detectChanges();
        await settle(fixture);

        expect(library.removeCollectionFromBundle).toHaveBeenCalledWith('bundle-1', 'collection-1');
        expect(library.getBundle.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(tabLabels(host)).toEqual(['Wishlist', 'Favourites']);
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(router.url).toBe('/bundles/bundle-1/collections/collection-2');
        expect(Array.from(host.querySelectorAll('app-bundle-settings .member-name'))
            .map((element) => element.textContent?.trim()))
            .toEqual(['Wishlist', 'Favourites']);
        expect(host.querySelector('app-bundle-settings')).not.toBeNull();
    });

    it('reloads the bundle header after settings saves details', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1');

        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        const settings = host.querySelector('app-bundle-settings')!;
        typeInto(fixture, settings.querySelector<HTMLInputElement>('#bundle-settings-name')!, 'Updated records');
        settings.querySelector('.bundle-details-form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
        await settle(fixture);

        expect(library.updateBundle).toHaveBeenCalledWith('bundle-1', {
            name: 'Updated records',
            description: 'My vinyls',
            visibility: 'private',
        });
        expect(host.querySelector('.bundle-name')?.textContent).toContain('Updated records');
        expect(host.querySelector('app-bundle-settings')).not.toBeNull();
    });

    it('shows the share-link panel after making the bundle public from settings', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1');

        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        const settings = host.querySelector('app-bundle-settings')!;
        expect(settings.querySelector('.share-link-panel')).toBeNull();
        typeInto(fixture, settings.querySelector<HTMLSelectElement>('#bundle-settings-visibility')!, 'public');
        settings.querySelector('.bundle-details-form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
        await settle(fixture);

        expect(library.updateBundle).toHaveBeenCalledWith('bundle-1', {
            name: 'Records',
            description: 'My vinyls',
            visibility: 'public',
        });
        expect(host.querySelector('app-bundle-settings .share-link-panel')).not.toBeNull();
        expect(
            host.querySelector<HTMLInputElement>('app-bundle-settings #bundle-settings-share-link')!.value,
        ).toContain('/b/bundle-1');
    });

    it('keeps Bundle settings open across an owner scope change while the bundle resolves', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1');

        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-bundle-settings')).not.toBeNull();

        ownerId.set('account-a');
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-bundle-settings')).not.toBeNull();
        expect(host.querySelector('.bundle-name')?.textContent).toContain('Records');
    });

    it('closes Bundle settings and shows not-found when the bundle does not resolve in the new owner scope', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1');

        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-bundle-settings')).not.toBeNull();

        library.getBundle.mockResolvedValue(null);
        ownerId.set('account-a');
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-bundle-settings')).toBeNull();
        expect(host.querySelector('app-not-found-page')).not.toBeNull();
    });

    it('removing the active member relocates to the first remaining tab and replaces the long URL', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');

        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        const settings = host.querySelector('app-bundle-settings')!;
        const rows = Array.from(settings.querySelectorAll('.member-row'));
        const activeRow = rows.find((row) =>
            row.querySelector('.member-name')?.textContent?.trim() === 'Wishlist',
        )!;
        activeRow.querySelector<HTMLButtonElement>('.member-remove-button')!.click();
        fixture.detectChanges();
        await settle(fixture);

        expect(library.removeCollectionFromBundle).toHaveBeenCalledWith('bundle-1', 'collection-2');
        expect(router.url).toBe('/bundles/bundle-1');
        expect(tabLabels(host)).toEqual(['Vinyls', 'Favourites']);
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
    });

    it('deletes a member collection from its definition modal and removes its tab', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.delete-collection-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.confirm-delete-collection-button')!.click();
        fixture.detectChanges();
        await settle(fixture);

        expect(library.deleteCollection).toHaveBeenCalledWith('collection-2');
        expect(router.url).toBe('/bundles/bundle-1');
        expect(tabLabels(host)).toEqual(['Vinyls', 'Favourites']);
        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
    });

    it('navigates home after deleting the bundle from settings', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1');

        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.delete-bundle-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.confirm-delete-bundle-button')!.click();
        fixture.detectChanges();
        await settle(fixture);

        expect(library.deleteBundle).toHaveBeenCalledWith('bundle-1');
        expect(router.url).toBe('/');
        expect(host.querySelector('.test-home-route')).not.toBeNull();
    });

    it('opens the export modal from the bundle Export with one section per collection in tab order', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1');

        host.querySelector<HTMLButtonElement>('.bundle-export-button')!.click();
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1');
        expect(host.querySelector('app-export-modal .export-dialog')).not.toBeNull();
        const titles = Array.from(host.querySelectorAll('app-export-modal .export-section-title'))
            .map((title) => title.textContent?.trim());
        expect(titles).toEqual(['Vinyls', 'Wishlist', 'Favourites']);
        expect(host.querySelector('app-export-modal .export-all-columns')).not.toBeNull();
    });

    it('opens a single-collection export modal from a tab Export with the tab sort', async () => {
        isWide.set(true);
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        });
        entriesById.set('collection-2', [
            entryRow('collection-2', 'entry-1', 'Beta'),
            entryRow('collection-2', 'entry-2', 'Alpha'),
        ]);
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');

        headerSortButton(host, 'Name').click();
        fixture.detectChanges();

        host.querySelector<HTMLButtonElement>('.collection-export-button')!.click();
        await settle(fixture);

        expect(router.url).toBe('/bundles/bundle-1/collections/collection-2');
        const titles = Array.from(host.querySelectorAll('app-export-modal .export-section-title'))
            .map((title) => title.textContent?.trim());
        expect(titles).toEqual(['Wishlist']);

        host.querySelector<HTMLButtonElement>('.export-confirm-button')!.click();
        await settle(fixture);
        while (frames.length > 0) {
            const callbacks = frames.splice(0);
            for (const callback of callbacks) callback(0);
            await settle(fixture);
        }
        await settle(fixture);

        expect(exporter.generate).toHaveBeenCalledTimes(1);
        const exported = exporter.generate.mock.calls[0][0];
        expect(exported.kind).toBe('collection');
        expect(exported.title).toBe('Wishlist');
        expect(exported.sections[0].columns.map((column) => column.label))
            .toEqual(['Name', 'Artist']);
        expect(exported.sections[0].rows.map((row) => row.cells[0])).toEqual(['Beta', 'Alpha']);
    });

    it('updates tabs and the active collection in place when a refresh settles', async () => {
        isWide.set(true);
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');
        expect(library.getBundle).toHaveBeenCalledTimes(1);

        currentBundle = { ...currentBundle, name: 'Records updated' };
        const added = member('collection-4', 'New tab', 4);
        currentMembers = [...currentMembers, added];
        detailsById.set(added.id, detailsFor(added));
        entriesById.set('collection-2', [entryRow('collection-2', 'entry-9', 'Remote row')]);
        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('.bundle-name')?.textContent).toContain('Records updated');
        expect(tabLabels(host)).toEqual(['Vinyls', 'Wishlist', 'Favourites', 'New tab']);
        expect(activeTabLabels(host)).toEqual(['Wishlist']);
        expect(visibleRowNames(host)).toEqual(['Remote row']);
        expect(router.url).toBe('/bundles/bundle-1/collections/collection-2');
        expect(host.querySelector('.bundle-error')).toBeNull();
    });

    it('keeps Bundle settings open across a refresh', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1');
        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-bundle-settings')).not.toBeNull();

        currentBundle = { ...currentBundle, name: 'Records updated' };
        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-bundle-settings')).not.toBeNull();
        expect(host.querySelector('.bundle-name')?.textContent).toContain('Records updated');
    });

    it('falls back to the first tab and replaces the URL when the active tab is removed remotely', async () => {
        const { fixture, host, router } = await renderAt('/bundles/bundle-1/collections/collection-2');
        currentMembers = currentMembers.filter((item) => item.id !== 'collection-2');

        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);
        await vi.waitFor(() => {
            expect(router.url).toBe('/bundles/bundle-1');
        });
        await settle(fixture);

        expect(activeTabLabels(host)).toEqual(['Vinyls']);
        expect(tabLabels(host)).toEqual(['Vinyls', 'Favourites']);
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
    });

    it('keeps visible details when a refresh re-read fails', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1');

        library.getBundle.mockRejectedValue(new Error('read failed'));
        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('.bundle-name')?.textContent).toContain('Records');
        expect(tabLabels(host)).toEqual(['Vinyls', 'Wishlist', 'Favourites']);
        expect(host.querySelector('.bundle-error')).toBeNull();
    });

    it('closes Bundle settings and shows not-found when the bundle disappears on refresh', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1');
        host.querySelector<HTMLButtonElement>('.bundle-settings-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-bundle-settings')).not.toBeNull();

        library.getBundle.mockResolvedValue(null);
        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-bundle-settings')).toBeNull();
        expect(host.querySelector('app-not-found-page')).not.toBeNull();
    });
});
