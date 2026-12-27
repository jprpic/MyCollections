import '@angular/compiler';
import { Component, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CollectionDetails, Column } from '../../models/library.model';
import { LayoutService } from '../../services/layout.service';
import { LibraryService } from '../../services/library.service';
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

describe('CollectionPageComponent', () => {
    let library: {
        getCollection: ReturnType<typeof vi.fn<(id: string) => Promise<CollectionDetails | null>>>;
        listCollections: ReturnType<typeof vi.fn>;
        createCollection: ReturnType<typeof vi.fn>;
    };
    let isWide: WritableSignal<boolean>;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        library = {
            getCollection: vi.fn(async () => null),
            listCollections: vi.fn(async () => []),
            createCollection: vi.fn(),
        };
        isWide = signal(false);
        await TestBed.configureTestingModule({
            imports: [TestHostComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestHomeRouteComponent },
                    { path: 'collections/:collectionId', component: CollectionPageComponent },
                ]),
                { provide: LibraryService, useValue: library },
                { provide: LayoutService, useValue: { isWide } },
            ],
        }).compileComponents();
    });

    async function settle(fixture: ComponentFixture<TestHostComponent>): Promise<void> {
        await fixture.whenStable();
        fixture.detectChanges();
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
        expect(Array.from(host.querySelectorAll('.collection-table th'))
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
});
