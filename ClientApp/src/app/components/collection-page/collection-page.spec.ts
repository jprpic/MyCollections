import '@angular/compiler';
import { Component, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    Bundle,
    BundleDetails,
    CellValues,
    CollectionDetails,
    Column,
    CreateEntryResult,
    DeleteEntryResult,
    EntryRow,
    UpdateEntryResult,
} from '../../models/library.model';
import { LayoutService } from '../../services/layout.service';
import { LibraryService } from '../../services/library.service';
import { OwnerScopeService, RefreshOutcome } from '../../services/owner-scope.service';
import { PDF_EXPORTER } from '../../services/pdf-exporter';
import { SignInGateService } from '../../services/sign-in-gate.service';
import { buildAppUrl } from '../../utils/app-url.utils';
import { ExportDocument } from '../../utils/export.utils';
import { SyncState } from '../../models/sync.model';
import { BundlePageComponent } from '../bundle-page/bundle-page';
import { CollectionPageComponent } from './collection-page';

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

const nameColumn: Column = {
    id: 'column-1',
    collectionId: 'collection-1',
    label: 'Name',
    dataType: 'text',
    position: 1,
    enumValues: null,
    createdAt: '2026-12-27T10:00:00.000Z',
};

const artistColumn: Column = {
    ...nameColumn,
    id: 'column-2',
    label: 'Artist',
    position: 2,
};

function collectionDetails(
    collectionId = 'collection-1',
    name = 'Vinyls',
    description: string | null = 'Records I own',
): CollectionDetails {
    return {
        collection: {
            id: collectionId,
            name,
            description,
            visibility: 'private',
            bundleId: null,
            bundlePosition: null,
            createdAt: '2026-12-27T10:00:00.000Z',
        },
        columns: [{ ...nameColumn, collectionId }, { ...artistColumn, collectionId }],
    };
}

function entryRow(
    id: string,
    values: CellValues,
    createdAt = '2026-12-27T10:05:00.000Z',
): EntryRow {
    return {
        entry: { id, collectionId: 'collection-1', createdAt },
        values,
    };
}

