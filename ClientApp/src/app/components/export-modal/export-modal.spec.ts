import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    BundleDetails,
    Collection,
    CollectionDetails,
    Column,
    EntryRow,
} from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { PDF_EXPORTER } from '../../services/pdf-exporter';
import { ExportDocument, ExportTarget } from '../../utils/export.utils';
import { TableSort } from '../../utils/table-view.utils';
import { ExportModalComponent } from './export-modal';

function makeCollection(id: string, name: string, overrides: Partial<Collection> = {}): Collection {
    return {
        id,
        name,
        description: `Description for ${name}`,
        visibility: 'private',
        bundleId: null,
        bundlePosition: null,
        createdAt: '2026-12-27T10:00:00.000Z',
        ...overrides,
    };
}

function textColumn(
    collectionId: string,
    id: string,
    label: string,
    position: number,
): Column {
    return {
        id,
        collectionId,
        label,
        dataType: 'text',
        position,
        enumValues: null,
        createdAt: '2026-12-27T10:00:00.000Z',
    };
}

function conditionColumn(collectionId: string): Column {
    return {
        id: `column-condition-${collectionId}`,
        collectionId,
        label: 'Condition',
        dataType: 'enum',
        position: 3,
        enumValues: [
            { id: 'value-m', label: 'M' },
            { id: 'value-nm', label: 'NM' },
        ],
        createdAt: '2026-12-27T10:00:00.000Z',
    };
}

function detailsFor(collection: Collection): CollectionDetails {
    return {
        collection,
        // Deliberately out of position order to confirm the modal orders columns.
        columns: [
            conditionColumn(collection.id),
            textColumn(collection.id, `column-artist-${collection.id}`, 'Artist', 2),
            textColumn(collection.id, `column-name-${collection.id}`, 'Name', 1),
        ],
    };
}

function entry(
    collectionId: string,
    id: string,
    values: Record<string, string>,
    createdAt = '2026-12-27T10:05:00.000Z',
): EntryRow {
    return {
        entry: { id, collectionId, createdAt },
        values,
    };
}

function manyRows(count: number): EntryRow[] {
    return Array.from({ length: count }, (_, index) => entry(
        'collection-1',
        `entry-${String(index + 1).padStart(3, '0')}`,
        { 'column-name-collection-1': `Item ${String(index + 1).padStart(3, '0')}` },
        `2026-12-27T10:${String(index % 60).padStart(2, '0')}:${String(Math.floor(index / 60)).padStart(2, '0')}.000Z`,
    ));
}

