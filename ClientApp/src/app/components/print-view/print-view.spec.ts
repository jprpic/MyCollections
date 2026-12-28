import '@angular/compiler';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    Bundle,
    BundleDetails,
    Collection,
    CollectionDetails,
    Column,
    EntryRow,
} from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { PrintViewComponent } from './print-view';

@Component({
    selector: 'app-test-home-route',
    standalone: true,
    template: '<p class="test-home-route">Home</p>',
})
class TestHomeRouteComponent {}

@Component({
    selector: 'app-test-collection-route',
    standalone: true,
    template: '<p class="test-collection-route">Collection</p>',
})
class TestCollectionRouteComponent {}

@Component({
    selector: 'app-test-bundle-route',
    standalone: true,
    template: '<p class="test-bundle-route">Bundle</p>',
})
class TestBundleRouteComponent {}

@Component({
    selector: 'app-test-host',
    standalone: true,
    imports: [RouterOutlet],
    template: '<router-outlet></router-outlet>',
})
class TestHostComponent {}

function makeCollection(
    id: string,
    name: string,
    overrides: Partial<Collection> = {},
): Collection {
    return {
        id,
        name,
        description: null,
        visibility: 'private',
        bundleId: null,
        bundlePosition: null,
        createdAt: '2026-12-27T10:00:00.000Z',
        ...overrides,
    };
}