describe('CollectionPageComponent', () => {
    let library: {
        getCollection: ReturnType<typeof vi.fn<(id: string) => Promise<CollectionDetails | null>>>;
        getBundle: ReturnType<typeof vi.fn<(bundleId: string) => Promise<BundleDetails | null>>>;
        listCollections: ReturnType<typeof vi.fn>;
        createCollection: ReturnType<typeof vi.fn>;
        listEntries: ReturnType<typeof vi.fn<(collectionId: string) => Promise<EntryRow[]>>>;
        createEntry: ReturnType<typeof vi.fn<(collectionId: string, values: CellValues) => Promise<CreateEntryResult>>>;
        updateEntry: ReturnType<typeof vi.fn<(entryId: string, values: CellValues) => Promise<UpdateEntryResult>>>;
        deleteEntry: ReturnType<typeof vi.fn<(entryId: string) => Promise<DeleteEntryResult>>>;
        updateCollection: ReturnType<typeof vi.fn>;
        deleteCollection: ReturnType<typeof vi.fn>;
        updateColumn: ReturnType<typeof vi.fn>;
        createColumn: ReturnType<typeof vi.fn>;
        deleteColumn: ReturnType<typeof vi.fn>;
        reorderColumn: ReturnType<typeof vi.fn>;
        updateBundle: ReturnType<typeof vi.fn>;
        deleteBundle: ReturnType<typeof vi.fn>;
        removeCollectionFromBundle: ReturnType<typeof vi.fn>;
        createBundle: ReturnType<typeof vi.fn>;
        listStandaloneCollections: ReturnType<typeof vi.fn>;
        addCollectionToBundle: ReturnType<typeof vi.fn>;
        getCollectionSyncState: ReturnType<typeof vi.fn<(collectionId: string) => Promise<SyncState>>>;
    };
    let isWide: WritableSignal<boolean>;
    let ownerId: WritableSignal<string>;
    let refreshVersion: WritableSignal<number>;
    let syncVersion: WritableSignal<number>;
    let offline: WritableSignal<boolean>;
    let refreshData: ReturnType<typeof vi.fn<() => Promise<RefreshOutcome>>>;
    let ensureSignedIn: ReturnType<typeof vi.fn>;
    let exporter: { generate: ReturnType<typeof vi.fn<(document: ExportDocument) => Promise<Blob>>> };

    beforeEach(async () => {
        TestBed.resetTestingModule();
        library = {
            getCollection: vi.fn(async () => null),
            getBundle: vi.fn(async () => null),
            listCollections: vi.fn(async () => []),
            createCollection: vi.fn(),
            listEntries: vi.fn(async () => []),
            createEntry: vi.fn(async () => ({ status: 'empty' })),
            updateEntry: vi.fn(async () => ({ status: 'not-found' })),
            deleteEntry: vi.fn(async () => ({ status: 'not-found' })),
            updateCollection: vi.fn(async () => ({ status: 'not-found' })),
            deleteCollection: vi.fn(async () => ({ status: 'not-found' })),
            updateColumn: vi.fn(async () => ({ status: 'not-found' })),
            createColumn: vi.fn(async () => ({ status: 'invalid-label' })),
            deleteColumn: vi.fn(async () => ({ status: 'not-found' })),
            reorderColumn: vi.fn(async () => ({ status: 'not-found' })),
            updateBundle: vi.fn(async () => ({ status: 'not-found' })),
            deleteBundle: vi.fn(async () => ({ status: 'not-found' })),
            removeCollectionFromBundle: vi.fn(async () => ({ status: 'not-a-member' })),
            createBundle: vi.fn(async () => ({ status: 'invalid-name' })),
            listStandaloneCollections: vi.fn(async () => []),
            addCollectionToBundle: vi.fn(async () => ({ status: 'bundle-not-found' })),
            getCollectionSyncState: vi.fn(async () => 'synced' as SyncState),
        };
        isWide = signal(false);
        ownerId = signal('guest');
        refreshVersion = signal(0);
        syncVersion = signal(0);
        offline = signal(false);
        refreshData = vi.fn(async (): Promise<RefreshOutcome> => 'refreshed');
        ensureSignedIn = vi.fn(async () => 'signed-in' as const);
        exporter = {
            generate: vi.fn(async () => new Blob(['pdf'], { type: 'application/pdf' })),
        };
        setupDownloadStubs();
        await TestBed.configureTestingModule({
            imports: [TestHostComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestHomeRouteComponent },
                    { path: 'collections/:collectionId', component: CollectionPageComponent },
                    {
                        path: 'bundles/:bundleId/collections/:collectionId',
                        component: BundlePageComponent,
                    },
                    {
                        path: 'bundles/:bundleId',
                        pathMatch: 'full',
                        component: BundlePageComponent,
                    },
                ]),
                { provide: LibraryService, useValue: library },
                { provide: LayoutService, useValue: { isWide } },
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
                { provide: PDF_EXPORTER, useValue: exporter },
                { provide: SignInGateService, useValue: { ensureSignedIn } },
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
        element: HTMLInputElement | HTMLSelectElement,
        value: string,
    ): void {
        element.value = value;
        element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input'));
        fixture.detectChanges();
    }

    function submitRowForm(fixture: ComponentFixture<TestHostComponent>, host: HTMLElement): void {
        host.querySelector('app-row-form form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
    }

    it('shows the collection name and description', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { host } = await renderAt('/collections/collection-1');

        expect(library.getCollection).toHaveBeenCalledWith('collection-1');
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
        expect(host.querySelector('.collection-description')?.textContent).toContain('Records I own');
    });

    it('renders an empty table with ordered column headers on wide screens', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        isWide.set(true);
        const { host } = await renderAt('/collections/collection-1');

        const table = host.querySelector('.collection-table');
        expect(table).not.toBeNull();
        expect(Array.from(host.querySelectorAll('.collection-table th .sort-header-label'))
            .map((header) => header.textContent?.trim())).toEqual(['Name', 'Artist']);
        expect(host.querySelectorAll('.collection-table tbody tr')).toHaveLength(0);
        expect(host.querySelector('.collection-empty')?.textContent).toContain('No entries yet');
        expect(host.querySelector('.collection-cards')).toBeNull();
    });

    it('renders empty cards and the empty state on phones', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        isWide.set(false);
        const { host } = await renderAt('/collections/collection-1');

        expect(host.querySelector('.collection-table')).toBeNull();
        expect(host.querySelector('.collection-cards')).not.toBeNull();
        expect(host.querySelector('.collection-empty')?.textContent).toContain('No entries yet');
    });

    it('omits the description element when the collection has no description', async () => {
        library.getCollection.mockResolvedValue(collectionDetails('collection-1', 'Vinyls', null));
        const { host } = await renderAt('/collections/collection-1');

        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
        expect(host.querySelector('.collection-description')).toBeNull();
    });

    it('renders the not-found page inline for an unknown or deleted collection id', async () => {
        library.getCollection.mockResolvedValue(null);
        const { host, router } = await renderAt('/collections/missing');

        expect(host.querySelector('.collection-name')).toBeNull();
        expect(host.querySelector('app-not-found-page')).not.toBeNull();
        expect(host.querySelector('#not-found-title')?.textContent).toContain('Not found');
        expect(router.url).toBe('/collections/missing');
    });

    it('reloads when the route collection id changes', async () => {
        library.getCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-1'
                ? collectionDetails('collection-1', 'Vinyls')
                : collectionDetails('collection-2', 'Books', null),
        );
        const { fixture, host, router } = await renderAt('/collections/collection-1');
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');

        await router.navigateByUrl('/collections/collection-2');
        await settle(fixture);

        expect(library.getCollection).toHaveBeenCalledWith('collection-2');
        expect(host.querySelector('.collection-name')?.textContent).toContain('Books');
    });

    it('navigates back to the home screen from the Back link', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLAnchorElement>('.back-link')!.click();
        await settle(fixture);

        expect(router.url).toBe('/');
        expect(host.querySelector('.test-home-route')).not.toBeNull();
    });

    it('loads entries and renders formatted rows in the wide table with blank empty cells', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-2': 'Pink Floyd' }),
            entryRow('entry-2', { 'column-1': 'Wish You Were Here' }),
        ]);
        isWide.set(true);
        const { host } = await renderAt('/collections/collection-1');

        expect(library.listEntries).toHaveBeenCalledWith('collection-1');
        const rows = Array.from(host.querySelectorAll('.collection-table tbody tr.entry-row'));
        expect(rows).toHaveLength(2);
        expect(Array.from(rows[0].querySelectorAll('td')).map((cell) => cell.textContent?.trim()))
            .toEqual(['Dark Side', 'Pink Floyd']);
        expect(Array.from(rows[1].querySelectorAll('td')).map((cell) => cell.textContent?.trim()))
            .toEqual(['Wish You Were Here', '']);
        expect(host.querySelector('.collection-empty')).toBeNull();
    });

    it('opens the create row form from Add entry, saves, closes, and reloads the list', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        const newRow = entryRow('entry-new', { 'column-1': 'New Record' });
        library.listEntries
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([newRow]);
        library.createEntry.mockResolvedValue({ status: 'created', row: newRow });
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).not.toBeNull();
        expect(host.querySelector('#row-form-title')?.textContent).toContain('Add entry');

        typeInto(fixture, host.querySelector<HTMLInputElement>('#row-form-field-column-1')!, '  New Record  ');
        submitRowForm(fixture, host);
        await settle(fixture);

        expect(library.createEntry).toHaveBeenCalledWith('collection-1', { 'column-1': 'New Record' });
        expect(host.querySelector('app-row-form')).toBeNull();
        expect(library.listEntries).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.entry-row')?.textContent).toContain('New Record');
    });

    it('opens the prefilled edit form from a table row and saves via updateEntry', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        const row = entryRow('entry-1', { 'column-1': 'Dark Side', 'column-2': 'Pink Floyd' });
        library.listEntries.mockResolvedValue([row]);
        library.updateEntry.mockResolvedValue({ status: 'saved', row });
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLElement>('.entry-row')!.click();
        fixture.detectChanges();
        expect(host.querySelector('#row-form-title')?.textContent).toContain('Edit entry');
        expect(host.querySelector<HTMLInputElement>('#row-form-field-column-1')!.value).toBe('Dark Side');
        expect(host.querySelector<HTMLInputElement>('#row-form-field-column-2')!.value).toBe('Pink Floyd');

        typeInto(fixture, host.querySelector<HTMLInputElement>('#row-form-field-column-2')!, 'Floyd');
        submitRowForm(fixture, host);
        await settle(fixture);

        expect(library.updateEntry).toHaveBeenCalledWith('entry-1', {
            'column-1': 'Dark Side',
            'column-2': 'Floyd',
        });
        expect(host.querySelector('app-row-form')).toBeNull();
        expect(library.listEntries).toHaveBeenCalledTimes(2);
    });

    it('opens the row form from the focusable row open button', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.entry-open-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('app-row-form')).not.toBeNull();
        expect(host.querySelector('#row-form-title')?.textContent).toContain('Edit entry');
    });

    it('renders phone cards with a headline and non-empty label/value lines that open the row form', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-2': 'Pink Floyd' }),
            entryRow('entry-2', { 'column-1': 'Wish You Were Here' }),
        ]);
        isWide.set(false);
        const { fixture, host } = await renderAt('/collections/collection-1');

        const cards = Array.from(host.querySelectorAll<HTMLButtonElement>('.entry-card'));
        expect(cards).toHaveLength(2);
        expect(cards[0].querySelector('.entry-card-headline')?.textContent).toContain('Dark Side');
        const lines = Array.from(cards[0].querySelectorAll('.entry-card-line'));
        expect(lines).toHaveLength(1);
        expect(lines[0].querySelector('.entry-card-label')?.textContent).toContain('Artist');
        expect(lines[0].querySelector('.entry-card-value')?.textContent).toContain('Pink Floyd');
        expect(cards[1].querySelector('.entry-card-headline')?.textContent).toContain('Wish You Were Here');
        expect(cards[1].querySelectorAll('.entry-card-line')).toHaveLength(0);
        expect(host.querySelector('.collection-empty')).toBeNull();

        cards[0].click();
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).not.toBeNull();
        expect(host.querySelector('#row-form-title')?.textContent).toContain('Edit entry');
        expect(host.querySelector<HTMLInputElement>('#row-form-field-column-1')!.value).toBe('Dark Side');
    });

    it('deletes an entry after confirmation and reloads the list', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries
            .mockResolvedValueOnce([entryRow('entry-1', { 'column-1': 'Dark Side' })])
            .mockResolvedValueOnce([]);
        library.deleteEntry.mockResolvedValue({ status: 'deleted' });
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLElement>('.entry-row')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.delete-entry-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.delete-confirm')).not.toBeNull();
        host.querySelector<HTMLButtonElement>('.confirm-delete-button')!.click();
        await settle(fixture);

        expect(library.deleteEntry).toHaveBeenCalledWith('entry-1');
        expect(host.querySelector('app-row-form')).toBeNull();
        expect(library.listEntries).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.entry-row')).toBeNull();
        expect(host.querySelector('.collection-empty')).not.toBeNull();
    });

    it('keeps the row form open with a quiet error when saving fails', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.createEntry.mockRejectedValue(new Error('storage failed'));
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#row-form-field-column-1')!, 'Dark Side');
        submitRowForm(fixture, host);
        await settle(fixture);

        expect(host.querySelector('app-row-form')).not.toBeNull();
        expect(host.querySelector('app-row-form .form-error')?.textContent).toContain('Could not save');
        expect(library.listEntries).toHaveBeenCalledTimes(1);
    });

    it('keeps the row form open with the draft and a limit message when the entry cap is reached', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([entryRow('entry-1', { 'column-1': 'Existing' })]);
        library.createEntry.mockResolvedValue({
            status: 'limit-reached',
            limit: 'max_entries_per_collection',
            max: 2,
        });
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#row-form-field-column-1')!, 'Dark Side');
        submitRowForm(fixture, host);
        await settle(fixture);

        expect(host.querySelector('app-row-form')).not.toBeNull();
        expect(host.querySelector<HTMLInputElement>('#row-form-field-column-1')!.value)
            .toBe('Dark Side');
        expect(host.querySelector('app-row-form .form-error')?.textContent)
            .toContain('at most 2 entries');
        expect(library.listEntries).toHaveBeenCalledTimes(1);
        expect(host.querySelectorAll('.entry-card')).toHaveLength(1);
    });

    it('closes an open row form when the route collection id changes', async () => {
        library.getCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-1'
                ? collectionDetails('collection-1', 'Vinyls')
                : collectionDetails('collection-2', 'Books', null),
        );
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).not.toBeNull();

        await router.navigateByUrl('/collections/collection-2');
        await settle(fixture);

        expect(host.querySelector('app-row-form')).toBeNull();
        expect(host.querySelector('.collection-name')?.textContent).toContain('Books');
    });

    it('opens the Edit table modal with the current collection and columns', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();

        const modal = host.querySelector('app-collection-definition-modal');
        expect(modal).not.toBeNull();
        expect(modal!.querySelector<HTMLInputElement>('#definition-name')!.value).toBe('Vinyls');
        expect(modal!.querySelector<HTMLTextAreaElement>('#definition-description')!.value)
            .toBe('Records I own');
        expect(Array.from(modal!.querySelectorAll('.column-open-button'))
            .map((button) => button.textContent?.trim())).toEqual(['Name', 'Artist']);
    });

    it('closes an open row form when Edit table is opened', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).not.toBeNull();

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('app-row-form')).toBeNull();
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();
    });

    it('reloads details and entries in place after the modal saves changes', async () => {
        const updatedDetails: CollectionDetails = {
            collection: { ...collectionDetails().collection, name: 'Records' },
            columns: [
                { ...nameColumn, collectionId: 'collection-1' },
                { ...artistColumn, collectionId: 'collection-1' },
                {
                    id: 'column-3',
                    collectionId: 'collection-1',
                    label: 'Year',
                    dataType: 'number',
                    position: 3,
                    enumValues: null,
                    createdAt: '2026-12-27T10:00:00.000Z',
                },
            ],
        };
        isWide.set(true);
        library.getCollection
            .mockResolvedValueOnce(collectionDetails())
            .mockResolvedValueOnce(updatedDetails);
        library.listEntries
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([entryRow('entry-new', { 'column-1': 'New Record' })]);
        library.updateCollection.mockResolvedValue({
            status: 'saved',
            collection: updatedDetails.collection,
        });
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        const nameInput = host.querySelector<HTMLInputElement>('#definition-name')!;
        typeInto(fixture, nameInput, 'Records');
        host.querySelector('.collection-details-form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
        await settle(fixture);

        expect(library.updateCollection).toHaveBeenCalledWith('collection-1', {
            name: 'Records',
            description: 'Records I own',
            visibility: 'private',
        });
        expect(library.getCollection).toHaveBeenCalledTimes(2);
        expect(library.listEntries).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.collection-name')?.textContent).toContain('Records');
        expect(Array.from(host.querySelectorAll('.collection-table th .sort-header-label'))
            .map((header) => header.textContent?.trim())).toEqual(['Name', 'Artist', 'Year']);
        expect(host.querySelector('.entry-row')?.textContent).toContain('New Record');
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();
    });

    it('closes the modal and navigates home when the collection is deleted', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.deleteCollection.mockResolvedValue({ status: 'deleted' });
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.delete-collection-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.confirm-delete-collection-button')!.click();
        await settle(fixture);

        expect(library.deleteCollection).toHaveBeenCalledWith('collection-1');
        expect(router.url).toBe('/');
        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
        expect(host.querySelector('.test-home-route')).not.toBeNull();
    });

    it('closes the modal without navigating when Closed is clicked', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.close-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
        expect(router.url).toBe('/collections/collection-1');
    });

    it('closes the modal when the route collection id changes', async () => {
        library.getCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-1'
                ? collectionDetails('collection-1', 'Vinyls')
                : collectionDetails('collection-2', 'Books', null),
        );
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();

        await router.navigateByUrl('/collections/collection-2');
        await settle(fixture);

        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
        expect(host.querySelector('.collection-name')?.textContent).toContain('Books');
    });

    const conditionColumn: Column = {
        id: 'column-3',
        collectionId: 'collection-1',
        label: 'Condition',
        dataType: 'enum',
        position: 3,
        enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
        createdAt: '2026-12-27T10:00:00.000Z',
    };

    it('passes the page entries into the definition modal values editor', async () => {
        const details: CollectionDetails = {
            collection: collectionDetails().collection,
            columns: [...collectionDetails().columns, conditionColumn],
        };
        library.getCollection.mockResolvedValue(details);
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();

        const columnButtons = Array.from(
            host.querySelectorAll<HTMLButtonElement>(
                'app-collection-definition-modal .column-open-button',
            ),
        );
        columnButtons[2].click();
        fixture.detectChanges();

        host.querySelector<HTMLButtonElement>(
            'app-collection-definition-modal .value-delete-button',
        )!.click();
        fixture.detectChanges();

        expect(host.querySelector(
            'app-collection-definition-modal .value-delete-confirm',
        )?.textContent).toContain(
            'Delete value "M"? 1 entry uses it. Its cell will be cleared when you save.',
        );
    });

    it('shows renamed enum labels and cleared cells in place after an enum save', async () => {
        isWide.set(true);
        const baseDetails = collectionDetails();
        const initialDetails: CollectionDetails = {
            collection: baseDetails.collection,
            columns: [...baseDetails.columns, conditionColumn],
        };
        const updatedEnumColumn: Column = {
            ...conditionColumn,
            enumValues: [{ id: 'vg', label: 'Very Good' }],
        };
        const updatedDetails: CollectionDetails = {
            collection: baseDetails.collection,
            columns: [...baseDetails.columns, updatedEnumColumn],
        };
        library.getCollection
            .mockResolvedValueOnce(initialDetails)
            .mockResolvedValueOnce(updatedDetails);
        library.listEntries
            .mockResolvedValueOnce([
                entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
                entryRow('entry-2', { 'column-1': 'Wish', 'column-3': 'vg' }),
            ])
            .mockResolvedValueOnce([
                entryRow('entry-1', { 'column-1': 'Dark Side' }),
                entryRow('entry-2', { 'column-1': 'Wish', 'column-3': 'vg' }),
            ]);
        library.updateColumn.mockResolvedValueOnce({
            status: 'saved',
            column: updatedEnumColumn,
        });
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        const columnButtons = Array.from(
            host.querySelectorAll<HTMLButtonElement>(
                'app-collection-definition-modal .column-open-button',
            ),
        );
        columnButtons[2].click();
        fixture.detectChanges();

        const inputs = Array.from(
            host.querySelectorAll<HTMLInputElement>(
                'app-collection-definition-modal .value-label-input',
            ),
        );
        typeInto(fixture, inputs[1], 'Very Good');
        host.querySelectorAll<HTMLButtonElement>(
            'app-collection-definition-modal .value-delete-button',
        )[0].click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>(
            'app-collection-definition-modal .confirm-delete-value-button',
        )!.click();
        fixture.detectChanges();
        host.querySelector('app-collection-definition-modal app-column-form form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
        await settle(fixture);

        expect(library.updateColumn).toHaveBeenCalledWith('column-3', {
            label: 'Condition',
            enumValues: [{ id: 'vg', label: 'Very Good' }],
        });
        expect(library.getCollection).toHaveBeenCalledTimes(2);
        expect(library.listEntries).toHaveBeenCalledTimes(2);

        const rows = Array.from(host.querySelectorAll('.collection-table tbody tr.entry-row'));
        expect(rows).toHaveLength(2);
        expect(Array.from(rows[0].querySelectorAll('td')).map((cell) => cell.textContent?.trim()))
            .toEqual(['Dark Side', '', '']);
        expect(Array.from(rows[1].querySelectorAll('td')).map((cell) => cell.textContent?.trim()))
            .toEqual(['Wish', '', 'Very Good']);

        isWide.set(false);
        fixture.detectChanges();
        const cards = Array.from(host.querySelectorAll<HTMLButtonElement>('.entry-card'));
        expect(cards).toHaveLength(2);
        expect(cards[0].querySelectorAll('.entry-card-line')).toHaveLength(0);
        expect(cards[1].querySelector('.entry-card-value')?.textContent).toContain('Very Good');
    });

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
        fixture: ComponentFixture<TestHostComponent>,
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
        fixture: ComponentFixture<TestHostComponent>,
        checkbox: HTMLInputElement,
        checked: boolean,
    ): void {
        checkbox.checked = checked;
        checkbox.dispatchEvent(new Event('change'));
        fixture.detectChanges();
    }

    function visibleRowNames(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.collection-table tbody tr.entry-row'))
            .map((row) => row.querySelector('.entry-open-button')?.textContent?.trim() ?? '');
    }

    function cardHeadlines(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.entry-card .entry-card-headline'))
            .map((element) => element.textContent?.trim() ?? '');
    }

    function detailsWithCondition(): CollectionDetails {
        const base = collectionDetails();
        return { collection: base.collection, columns: [...base.columns, { ...conditionColumn }] };
    }

    it('sorts entries by the first column ascending by default with blanks last', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Wish You Were Here' }),
            entryRow('entry-2', { 'column-1': 'Dark Side' }),
            entryRow('entry-3', { 'column-2': 'No name' }),
        ]);
        const { host } = await renderAt('/collections/collection-1');

        expect(visibleRowNames(host)).toEqual(['Dark Side', 'Wish You Were Here', '']);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('none');
    });

    it('sorts ascending on a new header, toggles descending on the active header, and exposes aria-sort', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Beta', 'column-2': 'Zed' }),
            entryRow('entry-2', { 'column-1': 'Alpha', 'column-2': 'Amy' }),
            entryRow('entry-3', { 'column-1': 'Gamma', 'column-2': 'Bob' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');
        expect(visibleRowNames(host)).toEqual(['Alpha', 'Beta', 'Gamma']);

        headerSortButton(host, 'Name').click();
        fixture.detectChanges();
        expect(visibleRowNames(host)).toEqual(['Gamma', 'Beta', 'Alpha']);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('none');
        expect(headerSortButton(host, 'Name').textContent).toContain('sorted descending');

        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();
        expect(visibleRowNames(host)).toEqual(['Alpha', 'Gamma', 'Beta']);
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('ascending');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('none');

        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();
        expect(visibleRowNames(host)).toEqual(['Beta', 'Gamma', 'Alpha']);
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('descending');
    });

    it('filters text columns case-insensitively by starts-with, shows a chip, and clears from the chip', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side' }),
            entryRow('entry-2', { 'column-1': 'dark side of the moon' }),
            entryRow('entry-3', { 'column-1': 'Wish You Were Here' }),
            entryRow('entry-4', { 'column-1': 'Darker' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        typeInto(fixture, filterInput(host, 'Name'), '  DARK  ');

        expect(visibleRowNames(host)).toEqual(['Dark Side', 'dark side of the moon', 'Darker']);
        expect(host.querySelector('.filter-chip-label')?.textContent)
            .toContain('Name: starts with "DARK"');

        host.querySelector<HTMLButtonElement>('button[aria-label="Clear Name filter"]')!.click();
        fixture.detectChanges();

        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(visibleRowNames(host)).toHaveLength(4);
    });

    it('filters enum columns with a multi-select of values and shows a chip', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(detailsWithCondition());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
            entryRow('entry-2', { 'column-1': 'Wish', 'column-3': 'vg' }),
            entryRow('entry-3', { 'column-1': 'Another', 'column-3': 'm' }),
            entryRow('entry-4', { 'column-1': 'No condition' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        setCheckbox(fixture, enumOption(fixture, host, 'M'), true);
        expect(visibleRowNames(host)).toEqual(['Another', 'Dark Side']);
        expect(host.querySelector('.filter-chip-label')?.textContent).toContain('Condition: M');

        setCheckbox(fixture, enumOption(fixture, host, 'VG'), true);
        expect(visibleRowNames(host)).toEqual(['Another', 'Dark Side', 'Wish']);
        expect(host.querySelector('.filter-chip-label')?.textContent).toContain('Condition: M, VG');

        setCheckbox(fixture, enumOption(fixture, host, 'VG'), false);
        setCheckbox(fixture, enumOption(fixture, host, 'M'), false);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(visibleRowNames(host)).toHaveLength(4);
    });

    it('opens the enum filter in a floating panel outside the table and closes it with Escape', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(detailsWithCondition());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
            entryRow('entry-2', { 'column-1': 'Wish', 'column-3': 'vg' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        const trigger = host.querySelector<HTMLButtonElement>('.enum-filter-trigger')!;
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
        expect(trigger.getAttribute('aria-label')).toBe('Filter Condition');
        expect(host.querySelector('.enum-filter-panel')).toBeNull();

        trigger.click();
        fixture.detectChanges();

        expect(trigger.getAttribute('aria-expanded')).toBe('true');
        const panel = host.querySelector<HTMLElement>('.enum-filter-panel')!;
        expect(panel.getAttribute('aria-label')).toBe('Filter Condition');
        expect(host.querySelector('.collection-table .enum-filter-panel')).toBeNull();
        expect(panel.querySelectorAll('.enum-filter-option')).toHaveLength(2);

        setCheckbox(fixture, enumOption(fixture, host, 'M'), true);
        expect(host.querySelector('.filter-chip-label')?.textContent).toContain('Condition: M');

        host.querySelector<HTMLButtonElement>('.enum-filter-clear')!.click();
        fixture.detectChanges();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(visibleRowNames(host)).toHaveLength(2);

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();

        expect(host.querySelector('.enum-filter-panel')).toBeNull();
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });

    it('combines filters with AND, clears one chip, and clears all filters while keeping sort', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(detailsWithCondition());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
            entryRow('entry-2', { 'column-1': 'dark moon', 'column-3': 'vg' }),
            entryRow('entry-3', { 'column-1': 'Wish', 'column-3': 'm' }),
            entryRow('entry-4', { 'column-1': 'Darker', 'column-3': 'm' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        headerSortButton(host, 'Name').click();
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'dark');
        setCheckbox(fixture, enumOption(fixture, host, 'M'), true);

        expect(visibleRowNames(host)).toEqual(['Darker', 'Dark Side']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(2);

        host.querySelector<HTMLButtonElement>('button[aria-label="Clear Name filter"]')!.click();
        fixture.detectChanges();

        expect(visibleRowNames(host)).toEqual(['Wish', 'Darker', 'Dark Side']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(host.querySelector('.filter-chip-label')?.textContent).toContain('Condition: M');

        host.querySelector<HTMLButtonElement>('.clear-filters-button')!.click();
        fixture.detectChanges();

        expect(visibleRowNames(host)).toEqual(['Wish', 'Darker', 'Dark Side', 'dark moon']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');
    });

    it('shows a calm filtered-empty message while keeping chips and controls', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        typeInto(fixture, filterInput(host, 'Name'), 'zzz');

        expect(host.querySelectorAll('.entry-row')).toHaveLength(0);
        expect(host.querySelector('.collection-filtered-empty')?.textContent)
            .toContain('No entries match these filters');
        expect(host.querySelector('.collection-empty')?.textContent)
            .not.toContain('No entries yet');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(filterInput(host, 'Name')).not.toBeNull();
    });

    it('keeps the no-entries empty state even when a filter is active', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        typeInto(fixture, filterInput(host, 'Name'), 'dark');

        expect(host.querySelector('.collection-empty')?.textContent).toContain('No entries yet');
        expect(host.querySelector('.collection-filtered-empty')).toBeNull();
    });

    it('keeps active sort and filter after adding and editing an entry', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        const baseEntries = [
            entryRow('entry-1', { 'column-1': 'Beta' }),
            entryRow('entry-2', { 'column-1': 'Alpha' }),
        ];
        const added = entryRow('entry-3', { 'column-1': 'Brass' }, '2026-12-27T10:09:00.000Z');
        const edited = entryRow('entry-3', { 'column-1': 'Zinc' }, '2026-12-27T10:09:00.000Z');
        library.listEntries
            .mockResolvedValueOnce(baseEntries)
            .mockResolvedValueOnce([...baseEntries, added])
            .mockResolvedValueOnce([baseEntries[0], baseEntries[1], edited]);
        library.createEntry.mockResolvedValue({ status: 'created', row: added });
        library.updateEntry.mockResolvedValue({ status: 'saved', row: edited });
        const { fixture, host } = await renderAt('/collections/collection-1');

        headerSortButton(host, 'Name').click();
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'b');

        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#row-form-field-column-1')!, 'Brass');
        submitRowForm(fixture, host);
        await settle(fixture);

        expect(visibleRowNames(host)).toEqual(['Brass', 'Beta']);
        expect(filterInput(host, 'Name').value).toBe('b');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');

        host.querySelector<HTMLElement>('.entry-row')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#row-form-field-column-1')!, 'Zinc');
        submitRowForm(fixture, host);
        await settle(fixture);

        expect(library.updateEntry).toHaveBeenCalledWith('entry-3', { 'column-1': 'Zinc' });
        expect(visibleRowNames(host)).toEqual(['Beta']);
        expect(filterInput(host, 'Name').value).toBe('b');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
    });

    it('passes the full entries to the definition modal while the view is filtered', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(detailsWithCondition());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
            entryRow('entry-2', { 'column-1': 'Wish', 'column-3': 'm' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        typeInto(fixture, filterInput(host, 'Name'), 'dark');
        expect(visibleRowNames(host)).toEqual(['Dark Side']);

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        const columnButtons = Array.from(
            host.querySelectorAll<HTMLButtonElement>(
                'app-collection-definition-modal .column-open-button',
            ),
        );
        columnButtons[2].click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>(
            'app-collection-definition-modal .value-delete-button',
        )!.click();
        fixture.detectChanges();

        expect(
            host.querySelector(
                'app-collection-definition-modal .value-delete-confirm',
            )?.textContent,
        ).toContain('2 entries use it');
    });

    it('resets sort and filters when the route collection id changes and when leaving and returning', async () => {
        isWide.set(true);
        library.getCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-2'
                ? collectionDetails('collection-2', 'Books', null)
                : collectionDetails(),
        );
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Beta' }),
            entryRow('entry-2', { 'column-1': 'Alpha' }),
        ]);
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        typeInto(fixture, filterInput(host, 'Name'), 'b');
        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);

        await router.navigateByUrl('/collections/collection-2');
        await settle(fixture);

        expect(host.querySelector('.collection-name')?.textContent).toContain('Books');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('none');

        typeInto(fixture, filterInput(host, 'Name'), 'a');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        await router.navigateByUrl('/');
        await settle(fixture);
        await router.navigateByUrl('/collections/collection-1');
        await settle(fixture);

        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
    });

    it('resets sort and filters and reloads entries when the active owner scope changes', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Beta' }),
            entryRow('entry-2', { 'column-1': 'Alpha' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        typeInto(fixture, filterInput(host, 'Name'), 'b');
        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();
        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('descending');

        ownerId.set('account-a');
        fixture.detectChanges();
        await settle(fixture);

        expect(library.getCollection).toHaveBeenCalledTimes(2);
        expect(library.listEntries).toHaveBeenCalledTimes(2);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('none');
    });

    it('keeps the definition modal open across an owner scope change while the collection resolves and closes the row form', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();

        ownerId.set('account-a');
        fixture.detectChanges();
        await settle(fixture);
        expect(library.getCollection).toHaveBeenCalledTimes(2);
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();

        host.querySelector<HTMLButtonElement>('.close-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).not.toBeNull();

        ownerId.set('account-b');
        fixture.detectChanges();
        await settle(fixture);
        expect(host.querySelector('app-row-form')).toBeNull();
    });

    it('closes the definition modal when the collection does not resolve in the new owner scope', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();

        library.getCollection.mockResolvedValue(null);
        ownerId.set('account-a');
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
        expect(host.querySelector('app-not-found-page')).not.toBeNull();
    });

    it('shows the share-link panel after making the collection public from the definition modal', async () => {
        const privateDetails = collectionDetails();
        const publicDetails: CollectionDetails = {
            ...privateDetails,
            collection: { ...privateDetails.collection, visibility: 'public' },
        };
        library.getCollection
            .mockResolvedValueOnce(privateDetails)
            .mockResolvedValueOnce(publicDetails);
        library.updateCollection.mockResolvedValue({
            status: 'saved',
            collection: publicDetails.collection,
        });
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#definition-visibility')!, 'public');
        host.querySelector('.collection-details-form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledWith('make this collection public');
        expect(library.updateCollection).toHaveBeenCalledWith('collection-1', {
            name: 'Vinyls',
            description: 'Records I own',
            visibility: 'public',
        });
        const panel = host.querySelector('app-collection-definition-modal .share-link-panel');
        expect(panel).not.toBeNull();
        expect(
            host.querySelector<HTMLInputElement>(
                'app-collection-definition-modal #definition-share-link',
            )!.value,
        ).toBe(buildAppUrl('/c/collection-1'));
    });

    it('renders sorted and filtered entries as phone cards and shows chips and filtered-empty across layouts', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Wish You Were Here', 'column-2': 'Pink Floyd' }),
            entryRow('entry-2', { 'column-1': 'Dark Side', 'column-2': 'Pink Floyd' }),
        ]);
        isWide.set(false);
        const { fixture, host } = await renderAt('/collections/collection-1');

        expect(cardHeadlines(host)).toEqual(['Dark Side', 'Wish You Were Here']);
        expect(host.querySelector('.text-filter-input')).toBeNull();

        isWide.set(true);
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'dark');
        expect(visibleRowNames(host)).toEqual(['Dark Side']);

        isWide.set(false);
        fixture.detectChanges();
        expect(cardHeadlines(host)).toEqual(['Dark Side']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);

        isWide.set(true);
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'zzz');
        isWide.set(false);
        fixture.detectChanges();
        expect(cardHeadlines(host)).toEqual([]);
        expect(host.querySelector('.collection-filtered-empty')?.textContent)
            .toContain('No entries match these filters');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
    });

    it('keeps active sort and filter after deleting an entry', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        const beta = entryRow('entry-1', { 'column-1': 'Beta' });
        const alpha = entryRow('entry-2', { 'column-1': 'Alpha' });
        library.listEntries
            .mockResolvedValueOnce([beta, alpha])
            .mockResolvedValueOnce([alpha]);
        library.deleteEntry.mockResolvedValue({ status: 'deleted' });
        const { fixture, host } = await renderAt('/collections/collection-1');

        headerSortButton(host, 'Name').click();
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'b');
        expect(visibleRowNames(host)).toEqual(['Beta']);

        host.querySelector<HTMLElement>('.entry-row')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.delete-entry-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.confirm-delete-button')!.click();
        await settle(fixture);

        expect(library.deleteEntry).toHaveBeenCalledWith('entry-1');
        expect(visibleRowNames(host)).toEqual([]);
        expect(filterInput(host, 'Name').value).toBe('b');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(host.querySelector('.collection-filtered-empty')?.textContent)
            .toContain('No entries match these filters');
    });

    it('reconciles active sort and filters when the definition modal changes columns', async () => {
        isWide.set(true);
        const initialDetails = detailsWithCondition();
        const updatedDetails: CollectionDetails = {
            collection: { ...initialDetails.collection, name: 'Records' },
            columns: [initialDetails.columns[0], initialDetails.columns[2]],
        };
        library.getCollection
            .mockResolvedValueOnce(initialDetails)
            .mockResolvedValueOnce(updatedDetails);
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
            entryRow('entry-2', { 'column-1': 'Wish', 'column-3': 'm' }),
        ]);
        library.updateCollection.mockResolvedValue({
            status: 'saved',
            collection: updatedDetails.collection,
        });
        const { fixture, host } = await renderAt('/collections/collection-1');

        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'dark');
        expect(visibleRowNames(host)).toEqual(['Dark Side']);

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#definition-name')!, 'Records');
        host.querySelector('.collection-details-form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
        await settle(fixture);

        expect(library.getCollection).toHaveBeenCalledTimes(2);
        expect(Array.from(host.querySelectorAll('.collection-table th .sort-header-label'))
            .map((header) => header.textContent?.trim())).toEqual(['Name', 'Condition']);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('none');
        expect(filterInput(host, 'Name').value).toBe('dark');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(visibleRowNames(host)).toEqual(['Dark Side']);
    });

    function mobileToolbarButton(host: HTMLElement): HTMLButtonElement {
        return host.querySelector<HTMLButtonElement>('.mobile-filter-button')!;
    }

    async function openMobileSheet(
        fixture: ComponentFixture<TestHostComponent>,
        host: HTMLElement,
    ): Promise<HTMLElement> {
        mobileToolbarButton(host).click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        return host.querySelector<HTMLElement>('.mobile-sheet')!;
    }

    function mobileSortSelect(host: HTMLElement): HTMLSelectElement {
        return host.querySelector<HTMLSelectElement>('.mobile-sort-select')!;
    }

    function mobileDirectionButton(host: HTMLElement): HTMLButtonElement {
        return host.querySelector<HTMLButtonElement>('.mobile-sort-direction')!;
    }

    function mobileTextFilter(host: HTMLElement, label: string): HTMLInputElement {
        return host.querySelector<HTMLInputElement>(
            `input.mobile-text-filter-input[aria-label="Filter ${label}"]`,
        )!;
    }

    function mobileEnumOption(host: HTMLElement, label: string): HTMLInputElement {
        const option = Array.from(host.querySelectorAll<HTMLElement>('.mobile-enum-filter-option'))
            .find((element) => element.textContent?.trim() === label)!;
        return option.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    }

    it('shows the phone toolbar with entries only, hides it when empty, and uses Sort when nothing is filterable', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side' }),
        ]);
        isWide.set(false);
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        expect(mobileToolbarButton(host).textContent?.trim()).toBe('Filter & sort');
        expect(host.querySelector('.mobile-sheet')).toBeNull();

        isWide.set(true);
        fixture.detectChanges();
        expect(host.querySelector('.mobile-filter-button')).toBeNull();
        expect(host.querySelector('.mobile-sheet')).toBeNull();

        const numericDetails: CollectionDetails = {
            collection: collectionDetails().collection,
            columns: [
                {
                    ...nameColumn,
                    label: 'Year',
                    dataType: 'number',
                },
            ],
        };
        library.getCollection.mockResolvedValue(numericDetails);
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 1973 }),
        ]);
        isWide.set(false);
        await router.navigateByUrl('/');
        await settle(fixture);
        await router.navigateByUrl('/collections/collection-1');
        await settle(fixture);

        expect(mobileToolbarButton(host).textContent?.trim()).toBe('Sort');
        const sheet = await openMobileSheet(fixture, host);
        expect(sheet.querySelectorAll('.mobile-sheet-section-title'))
            .toHaveLength(1);
        expect(sheet.querySelector('.mobile-sheet-section-title')?.textContent?.trim())
            .toBe('Sort');
        expect(sheet.querySelector('.mobile-text-filter-input')).toBeNull();
        expect(sheet.querySelector('.mobile-enum-filter')).toBeNull();

        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([]);
        await router.navigateByUrl('/');
        await settle(fixture);
        await router.navigateByUrl('/collections/collection-1');
        await settle(fixture);

        expect(host.querySelector('.mobile-filter-button')).toBeNull();
        expect(host.querySelector('.mobile-sheet')).toBeNull();
    });

    it('opens the phone filter and sort sheet with sort controls, filters, and focus inside', async () => {
        isWide.set(false);
        library.getCollection.mockResolvedValue(detailsWithCondition());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        const sheet = await openMobileSheet(fixture, host);

        expect(sheet.getAttribute('role')).toBe('dialog');
        expect(sheet.getAttribute('aria-modal')).toBe('true');
        expect(host.querySelector('#mobile-filter-sheet-title')?.textContent)
            .toBe('Filter & sort');
        expect(document.activeElement).toBe(sheet.querySelector('.mobile-sheet-close'));

        const select = mobileSortSelect(host);
        expect(Array.from(select.options).map((option) => option.value))
            .toEqual(['column-1', 'column-2', 'column-3']);
        expect(Array.from(select.options).map((option) => option.textContent?.trim()))
            .toEqual(['Name', 'Artist', 'Condition']);
        expect(select.value).toBe('column-1');
        expect(mobileDirectionButton(host).textContent?.trim()).toBe('Ascending ↑');
        expect(mobileTextFilter(host, 'Name')).not.toBeNull();
        expect(mobileTextFilter(host, 'Artist')).not.toBeNull();
        expect(Array.from(sheet.querySelectorAll('.mobile-enum-filter-option'))
            .map((option) => option.textContent?.trim())).toEqual(['M', 'VG']);
        expect(sheet.querySelector('.mobile-clear-filters')).toBeNull();
        expect(sheet.querySelector('.mobile-sheet-done')?.textContent?.trim()).toBe('Done');
    });

    it('sorts cards from the phone sheet, flips direction, and keeps the sheet open', async () => {
        isWide.set(false);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Beta', 'column-2': 'Zed' }),
            entryRow('entry-2', { 'column-1': 'Alpha', 'column-2': 'Amy' }),
            entryRow('entry-3', { 'column-1': 'Gamma', 'column-2': 'Bob' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');
        expect(cardHeadlines(host)).toEqual(['Alpha', 'Beta', 'Gamma']);

        await openMobileSheet(fixture, host);
        typeInto(fixture, mobileSortSelect(host), 'column-2');

        expect(cardHeadlines(host)).toEqual(['Alpha', 'Gamma', 'Beta']);
        expect(mobileDirectionButton(host).textContent?.trim()).toBe('Ascending ↑');
        expect(mobileSortSelect(host).value).toBe('column-2');
        expect(host.querySelector('.mobile-sheet')).not.toBeNull();

        mobileDirectionButton(host).click();
        fixture.detectChanges();

        expect(cardHeadlines(host)).toEqual(['Beta', 'Gamma', 'Alpha']);
        expect(mobileDirectionButton(host).textContent?.trim()).toBe('Descending ↓');
        expect(mobileSortSelect(host).value).toBe('column-2');
        expect(host.querySelector('.mobile-sheet')).not.toBeNull();

        typeInto(fixture, mobileSortSelect(host), 'column-1');

        expect(cardHeadlines(host)).toEqual(['Alpha', 'Beta', 'Gamma']);
        expect(mobileDirectionButton(host).textContent?.trim()).toBe('Ascending ↑');
    });

    it('applies phone text and enum filters live with AND, chips and count, and clears filters keeping sort', async () => {
        isWide.set(false);
        library.getCollection.mockResolvedValue(detailsWithCondition());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-3': 'm' }),
            entryRow('entry-2', { 'column-1': 'dark moon', 'column-3': 'vg' }),
            entryRow('entry-3', { 'column-1': 'Wish', 'column-3': 'm' }),
            entryRow('entry-4', { 'column-1': 'Darker', 'column-3': 'm' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        await openMobileSheet(fixture, host);
        mobileDirectionButton(host).click();
        fixture.detectChanges();
        expect(cardHeadlines(host)).toEqual(['Wish', 'Darker', 'Dark Side', 'dark moon']);

        typeInto(fixture, mobileTextFilter(host, 'Name'), 'dark');
        expect(cardHeadlines(host)).toEqual(['Darker', 'Dark Side', 'dark moon']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(host.querySelector('.filter-chip-label')?.textContent)
            .toContain('Name: starts with "dark"');
        expect(mobileToolbarButton(host).textContent?.trim()).toBe('Filter & sort (1)');

        setCheckbox(fixture, mobileEnumOption(host, 'M'), true);
        expect(cardHeadlines(host)).toEqual(['Darker', 'Dark Side']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(2);
        expect(Array.from(host.querySelectorAll('.filter-chip-label'))
            .map((label) => label.textContent?.trim()))
            .toEqual(['Name: starts with "dark"', 'Condition: M']);
        expect(mobileToolbarButton(host).textContent?.trim()).toBe('Filter & sort (2)');
        expect(mobileTextFilter(host, 'Name').value).toBe('dark');

        host.querySelector<HTMLButtonElement>('.mobile-clear-filters')!.click();
        fixture.detectChanges();

        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(cardHeadlines(host)).toEqual(['Wish', 'Darker', 'Dark Side', 'dark moon']);
        expect(mobileTextFilter(host, 'Name').value).toBe('');
        expect(mobileEnumOption(host, 'M').checked).toBe(false);
        expect(mobileDirectionButton(host).textContent?.trim()).toBe('Descending ↓');
        expect(mobileToolbarButton(host).textContent?.trim()).toBe('Filter & sort');
        expect(host.querySelector('.mobile-sheet')).not.toBeNull();
    });

    it('closes the phone sheet with Done, close, Escape, and backdrop and restores trigger focus', async () => {
        isWide.set(false);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        await openMobileSheet(fixture, host);
        host.querySelector<HTMLButtonElement>('.mobile-sheet-done')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(document.activeElement).toBe(mobileToolbarButton(host));

        await openMobileSheet(fixture, host);
        host.querySelector<HTMLButtonElement>('.mobile-sheet-close')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(document.activeElement).toBe(mobileToolbarButton(host));

        await openMobileSheet(fixture, host);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(document.activeElement).toBe(mobileToolbarButton(host));

        await openMobileSheet(fixture, host);
        host.querySelector<HTMLElement>('.mobile-sheet')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.mobile-sheet')).not.toBeNull();

        host.querySelector<HTMLElement>('.mobile-sheet-backdrop')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(document.activeElement).toBe(mobileToolbarButton(host));
    });

    it('closes the phone sheet on resize to wide and keeps the same view state in the table', async () => {
        isWide.set(false);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-2': 'Zed' }),
            entryRow('entry-2', { 'column-1': 'Wish You Were Here', 'column-2': 'Amy' }),
            entryRow('entry-3', { 'column-1': 'Darker', 'column-2': 'Bob' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        await openMobileSheet(fixture, host);
        typeInto(fixture, mobileSortSelect(host), 'column-2');
        typeInto(fixture, mobileTextFilter(host, 'Name'), 'dark');
        expect(cardHeadlines(host)).toEqual(['Darker', 'Dark Side']);

        isWide.set(true);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(host.querySelector('.mobile-filter-button')).toBeNull();
        expect(visibleRowNames(host)).toEqual(['Darker', 'Dark Side']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(headerAt(host, 1).getAttribute('aria-sort')).toBe('ascending');
    });

    it('closes the phone sheet when entries empty on refresh and when the collection changes', async () => {
        isWide.set(false);
        library.getCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-2'
                ? collectionDetails('collection-2', 'Books', null)
                : collectionDetails(),
        );
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side' }),
        ]);
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        await openMobileSheet(fixture, host);
        expect(host.querySelector('.mobile-sheet')).not.toBeNull();

        library.listEntries.mockResolvedValueOnce([]);
        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(host.querySelector('.mobile-filter-button')).toBeNull();

        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Dark Side' }),
        ]);
        await router.navigateByUrl('/collections/collection-2');
        await settle(fixture);
        await openMobileSheet(fixture, host);
        expect(host.querySelector('.mobile-sheet')).not.toBeNull();

        await router.navigateByUrl('/collections/collection-1');
        await settle(fixture);

        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
    });

    function bundledDetails(collectionId: string, name: string, position: number): CollectionDetails {
        const details = collectionDetails(collectionId, name);
        return {
            ...details,
            collection: { ...details.collection, bundleId: 'bundle-1', bundlePosition: position },
        };
    }

    function bundleDetails(): BundleDetails {
        const bundle: Bundle = {
            id: 'bundle-1',
            name: 'Records',
            description: 'My vinyls',
            visibility: 'private',
            createdAt: '2026-12-27T10:00:00.000Z',
        };
        return {
            bundle,
            collections: [
                bundledDetails('collection-1', 'Vinyls', 1).collection,
                bundledDetails('collection-2', 'Wishlist', 2).collection,
            ],
        };
    }

    it('redirects a bundled collection opened directly to the short bundle route with tabs visible', async () => {
        const first = bundledDetails('collection-1', 'Vinyls', 1);
        const second = bundledDetails('collection-2', 'Wishlist', 2);
        library.getBundle.mockResolvedValue(bundleDetails());
        library.getCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-1' ? first : second,
        );
        const router = TestBed.inject(Router);
        const navigateSpy = vi.spyOn(router, 'navigate');

        const { host } = await renderAt('/collections/collection-1');

        expect(navigateSpy).toHaveBeenCalledWith(['/bundles', 'bundle-1'], { replaceUrl: true });
        expect(router.url).toBe('/bundles/bundle-1');
        expect(Array.from(host.querySelectorAll('.bundle-tab'))
            .map((tab) => tab.textContent?.trim()))
            .toEqual(['Vinyls', 'Wishlist']);
        expect(host.querySelector('.bundle-tab.active')?.textContent?.trim()).toBe('Vinyls');
        expect(host.querySelector('app-collection-view .collection-name')?.textContent)
            .toContain('Vinyls');
    });

    it('redirects a non-first bundled collection to the long bundle route with that tab active', async () => {
        const first = bundledDetails('collection-1', 'Vinyls', 1);
        const second = bundledDetails('collection-2', 'Wishlist', 2);
        library.getBundle.mockResolvedValue(bundleDetails());
        library.getCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-1' ? first : second,
        );
        const router = TestBed.inject(Router);
        const navigateSpy = vi.spyOn(router, 'navigate');

        const { host } = await renderAt('/collections/collection-2');

        expect(navigateSpy).toHaveBeenCalledWith(
            ['/bundles', 'bundle-1', 'collections', 'collection-2'],
            { replaceUrl: true },
        );
        expect(router.url).toBe('/bundles/bundle-1/collections/collection-2');
        expect(host.querySelector('.bundle-tab.active')?.textContent?.trim()).toBe('Wishlist');
        expect(host.querySelector('app-collection-view .collection-name')?.textContent)
            .toContain('Wishlist');
    });

    it('renders a bundled collection standalone when its bundle is missing', async () => {
        const details = bundledDetails('collection-1', 'Vinyls', 1);
        library.getBundle.mockResolvedValue(null);
        library.getCollection.mockResolvedValue(details);

        const { host, router } = await renderAt('/collections/collection-1');

        expect(router.url).toBe('/collections/collection-1');
        expect(host.querySelector('.bundle-tabs')).toBeNull();
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
        expect(host.querySelector('.back-link')).not.toBeNull();
    });

    it('opens the export modal from Export and exports the sorted full list without the filter', async () => {
        isWide.set(true);
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        });
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([
            entryRow('entry-1', { 'column-1': 'Beta', 'column-2': 'Zed' }),
            entryRow('entry-2', { 'column-1': 'Alpha', 'column-2': 'Amy' }),
            entryRow('entry-3', { 'column-1': 'Gamma', 'column-2': 'Bob' }),
        ]);
        const { fixture, host, router } = await renderAt('/collections/collection-1');

        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();
        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'Al');
        fixture.detectChanges();
        expect(visibleRowNames(host)).toEqual(['Alpha']);

        host.querySelector<HTMLButtonElement>('.collection-export-button')!.click();
        await settle(fixture);

        expect(router.url).toBe('/collections/collection-1');
        expect(host.querySelector('app-export-modal .export-dialog')).not.toBeNull();
        const columns = Array.from(
            host.querySelectorAll('app-export-modal .export-column-label'),
        ).map((label) => label.textContent?.trim());
        expect(columns).toEqual(['Name', 'Artist']);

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
        expect(exported.title).toBe('Vinyls');
        expect(exported.sections[0].columns.map((column) => column.label))
            .toEqual(['Name', 'Artist']);
        expect(exported.sections[0].rows.map((row) => row.cells[0]))
            .toEqual(['Beta', 'Gamma', 'Alpha']);
        expect(host.querySelector('app-export-modal')).toBeNull();
    });

    it('opens the export modal with the remaining columns after deleting the sorted column', async () => {
        isWide.set(true);
        const initialDetails = collectionDetails();
        const updatedDetails: CollectionDetails = {
            collection: initialDetails.collection,
            columns: [initialDetails.columns[0]],
        };
        library.getCollection
            .mockResolvedValueOnce(initialDetails)
            .mockResolvedValue(updatedDetails);
        library.listEntries.mockResolvedValue([]);
        library.deleteColumn.mockResolvedValue({ status: 'deleted' });
        const { fixture, host } = await renderAt('/collections/collection-1');

        headerSortButton(host, 'Artist').click();
        fixture.detectChanges();

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        const rows = Array.from(
            host.querySelectorAll('app-collection-definition-modal .column-row'),
        );
        const artistRow = rows.find((row) =>
            row.querySelector('.column-open-button')?.textContent?.trim() === 'Artist',
        )!;
        artistRow.querySelector<HTMLButtonElement>('.column-delete-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>(
            'app-collection-definition-modal .confirm-delete-column-button',
        )!.click();
        fixture.detectChanges();
        await settle(fixture);

        expect(library.deleteColumn).toHaveBeenCalledWith('column-2');
        expect(library.getCollection).toHaveBeenCalledTimes(2);

        isWide.set(true);
        host.querySelector<HTMLButtonElement>('.collection-export-button')!.click();
        await settle(fixture);
        const columns = Array.from(
            host.querySelectorAll('app-export-modal .export-column-label'),
        ).map((label) => label.textContent?.trim());
        expect(columns).toEqual(['Name']);
    });

    it('updates entries and details in place when a refresh settles without a loading flash', async () => {
        isWide.set(true);
        library.getCollection
            .mockResolvedValueOnce(collectionDetails())
            .mockResolvedValueOnce(collectionDetails('collection-1', 'Vinyls updated'));
        library.listEntries
            .mockResolvedValueOnce([entryRow('entry-1', { 'column-1': 'Alpha' })])
            .mockResolvedValueOnce([
                entryRow('entry-1', { 'column-1': 'Alpha' }),
                entryRow('entry-2', { 'column-1': 'Beta' }),
            ]);
        const { fixture, host, router } = await renderAt('/collections/collection-1');
        expect(library.getCollectionSyncState).toHaveBeenCalledWith('collection-1');
        expect(visibleRowNames(host)).toEqual(['Alpha']);

        refreshVersion.set(1);
        fixture.detectChanges();
        expect(host.querySelector('.collection-error')).toBeNull();
        expect(host.querySelector('.collection-name')?.textContent?.trim()).toBe('Vinyls');
        expect(visibleRowNames(host)).toEqual(['Alpha']);

        await settle(fixture);
        expect(host.querySelector('.collection-name')?.textContent?.trim()).toBe('Vinyls updated');
        expect(visibleRowNames(host)).toEqual(['Alpha', 'Beta']);
        expect(router.url).toBe('/collections/collection-1');
    });

    it('keeps active sort and filters across a refresh', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries
            .mockResolvedValueOnce([
                entryRow('entry-1', { 'column-1': 'Beta' }),
                entryRow('entry-2', { 'column-1': 'Alpha' }),
            ])
            .mockResolvedValueOnce([
                entryRow('entry-1', { 'column-1': 'Beta' }),
                entryRow('entry-2', { 'column-1': 'Alpha' }),
                entryRow('entry-3', { 'column-1': 'Bravo' }),
            ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        headerSortButton(host, 'Name').click();
        fixture.detectChanges();
        typeInto(fixture, filterInput(host, 'Name'), 'b');
        expect(visibleRowNames(host)).toEqual(['Beta']);

        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(visibleRowNames(host)).toEqual(['Bravo', 'Beta']);
        expect(filterInput(host, 'Name').value).toBe('b');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('descending');
    });

    it('keeps an open row form and its draft across a refresh', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries
            .mockResolvedValueOnce([entryRow('entry-1', { 'column-1': 'Alpha' })])
            .mockResolvedValueOnce([
                entryRow('entry-1', { 'column-1': 'Alpha' }),
                entryRow('entry-2', { 'column-1': 'Remote' }),
            ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#row-form-field-column-1')!, 'Draft value');

        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-row-form')).not.toBeNull();
        expect(host.querySelector<HTMLInputElement>('#row-form-field-column-1')!.value).toBe('Draft value');
        expect(visibleRowNames(host)).toEqual(['Alpha', 'Remote']);
    });

    it('keeps an edit form draft while its entry still exists and closes it when the entry is deleted remotely', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries
            .mockResolvedValueOnce([
                entryRow('entry-1', { 'column-1': 'Alpha' }),
                entryRow('entry-2', { 'column-1': 'Beta' }),
            ])
            .mockResolvedValueOnce([
                entryRow('entry-1', { 'column-1': 'Alpha remotely' }),
                entryRow('entry-2', { 'column-1': 'Beta' }),
            ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLElement>('.entry-row')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#row-form-field-column-2')!, 'Draft artist');

        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-row-form')).not.toBeNull();
        expect(host.querySelector<HTMLInputElement>('#row-form-field-column-2')!.value).toBe('Draft artist');

        library.listEntries.mockResolvedValueOnce([
            entryRow('entry-2', { 'column-1': 'Beta' }),
        ]);
        refreshVersion.set(2);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-row-form')).toBeNull();
        expect(visibleRowNames(host)).toEqual(['Beta']);
    });

    it('shows the not-found page and closes open forms when the collection disappears on refresh', async () => {
        library.getCollection
            .mockResolvedValueOnce(collectionDetails())
            .mockResolvedValueOnce(null);
        library.listEntries.mockResolvedValue([entryRow('entry-1', { 'column-1': 'Alpha' })]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();

        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
        expect(host.querySelector('app-not-found-page')).not.toBeNull();
        expect(host.querySelector('.collection-name')).toBeNull();
    });

    it('keeps visible content without an error banner when a silent re-read fails', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValueOnce(collectionDetails());
        library.listEntries.mockResolvedValueOnce([
            entryRow('entry-1', { 'column-1': 'Alpha' }),
        ]);
        const { fixture, host } = await renderAt('/collections/collection-1');

        library.getCollection.mockRejectedValue(new Error('read failed'));
        library.listEntries.mockRejectedValue(new Error('read failed'));
        library.getCollectionSyncState.mockRejectedValue(new Error('status failed'));
        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
        expect(visibleRowNames(host)).toEqual(['Alpha']);
        expect(host.querySelector('.collection-error')).toBeNull();
    });

    it('shows the unsynced marker only on failure or pending while offline', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.getCollectionSyncState.mockResolvedValue('synced');
        const { fixture, host } = await renderAt('/collections/collection-1');
        expect(host.querySelector('.unsynced-marker')).toBeNull();

        library.getCollectionSyncState.mockResolvedValue('pending');
        syncVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);
        expect(host.querySelector('.unsynced-marker')).toBeNull();

        offline.set(true);
        fixture.detectChanges();
        const marker = host.querySelector('.unsynced-marker');
        expect(marker?.getAttribute('role')).toBe('status');
        expect(marker?.textContent).toContain('Offline. Changes are saved on this device.');
        expect(host.querySelector('.unsynced-retry')?.textContent).toContain('Retry');

        offline.set(false);
        library.getCollectionSyncState.mockResolvedValue('failed');
        syncVersion.set(2);
        fixture.detectChanges();
        await settle(fixture);
        expect(host.querySelector('.unsynced-marker')?.textContent)
            .toContain('Not synced yet. Changes are saved on this device.');
    });

    it('retries syncing from the marker and clears it when the status turns synced', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        library.getCollectionSyncState
            .mockResolvedValueOnce('failed')
            .mockResolvedValue('synced');
        const { fixture, host } = await renderAt('/collections/collection-1');

        expect(host.querySelector('.unsynced-marker')).not.toBeNull();
        host.querySelector<HTMLButtonElement>('.unsynced-retry')!.click();
        fixture.detectChanges();
        await vi.waitFor(() => {
            expect(refreshData).toHaveBeenCalledOnce();
        });
        await settle(fixture);

        expect(host.querySelector('.unsynced-marker')).toBeNull();
    });

    it('never shows the unsynced marker for a guest even when offline', async () => {
        offline.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        const { host } = await renderAt('/collections/collection-1');

        expect(library.getCollectionSyncState).toHaveBeenCalledWith('collection-1');
        expect(host.querySelector('.unsynced-marker')).toBeNull();
    });

    it('recovers a collection that appears on a later refresh instead of staying not-found', async () => {
        library.getCollection
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(collectionDetails());
        library.listEntries.mockResolvedValue([]);
        const { fixture, host } = await renderAt('/collections/collection-1');
        expect(host.querySelector('app-not-found-page')).not.toBeNull();

        refreshVersion.set(1);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-not-found-page')).toBeNull();
        expect(host.querySelector('.collection-name')?.textContent).toContain('Vinyls');
    });

    function browserBack(pageState: unknown): void {
        window.history.replaceState(pageState, '');
        window.dispatchEvent(new PopStateEvent('popstate'));
    }

    it('closes an open row form on browser Back while leaving the route and entries unchanged', async () => {
        isWide.set(true);
        library.getCollection.mockResolvedValue(collectionDetails());
        library.listEntries.mockResolvedValue([entryRow('entry-1', { 'column-1': 'Dark Side' })]);
        const { fixture, host, router } = await renderAt('/collections/collection-1');
        const pageState = window.history.state;

        host.querySelector<HTMLButtonElement>('.add-entry-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).not.toBeNull();
        expect(window.history.state).not.toEqual(pageState);

        browserBack(pageState);
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-row-form')).toBeNull();
        expect(router.url).toBe('/collections/collection-1');
        expect(host.querySelector('.entry-row')?.textContent).toContain('Dark Side');
    });

    it('steps Back from a column form to the column list and then closes the definition modal', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host, router } = await renderAt('/collections/collection-1');
        const pageState = window.history.state;

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.column-open-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-column-form')).not.toBeNull();

        browserBack(pageState);
        fixture.detectChanges();

        expect(host.querySelector('app-column-form')).toBeNull();
        expect(host.querySelector('.columns-section')).not.toBeNull();
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();
        expect(window.history.state).not.toEqual(pageState);

        browserBack(pageState);
        fixture.detectChanges();

        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
        expect(router.url).toBe('/collections/collection-1');
        expect(window.history.state).toEqual(pageState);
    });

    it('cancels the delete confirmation on browser Back without closing the dialog', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host } = await renderAt('/collections/collection-1');
        const pageState = window.history.state;

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.delete-collection-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.collection-delete-confirm')).not.toBeNull();

        browserBack(pageState);
        fixture.detectChanges();

        expect(host.querySelector('.collection-delete-confirm')).toBeNull();
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();
        expect(library.deleteCollection).not.toHaveBeenCalled();
        expect(window.history.state).not.toEqual(pageState);

        // A second Back closes the re-armed dialog.
        browserBack(pageState);
        fixture.detectChanges();
        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
    });

    it('removes the dialog sentinel from history when the modal closes in-app', async () => {
        library.getCollection.mockResolvedValue(collectionDetails());
        const { fixture, host } = await renderAt('/collections/collection-1');
        const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);

        host.querySelector<HTMLButtonElement>('.edit-table-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-collection-definition-modal')).not.toBeNull();

        host.querySelector<HTMLButtonElement>('.close-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
        expect(backSpy).toHaveBeenCalledOnce();
    });
});