describe('ExportModalComponent', () => {
    let library: {
        getCollection: ReturnType<typeof vi.fn<(id: string) => Promise<CollectionDetails | null>>>;
        getBundle: ReturnType<typeof vi.fn<(id: string) => Promise<BundleDetails | null>>>;
        listEntries: ReturnType<typeof vi.fn<(collectionId: string) => Promise<EntryRow[]>>>;
    };
    let exporter: {
        generate: ReturnType<typeof vi.fn<(document: ExportDocument) => Promise<Blob>>>;
    };
    let collections: Map<string, CollectionDetails>;
    let bundles: Map<string, BundleDetails>;
    let entries: Map<string, EntryRow[]>;
    let frameQueue: FrameRequestCallback[];
    let clickSpy: ReturnType<typeof vi.spyOn>;
    let createObjectURL: ReturnType<typeof vi.fn>;
    let revokeObjectURL: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        frameQueue = [];
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frameQueue.push(callback);
            return frameQueue.length;
        });
        createObjectURL = vi.fn(() => 'blob:export');
        revokeObjectURL = vi.fn();
        Object.defineProperty(URL, 'createObjectURL', {
            configurable: true,
            value: createObjectURL,
        });
        Object.defineProperty(URL, 'revokeObjectURL', {
            configurable: true,
            value: revokeObjectURL,
        });
        clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

        const vinyls = makeCollection('collection-1', 'Vinyls', {
            description: 'Records I own',
        });
        const wishlist = makeCollection('collection-2', 'Wishlist', {
            description: null,
        });
        const favourites = makeCollection('collection-3', 'Favourites');
        collections = new Map([
            [vinyls.id, detailsFor(vinyls)],
            [wishlist.id, detailsFor(wishlist)],
            [favourites.id, detailsFor(favourites)],
        ]);
        entries = new Map([
            [
                'collection-1',
                [
                    entry('collection-1', 'entry-1', {
                        'column-name-collection-1': 'beta',
                        'column-artist-collection-1': 'Zed',
                        'column-condition-collection-1': 'value-nm',
                    }, '2026-12-27T10:01:00.000Z'),
                    entry('collection-1', 'entry-2', {
                        'column-name-collection-1': 'Alpha',
                        'column-artist-collection-1': 'Amy',
                    }, '2026-12-27T10:02:00.000Z'),
                    entry('collection-1', 'entry-3', {}, '2026-12-27T10:03:00.000Z'),
                ],
            ],
            [
                'collection-2',
                [entry('collection-2', 'entry-1', {
                    'column-name-collection-2': 'Zebra',
                })],
            ],
            ['collection-3', []],
        ]);
        bundles = new Map([[
            'bundle-1',
            {
                bundle: {
                    id: 'bundle-1',
                    name: 'Records',
                    description: 'My vinyls',
                    visibility: 'private',
                    createdAt: '2026-12-27T10:00:00.000Z',
                },
                // Deliberately out of tab order to confirm the modal orders sections.
                collections: [favourites, wishlist, vinyls],
            },
        ]]);

        library = {
            getCollection: vi.fn(async (id: string) => collections.get(id) ?? null),
            getBundle: vi.fn(async (id: string) => bundles.get(id) ?? null),
            listEntries: vi.fn(async (collectionId: string) => entries.get(collectionId) ?? []),
        };
        exporter = {
            generate: vi.fn(async () => new Blob(['pdf'], { type: 'application/pdf' })),
        };

        await TestBed.configureTestingModule({
            imports: [ExportModalComponent],
            providers: [
                { provide: LibraryService, useValue: library },
                { provide: PDF_EXPORTER, useValue: exporter },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function settle(fixture: ComponentFixture<ExportModalComponent>): Promise<void> {
        for (let round = 0; round < 3; round++) {
            await fixture.whenStable();
            fixture.detectChanges();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        await fixture.whenStable();
        fixture.detectChanges();
    }

    async function flushFrame(fixture: ComponentFixture<ExportModalComponent>): Promise<void> {
        const callbacks = frameQueue.splice(0);
        for (const callback of callbacks) callback(0);
        await settle(fixture);
    }

    async function flushAllFrames(fixture: ComponentFixture<ExportModalComponent>): Promise<void> {
        while (frameQueue.length > 0) {
            await flushFrame(fixture);
        }
        await settle(fixture);
    }

    async function open(
        target: ExportTarget,
    ): Promise<{
        fixture: ComponentFixture<ExportModalComponent>;
        host: HTMLElement;
        closed: ReturnType<typeof vi.fn>;
    }> {
        const fixture = TestBed.createComponent(ExportModalComponent);
        const closed = vi.fn();
        fixture.componentRef.setInput('target', target);
        fixture.componentInstance.closed.subscribe(() => closed());
        fixture.detectChanges();
        await settle(fixture);
        return { fixture, host: fixture.nativeElement as HTMLElement, closed };
    }

    function collectionTarget(sort: TableSort | null = null): ExportTarget {
        return { kind: 'collection', collectionId: 'collection-1', sort };
    }

    function checkbox(
        host: HTMLElement,
        collectionId: string,
        columnId: string,
    ): HTMLInputElement {
        return host.querySelector<HTMLInputElement>(
            `#export-column-${collectionId}-${columnId}`,
        )!;
    }

    function setChecked(
        fixture: ComponentFixture<ExportModalComponent>,
        host: HTMLElement,
        collectionId: string,
        columnId: string,
        checked: boolean,
    ): void {
        const input = checkbox(host, collectionId, columnId);
        input.checked = checked;
        input.dispatchEvent(new Event('change'));
        fixture.detectChanges();
    }

    function section(host: HTMLElement, collectionId: string): HTMLElement {
        return host.querySelector<HTMLElement>(
            `.export-section[data-collection-id="${collectionId}"]`,
        )!;
    }

    function columnLabels(host: HTMLElement, collectionId: string): string[] {
        return Array.from(section(host, collectionId).querySelectorAll('.export-column-label'))
            .map((label) => label.textContent?.trim() ?? '');
    }

    function sectionTitles(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.export-section-title'))
            .map((title) => title.textContent?.trim() ?? '');
    }

    function confirmButton(host: HTMLElement): HTMLButtonElement {
        return host.querySelector<HTMLButtonElement>('.export-confirm-button')!;
    }

    function browserBack(pageState: unknown): void {
        window.history.replaceState(pageState, '');
        window.dispatchEvent(new PopStateEvent('popstate'));
    }

    it('loads a collection with all columns checked in column order and exports them', async () => {
        const { fixture, host, closed } = await open(collectionTarget());

        expect(host.querySelector('#export-title')?.textContent).toContain('Export Vinyls');
        expect(columnLabels(host, 'collection-1')).toEqual(['Name', 'Artist', 'Condition']);
        const inputs = Array.from(host.querySelectorAll<HTMLInputElement>('.export-columns input'));
        expect(inputs.map((input) => input.checked)).toEqual([true, true, true]);
        expect(confirmButton(host).disabled).toBe(false);

        confirmButton(host).click();
        await settle(fixture);
        await flushAllFrames(fixture);

        expect(exporter.generate).toHaveBeenCalledTimes(1);
        const exported = exporter.generate.mock.calls[0][0];
        expect(exported.kind).toBe('collection');
        expect(exported.title).toBe('Vinyls');
        expect(exported.description).toBe('Records I own');
        expect(exported.sections[0].columns.map((column) => column.label))
            .toEqual(['Name', 'Artist', 'Condition']);
        // Default sort is Name ascending, so Alpha leads and the empty entry trails.
        expect(exported.sections[0].rows.map((row) => row.cells)).toEqual([
            ['Alpha', 'Amy', ''],
            ['beta', 'Zed', 'NM'],
            ['', '', ''],
        ]);
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it('omits an unchecked column and downloads the file named after the collection and date', async () => {
        const { fixture, host, closed } = await open(collectionTarget());
        let downloaded: HTMLAnchorElement | null = null;
        clickSpy.mockImplementation(function (this: HTMLAnchorElement) {
            downloaded = this;
        });

        setChecked(fixture, host, 'collection-1', 'column-artist-collection-1', false);
        confirmButton(host).click();
        await settle(fixture);
        await flushAllFrames(fixture);

        const exported = exporter.generate.mock.calls[0][0];
        expect(exported.sections[0].columns.map((column) => column.label))
            .toEqual(['Name', 'Condition']);
        expect(exported.sections[0].rows.map((row) => row.cells)).toEqual([
            ['Alpha', ''],
            ['beta', 'NM'],
            ['', ''],
        ]);
        expect(closed).toHaveBeenCalledTimes(1);
        expect(downloaded).not.toBeNull();
        expect(downloaded!.download).toMatch(/^Vinyls_\d{4}-\d{2}-\d{2}\.pdf$/);
        expect(createObjectURL).toHaveBeenCalledTimes(1);
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:export');
    });

    it('disables Export and shows a hint when no column is selected', async () => {
        const { fixture, host } = await open(collectionTarget());

        setChecked(fixture, host, 'collection-1', 'column-name-collection-1', false);
        setChecked(fixture, host, 'collection-1', 'column-artist-collection-1', false);
        setChecked(fixture, host, 'collection-1', 'column-condition-collection-1', false);

        expect(confirmButton(host).disabled).toBe(true);
        expect(host.querySelector('.export-empty-selection')?.textContent)
            .toContain('Select at least one column to export.');
    });

    it('uses the All and None controls of a section', async () => {
        const { fixture, host } = await open(collectionTarget());

        section(host, 'collection-1')
            .querySelector<HTMLButtonElement>('.export-section-none')!.click();
        fixture.detectChanges();
        expect(confirmButton(host).disabled).toBe(true);

        section(host, 'collection-1')
            .querySelector<HTMLButtonElement>('.export-section-all')!.click();
        fixture.detectChanges();
        expect(confirmButton(host).disabled).toBe(false);
        expect(
            Array.from(host.querySelectorAll<HTMLInputElement>('.export-columns input'))
                .map((input) => input.checked),
        ).toEqual([true, true, true]);
    });

    it('applies the requested collection sort to every entry regardless of filters', async () => {
        const { fixture, host } = await open(collectionTarget({ columnId: 'column-artist-collection-1', direction: 'desc' }));

        confirmButton(host).click();
        await settle(fixture);
        await flushAllFrames(fixture);

        const exported = exporter.generate.mock.calls[0][0];
        expect(exported.sections[0].rows.map((row) => row.cells[0]))
            .toEqual(['beta', 'Alpha', '']);
    });

    it('lists bundle sections in tab order with bundle and section toggles and skips excluded sections', async () => {
        const { fixture, host } = await open({ kind: 'bundle', bundleId: 'bundle-1' });

        expect(host.querySelector('#export-title')?.textContent).toContain('Export Records');
        expect(sectionTitles(host)).toEqual(['Vinyls', 'Wishlist', 'Favourites']);
        expect(host.querySelector('.export-all-columns')).not.toBeNull();
        expect(host.querySelector('.export-none-columns')).not.toBeNull();

        // Exclude the Wishlist section entirely and one column from Vinyls.
        section(host, 'collection-2')
            .querySelector<HTMLButtonElement>('.export-section-none')!.click();
        fixture.detectChanges();
        expect(section(host, 'collection-2').querySelector('.export-section-skipped')?.textContent)
            .toContain('Not included');
        setChecked(fixture, host, 'collection-1', 'column-condition-collection-1', false);

        confirmButton(host).click();
        await settle(fixture);
        await flushAllFrames(fixture);

        const exported = exporter.generate.mock.calls[0][0];
        expect(exported.kind).toBe('bundle');
        expect(exported.title).toBe('Records');
        expect(exported.description).toBe('My vinyls');
        expect(exported.sections.map((item) => item.title)).toEqual(['Vinyls', 'Favourites']);
        expect(exported.sections[0].columns.map((column) => column.label))
            .toEqual(['Name', 'Artist']);
        expect(exported.sections[1].rows).toEqual([]);
    });

    it('toggles every section with the global All and None controls', async () => {
        const { fixture, host } = await open({ kind: 'bundle', bundleId: 'bundle-1' });

        host.querySelector<HTMLButtonElement>('.export-none-columns')!.click();
        fixture.detectChanges();
        expect(confirmButton(host).disabled).toBe(true);
        expect(Array.from(host.querySelectorAll('.export-section-skipped'))).toHaveLength(3);

        host.querySelector<HTMLButtonElement>('.export-all-columns')!.click();
        fixture.detectChanges();
        expect(confirmButton(host).disabled).toBe(false);
        expect(Array.from(host.querySelectorAll<HTMLInputElement>('.export-columns input'))
            .every((input) => input.checked)).toBe(true);
    });

    it('shows a calm message when the bundle has no collections', async () => {
        bundles.set('bundle-1', {
            bundle: { ...bundles.get('bundle-1')!.bundle },
            collections: [],
        });
        const { host } = await open({ kind: 'bundle', bundleId: 'bundle-1' });

        expect(host.querySelector('.export-message')?.textContent)
            .toContain('This bundle has no collections to export.');
        expect(host.querySelector('.export-confirm-button')).toBeNull();
    });

    it('reports a missing collection and a missing bundle without offering export', async () => {
        const missingCollection = await open({
            kind: 'collection',
            collectionId: 'missing',
            sort: null,
        });
        expect(missingCollection.host.querySelector('.export-message')?.textContent)
            .toContain('This collection no longer exists.');
        expect(missingCollection.host.querySelector('.export-confirm-button')).toBeNull();

        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [ExportModalComponent],
            providers: [
                { provide: LibraryService, useValue: library },
                { provide: PDF_EXPORTER, useValue: exporter },
            ],
        }).compileComponents();
        const missingBundle = await open({ kind: 'bundle', bundleId: 'missing' });
        expect(missingBundle.host.querySelector('.export-message')?.textContent)
            .toContain('This bundle no longer exists.');
        expect(missingBundle.host.querySelector('.export-confirm-button')).toBeNull();
    });

    it('shows a quiet error when the local read fails', async () => {
        library.getCollection.mockRejectedValueOnce(new Error('read failed'));

        const { host } = await open(collectionTarget());

        expect(host.querySelector('.export-message[role="alert"]')?.textContent)
            .toContain('Could not prepare this export.');
        expect(host.querySelector('.export-confirm-button')).toBeNull();
    });

    it('formats rows in chunks with progress, disables dismissal, and waits a frame before generating', async () => {
        entries.set('collection-1', manyRows(401));
        const { fixture, host, closed } = await open(collectionTarget());

        confirmButton(host).click();
        await settle(fixture);
        expect(host.querySelector('.export-progress')?.textContent)
            .toContain('Preparing export… 200 of 401 rows');
        expect(confirmButton(host).disabled).toBe(true);
        expect(host.querySelector<HTMLButtonElement>('.export-cancel-button')!.disabled).toBe(true);
        expect(host.querySelector<HTMLButtonElement>('.close-button')!.disabled).toBe(true);

        // Dismissal is inert while generating.
        host.querySelector<HTMLButtonElement>('.export-cancel-button')!.click();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(closed).not.toHaveBeenCalled();

        await flushFrame(fixture);
        expect(host.querySelector('.export-progress')?.textContent)
            .toContain('Preparing export… 400 of 401 rows');
        expect(exporter.generate).not.toHaveBeenCalled();

        await flushFrame(fixture);
        expect(host.querySelector('.export-progress')?.textContent).toContain('Creating PDF…');
        expect(exporter.generate).not.toHaveBeenCalled();

        await flushFrame(fixture);
        expect(exporter.generate).toHaveBeenCalledTimes(1);
        expect(exporter.generate.mock.calls[0][0].sections[0].rows).toHaveLength(401);
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it('keeps the modal open with the selection and no download when PDF creation fails', async () => {
        exporter.generate.mockRejectedValueOnce(new Error('pdf failed'));
        const { fixture, host, closed } = await open(collectionTarget());

        setChecked(fixture, host, 'collection-1', 'column-artist-collection-1', false);
        confirmButton(host).click();
        await settle(fixture);
        await flushAllFrames(fixture);

        expect(host.querySelector('.export-error')?.textContent)
            .toContain('Could not create the PDF. Please try again.');
        expect(closed).not.toHaveBeenCalled();
        expect(createObjectURL).not.toHaveBeenCalled();
        expect(confirmButton(host).disabled).toBe(false);
        expect(checkbox(host, 'collection-1', 'column-artist-collection-1').checked).toBe(false);
        expect(checkbox(host, 'collection-1', 'column-name-collection-1').checked).toBe(true);
    });

    it('closes without downloading on Cancel, Escape, and backdrop click while selecting', async () => {
        const cancelled = await open(collectionTarget());
        cancelled.host.querySelector<HTMLButtonElement>('.export-cancel-button')!.click();
        expect(cancelled.closed).toHaveBeenCalledTimes(1);

        const escaped = await open(collectionTarget());
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(escaped.closed).toHaveBeenCalledTimes(1);

        const backdrop = await open(collectionTarget());
        backdrop.host.querySelector<HTMLElement>('.export-backdrop')!
            .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(backdrop.closed).toHaveBeenCalledTimes(1);

        const inside = await open(collectionTarget());
        inside.host.querySelector<HTMLElement>('.export-dialog')!
            .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(inside.closed).not.toHaveBeenCalled();
        expect(exporter.generate).not.toHaveBeenCalled();
    });

    it('suppresses the download when the modal is destroyed mid-generation', async () => {
        entries.set('collection-1', manyRows(401));
        const { fixture, host, closed } = await open(collectionTarget());

        confirmButton(host).click();
        await settle(fixture);
        await flushFrame(fixture);
        fixture.destroy();

        while (frameQueue.length > 0) {
            const callbacks = frameQueue.splice(0);
            for (const callback of callbacks) callback(0);
        }
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(exporter.generate).not.toHaveBeenCalled();
        expect(createObjectURL).not.toHaveBeenCalled();
        expect(closed).not.toHaveBeenCalled();
    });

    it('closes the modal on Back while selecting', async () => {
        const pageState = window.history.state;
        const { closed } = await open(collectionTarget());

        browserBack(pageState);

        expect(closed).toHaveBeenCalledOnce();
    });

    it('ignores Back while generating and re-arms the guard', async () => {
        entries.set('collection-1', manyRows(401));
        const pageState = window.history.state;
        const { fixture, host, closed } = await open(collectionTarget());

        confirmButton(host).click();
        await settle(fixture);
        const beforeBackState = window.history.state;

        browserBack(pageState);
        fixture.detectChanges();

        expect(closed).not.toHaveBeenCalled();
        expect(window.history.state).not.toEqual(pageState);
        expect(window.history.state).not.toEqual(beforeBackState);

        await flushAllFrames(fixture);
        const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
        fixture.destroy();
        expect(backSpy).toHaveBeenCalledOnce();
    });
});