function makeColumn(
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

function detailsFor(collection: Collection): CollectionDetails {
    return {
        collection,
        // Deliberately out of position order to confirm the print view orders columns.
        columns: [
            makeColumn(collection.id, 'column-artist', 'Artist', 2),
            makeColumn(collection.id, 'column-name', 'Name', 1),
        ],
    };
}

function entry(
    id: string,
    collectionId: string,
    values: Record<string, string>,
    createdAt = '2026-12-27T10:05:00.000Z',
): EntryRow {
    return {
        entry: { id, collectionId, createdAt },
        values,
    };
}

function manyRows(count: number): EntryRow[] {
    return Array.from({ length: count }, (_, index) => {
        const number = index + 1;
        const minute = String(index % 60).padStart(2, '0');
        const second = String(Math.floor(index / 60)).padStart(2, '0');
        return entry(
            `entry-${String(number).padStart(3, '0')}`,
            'collection-1',
            { 'column-name': `Item ${String(number).padStart(3, '0')}` },
            `2026-12-27T10:${minute}:${second}.000Z`,
        );
    });
}

describe('PrintViewComponent', () => {
    let library: {
        getCollection: ReturnType<typeof vi.fn<(id: string) => Promise<CollectionDetails | null>>>;
        getBundle: ReturnType<typeof vi.fn<(id: string) => Promise<BundleDetails | null>>>;
        listEntries: ReturnType<typeof vi.fn<(collectionId: string) => Promise<EntryRow[]>>>;
    };
    let collections: Map<string, CollectionDetails>;
    let bundles: Map<string, BundleDetails>;
    let entries: Map<string, EntryRow[]>;
    let frameQueue: FrameRequestCallback[];
    let printSpy: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        frameQueue = [];
        printSpy = vi.fn();
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frameQueue.push(callback);
            return frameQueue.length;
        });
        vi.stubGlobal('print', printSpy);

        const vinyls = makeCollection('collection-1', 'Vinyls', {
            description: 'Records I own',
            visibility: 'private',
        });
        const wishlist = makeCollection('collection-2', 'Wishlist', {
            description: null,
            visibility: 'public',
        });
        const favourites = makeCollection('collection-3', 'Favourites', {
            description: 'Best of the best',
            visibility: 'private',
        });
        collections = new Map([
            [vinyls.id, detailsFor(vinyls)],
            [wishlist.id, detailsFor(wishlist)],
            [favourites.id, detailsFor(favourites)],
        ]);
        entries = new Map([
            [
                'collection-1',
                [
                    entry('entry-1', 'collection-1', {
                        'column-name': 'beta',
                        'column-artist': 'Zed',
                    }, '2026-12-27T10:01:00.000Z'),
                    entry('entry-2', 'collection-1', {
                        'column-name': 'Alpha',
                        'column-artist': 'Amy',
                    }, '2026-12-27T10:02:00.000Z'),
                    entry('entry-3', 'collection-1', {}, '2026-12-27T10:03:00.000Z'),
                ],
            ],
            [
                'collection-2',
                [
                    entry('entry-1', 'collection-2', {
                        'column-name': 'Zebra',
                        'column-artist': 'Zed',
                    }, '2026-12-27T10:01:00.000Z'),
                    entry('entry-2', 'collection-2', {
                        'column-name': 'Apple',
                        'column-artist': 'Amy',
                    }, '2026-12-27T10:02:00.000Z'),
                ],
            ],
            [
                'collection-3',
                [entry('entry-1', 'collection-3', { 'column-name': 'Only' })],
            ],
        ]);
        const bundle: Bundle = {
            id: 'bundle-1',
            name: 'Records',
            description: 'My vinyls',
            visibility: 'private',
            createdAt: '2026-12-27T10:00:00.000Z',
        };
        bundles = new Map([
            [
                bundle.id,
                {
                    bundle,
                    // Deliberately out of tab order to confirm the print view sorts by tab order.
                    collections: [favourites, vinyls, wishlist],
                },
            ],
        ]);

        library = {
            getCollection: vi.fn(async (id: string) => collections.get(id) ?? null),
            getBundle: vi.fn(async (id: string) => bundles.get(id) ?? null),
            listEntries: vi.fn(async (collectionId: string) => entries.get(collectionId) ?? []),
        };

        await TestBed.configureTestingModule({
            imports: [TestHostComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestHomeRouteComponent },
                    {
                        path: 'collections/:collectionId/print',
                        component: PrintViewComponent,
                        data: { printTarget: 'collection' },
                    },
                    { path: 'collections/:collectionId', component: TestCollectionRouteComponent },
                    {
                        path: 'bundles/:bundleId/print',
                        component: PrintViewComponent,
                        data: { printTarget: 'bundle' },
                    },
                    { path: 'bundles/:bundleId', component: TestBundleRouteComponent },
                    { path: '**', component: TestHomeRouteComponent },
                ]),
                { provide: LibraryService, useValue: library },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function settle(fixture: ComponentFixture<TestHostComponent>): Promise<void> {
        for (let round = 0; round < 3; round++) {
            await fixture.whenStable();
            fixture.detectChanges();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        await fixture.whenStable();
        fixture.detectChanges();
    }

    async function flushFrame(fixture: ComponentFixture<TestHostComponent>): Promise<void> {
        const callbacks = frameQueue.splice(0);
        for (const callback of callbacks) callback(0);
        await settle(fixture);
    }

    async function flushAllFrames(fixture: ComponentFixture<TestHostComponent>): Promise<void> {
        while (frameQueue.length > 0) {
            await flushFrame(fixture);
        }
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

    function headerLabels(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.print-table thead th'))
            .map((header) => header.textContent?.trim() ?? '');
    }

    function rowCells(host: HTMLElement): string[][] {
        return Array.from(host.querySelectorAll('.print-table tbody tr.print-row'))
            .map((row) => Array.from(row.querySelectorAll('td'))
                .map((cell) => cell.textContent?.trim() ?? ''));
    }

    function sectionTitles(host: HTMLElement): string[] {
        return Array.from(host.querySelectorAll('.print-section-title'))
            .map((title) => title.textContent?.trim() ?? '');
    }

    it('renders the collection heading, ordered headers, and default-sorted rows', async () => {
        const { fixture, host } = await renderAt('/collections/collection-1/print');

        expect(library.getCollection).toHaveBeenCalledWith('collection-1');
        expect(host.querySelector('.print-title')?.textContent).toContain('Vinyls');
        expect(host.querySelector('.print-description')?.textContent).toContain('Records I own');
        expect(host.querySelectorAll('.print-section')).toHaveLength(1);
        expect(host.querySelector('.print-section-title')).toBeNull();
        expect(headerLabels(host)).toEqual(['Name', 'Artist']);
        expect(rowCells(host)).toEqual([
            ['Alpha', 'Amy'],
            ['beta', 'Zed'],
            ['', ''],
        ]);
        expect(host.querySelector('.print-progress')?.textContent)
            .toContain('Preparing export… 3 of 3 rows');
        expect(printSpy).not.toHaveBeenCalled();

        await flushFrame(fixture);

        expect(printSpy).toHaveBeenCalledTimes(1);
        expect(host.querySelector('.print-progress')).toBeNull();
    });

    it('applies an explicit sort from the query params with blanks last', async () => {
        const { host } = await renderAt(
            '/collections/collection-1/print?sort=column-artist&dir=desc',
        );

        expect(rowCells(host).map((cells) => cells[0])).toEqual(['beta', 'Alpha', '']);
    });

    it('falls back to the default sort for an unknown column or invalid direction', async () => {
        const { fixture, host, router } = await renderAt(
            '/collections/collection-1/print?sort=missing&dir=desc',
        );

        expect(rowCells(host).map((cells) => cells[0])).toEqual(['Alpha', 'beta', '']);

        await router.navigateByUrl('/collections/collection-1/print?sort=column-artist&dir=sideways');
        await settle(fixture);

        expect(rowCells(host).map((cells) => cells[0])).toEqual(['Alpha', 'beta', '']);
    });

    it('renders rows in chunks with progress and prints once after the final frame', async () => {
        entries.set('collection-1', manyRows(401));
        const { fixture, host } = await renderAt('/collections/collection-1/print');

        expect(host.querySelectorAll('.print-table tbody tr.print-row')).toHaveLength(200);
        expect(host.querySelector('.print-progress')?.textContent)
            .toContain('Preparing export… 200 of 401 rows');
        expect(printSpy).not.toHaveBeenCalled();

        await flushFrame(fixture);
        expect(host.querySelectorAll('.print-table tbody tr.print-row')).toHaveLength(400);
        expect(host.querySelector('.print-progress')?.textContent)
            .toContain('Preparing export… 400 of 401 rows');
        expect(printSpy).not.toHaveBeenCalled();

        await flushFrame(fixture);
        expect(host.querySelectorAll('.print-table tbody tr.print-row')).toHaveLength(401);
        expect(host.querySelector('.print-progress')?.textContent)
            .toContain('Preparing export… 401 of 401 rows');
        expect(printSpy).not.toHaveBeenCalled();

        await flushFrame(fixture);
        expect(host.querySelectorAll('.print-table tbody tr.print-row')).toHaveLength(401);
        expect(rowCells(host)[0]).toEqual(['Item 001', '']);
        expect(rowCells(host)[400]).toEqual(['Item 401', '']);
        expect(host.querySelector('.print-progress')).toBeNull();
        expect(printSpy).toHaveBeenCalledTimes(1);
    });

    it('prints an empty collection after a frame with a headers-only table', async () => {
        entries.set('collection-1', []);
        const { fixture, host } = await renderAt('/collections/collection-1/print');

        expect(host.querySelector('.print-title')?.textContent).toContain('Vinyls');
        expect(headerLabels(host)).toEqual(['Name', 'Artist']);
        expect(host.querySelectorAll('.print-table tbody tr.print-row')).toHaveLength(0);
        expect(host.querySelector('.print-progress')?.textContent).toContain('Preparing export…');
        expect(printSpy).not.toHaveBeenCalled();

        await flushFrame(fixture);

        expect(printSpy).toHaveBeenCalledTimes(1);
        expect(host.querySelector('.print-progress')).toBeNull();
    });

    it('renders bundle sections in tab order with every member default-sorted', async () => {
        const { fixture, host } = await renderAt('/bundles/bundle-1/print?sort=column-artist&dir=desc');

        expect(library.getBundle).toHaveBeenCalledWith('bundle-1');
        expect(host.querySelector('.print-title')?.textContent).toContain('Records');
        expect(host.querySelector('.print-description')?.textContent).toContain('My vinyls');
        expect(sectionTitles(host)).toEqual(['Vinyls', 'Wishlist', 'Favourites']);
        expect(host.querySelectorAll('.print-section')).toHaveLength(3);

        await flushAllFrames(fixture);

        const sections = Array.from(host.querySelectorAll('.print-section'));
        expect(sections.every((section) =>
            section.parentElement?.classList.contains('print-document'),
        )).toBe(true);
        const firstSectionRows = Array.from(
            sections[0].querySelectorAll('.print-table tbody tr.print-row'),
        ).map((row) => row.querySelector('td')?.textContent?.trim() ?? '');
        const wishlistRows = Array.from(
            sections[1].querySelectorAll('.print-table tbody tr.print-row'),
        ).map((row) => row.querySelector('td')?.textContent?.trim() ?? '');
        expect(firstSectionRows).toEqual(['Alpha', 'beta', '']);
        expect(wishlistRows).toEqual(['Apple', 'Zebra']);
        expect(sections[2].querySelector('.print-section-title')?.textContent).toContain('Favourites');
        expect(sections[0].querySelector('.print-section-description')?.textContent)
            .toContain('Records I own');
        expect(sections[2].querySelector('.print-section-description')?.textContent)
            .toContain('Best of the best');
        expect(printSpy).toHaveBeenCalledTimes(1);
    });

    it('omits a bundle member whose details vanished mid-load', async () => {
        collections.delete('collection-2');
        const { host } = await renderAt('/bundles/bundle-1/print');

        expect(sectionTitles(host)).toEqual(['Vinyls', 'Favourites']);
    });

    it('renders a zero-member bundle and prints once after a frame', async () => {
        bundles.set('bundle-1', {
            bundle: bundles.get('bundle-1')!.bundle,
            collections: [],
        });
        const { fixture, host } = await renderAt('/bundles/bundle-1/print');

        expect(host.querySelector('.print-title')?.textContent).toContain('Records');
        expect(host.querySelectorAll('.print-section')).toHaveLength(0);
        expect(printSpy).not.toHaveBeenCalled();

        await flushFrame(fixture);

        expect(printSpy).toHaveBeenCalledTimes(1);
    });

    it('offers a Back link to the collection and cancels print when leaving mid-render', async () => {
        const { fixture, host, router } = await renderAt('/collections/collection-1/print');

        const back = host.querySelector<HTMLAnchorElement>('.print-back')!;
        expect(back.getAttribute('href')).toBe('/collections/collection-1');

        back.click();
        await settle(fixture);

        expect(router.url).toBe('/collections/collection-1');
        expect(host.querySelector('.test-collection-route')).not.toBeNull();

        await flushFrame(fixture);
        expect(printSpy).not.toHaveBeenCalled();
    });

    it('offers a Back link to the bundle', async () => {
        const { host } = await renderAt('/bundles/bundle-1/print');

        expect(host.querySelector<HTMLAnchorElement>('.print-back')!.getAttribute('href'))
            .toBe('/bundles/bundle-1');
    });

    it('renders the shared not-found page for a missing collection with no print', async () => {
        const { fixture, host } = await renderAt('/collections/missing/print');

        expect(host.querySelector('app-not-found-page')).not.toBeNull();
        expect(host.querySelector('#not-found-title')?.textContent).toContain('Not found');
        expect(host.querySelector('.print-document')).toBeNull();
        expect(host.querySelector('.print-back')).toBeNull();

        await flushFrame(fixture);
        expect(printSpy).not.toHaveBeenCalled();
    });

    it('renders the shared not-found page for a missing bundle with no print', async () => {
        const { fixture, host } = await renderAt('/bundles/missing/print');

        expect(host.querySelector('app-not-found-page')).not.toBeNull();
        expect(host.querySelector('.print-document')).toBeNull();

        await flushFrame(fixture);
        expect(printSpy).not.toHaveBeenCalled();
    });

    it('shows a quiet error alert and does not print when loading fails', async () => {
        library.getCollection.mockRejectedValue(new Error('boom'));
        const { fixture, host } = await renderAt('/collections/collection-1/print');

        expect(host.querySelector('.print-error')?.textContent)
            .toContain('Could not prepare this export.');
        expect(host.querySelector('.print-document')).toBeNull();
        expect(host.querySelector<HTMLAnchorElement>('.print-back')!.getAttribute('href'))
            .toBe('/collections/collection-1');

        await flushFrame(fixture);
        expect(printSpy).not.toHaveBeenCalled();
    });

    it('renders no download link and no custom page-number markup', async () => {
        const { host } = await renderAt('/collections/collection-1/print');

        expect(host.querySelector('[download]')).toBeNull();
        expect(Array.from(host.querySelectorAll('a'))).toHaveLength(1);
        expect(host.textContent).not.toMatch(/page\s+\d+\s+of\s+\d+/i);
    });
});
