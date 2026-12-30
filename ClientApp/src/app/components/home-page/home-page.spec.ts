import '@angular/compiler';
import { Component, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    Bundle,
    BundleSummary,
    Collection,
    CreateBundleInput,
    CreateBundleResult,
    CreateCollectionInput,
    CreateCollectionResult,
} from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { OwnerScopeService } from '../../services/owner-scope.service';
import { HomePageComponent } from './home-page';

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

describe('HomePageComponent', () => {
    let library: {
        listStandaloneCollections: ReturnType<typeof vi.fn<() => Promise<Collection[]>>>;
        listBundles: ReturnType<typeof vi.fn<() => Promise<BundleSummary[]>>>;
        createCollection: ReturnType<typeof vi.fn<(input: CreateCollectionInput) => Promise<CreateCollectionResult>>>;
        createBundle: ReturnType<typeof vi.fn<(input: CreateBundleInput) => Promise<CreateBundleResult>>>;
    };
    let ownerId: WritableSignal<string>;
    let refreshVersion: WritableSignal<number>;

    const newerCollection: Collection = {
        id: 'collection-2',
        name: 'Vinyls',
        description: 'Records I own',
        visibility: 'private',
        bundleId: null,
        bundlePosition: null,
        createdAt: '2026-12-27T11:00:00.000Z',
    };
    const olderCollection: Collection = {
        id: 'collection-1',
        name: 'Books',
        description: null,
        visibility: 'private',
        bundleId: null,
        bundlePosition: null,
        createdAt: '2026-12-27T10:00:00.000Z',
    };
    const olderBundle: Bundle = {
        id: 'bundle-1',
        name: 'Records',
        description: null,
        visibility: 'private',
        createdAt: '2026-12-27T10:00:00.000Z',
    };
    const newerBundle: Bundle = {
        id: 'bundle-2',
        name: 'Vinyl collection',
        description: 'Owned and wanted',
        visibility: 'private',
        createdAt: '2026-12-27T12:00:00.000Z',
    };

    beforeEach(async () => {
        TestBed.resetTestingModule();
        library = {
            listStandaloneCollections: vi.fn(async () => []),
            listBundles: vi.fn(async () => []),
            createCollection: vi.fn(async () => ({ status: 'invalid-name' })),
            createBundle: vi.fn(async () => ({ status: 'invalid-name' })),
        };
        ownerId = signal('guest');
        refreshVersion = signal(0);
        await TestBed.configureTestingModule({
            imports: [HomePageComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestCollectionRouteComponent },
                    { path: 'collections/:collectionId', component: TestCollectionRouteComponent },
                    { path: 'bundles/:bundleId', component: TestBundleRouteComponent },
                ]),
                { provide: LibraryService, useValue: library },
                {
                    provide: OwnerScopeService,
                    useValue: {
                        activeOwnerId: ownerId.asReadonly(),
                        refreshVersion: refreshVersion.asReadonly(),
                    },
                },
            ],
        }).compileComponents();
    });

    async function renderHome(): Promise<{ fixture: ComponentFixture<HomePageComponent>; host: HTMLElement }> {
        const fixture = TestBed.createComponent(HomePageComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        await vi.waitFor(() => {
            expect(host.querySelector('.home-loading')).toBeNull();
        });
        fixture.detectChanges();
        return { fixture, host };
    }

    async function openCreateForm(
        fixture: ComponentFixture<HomePageComponent>,
        host: HTMLElement,
    ): Promise<void> {
        await openCreateChoice(fixture, host, 'Collection');
    }

    async function openCreateChoice(
        fixture: ComponentFixture<HomePageComponent>,
        host: HTMLElement,
        choiceLabel: 'Collection' | 'Bundle',
    ): Promise<void> {
        const createNew = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
            .find((button) => button.textContent?.includes('Create new...'));
        expect(createNew).toBeTruthy();
        createNew!.click();
        fixture.detectChanges();

        const choice = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
            .find((button) => button.textContent?.trim() === choiceLabel);
        expect(choice).toBeTruthy();
        choice!.click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    async function openCreateBundleForm(
        fixture: ComponentFixture<HomePageComponent>,
        host: HTMLElement,
    ): Promise<void> {
        await openCreateChoice(fixture, host, 'Bundle');
    }

    function typeInto(
        fixture: ComponentFixture<HomePageComponent>,
        input: HTMLInputElement | HTMLTextAreaElement,
        value: string,
    ): void {
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
    }

    it('renders collections with name and description, omitting a missing description', async () => {
        library.listStandaloneCollections.mockResolvedValue([newerCollection, olderCollection]);
        const { host } = await renderHome();

        const cards = Array.from(host.querySelectorAll<HTMLAnchorElement>('.collection-card'));
        expect(cards).toHaveLength(2);
        expect(cards[0].querySelector('.collection-card-name')?.textContent).toContain('Vinyls');
        expect(cards[0].querySelector('.collection-card-description')?.textContent).toContain('Records I own');
        expect(cards[0].getAttribute('href')).toContain('/collections/collection-2');
        expect(cards[1].querySelector('.collection-card-name')?.textContent).toContain('Books');
        expect(cards[1].querySelector('.collection-card-description')).toBeNull();
    });

    it('shows the first-run empty state explaining how to create the first collection or a bundle', async () => {
        const { host } = await renderHome();

        const empty = host.querySelector('.home-empty');
        expect(empty).not.toBeNull();
        expect(empty?.textContent).toContain('No collections yet');
        expect(empty?.textContent).toContain('Create new...');
        expect(empty?.textContent).toContain('first collection');
        expect(empty?.textContent?.toLowerCase()).toContain('bundle');
        expect(host.querySelector('.collection-card')).toBeNull();
        expect(host.querySelector('.bundle-card')).toBeNull();
    });

    it('offers Collection from Create new... and opens the create form focused on the name', async () => {
        const { fixture, host } = await renderHome();

        await openCreateForm(fixture, host);

        const dialog = host.querySelector('[role="dialog"]');
        expect(dialog).not.toBeNull();
        expect(dialog?.getAttribute('aria-modal')).toBe('true');
        expect(dialog?.getAttribute('aria-labelledby')).toBe('create-collection-title');
        expect(host.querySelector('#create-collection-title')?.textContent).toContain('New collection');
        const nameInput = host.querySelector<HTMLInputElement>('#create-collection-name');
        expect(nameInput).not.toBeNull();
        expect(host.querySelector('#create-collection-description')).not.toBeNull();
        expect(host.querySelector('label[for="create-collection-name"]')?.textContent).toContain('Name');
        expect(host.querySelector('label[for="create-collection-description"]')?.textContent)
            .toContain('Description');
        const presetSelect = host.querySelector<HTMLSelectElement>('#create-collection-preset');
        expect(presetSelect).not.toBeNull();
        expect(host.querySelector('label[for="create-collection-preset"]')?.textContent)
            .toContain('Start from');
        const options = Array.from(presetSelect!.options)
            .map((option) => ({ value: option.value, label: option.textContent?.trim() }));
        expect(options).toEqual([
            { value: 'empty', label: 'Empty' },
            { value: 'vinyls', label: 'Vinyls' },
        ]);
        expect(presetSelect!.value).toBe('empty');
        expect(document.activeElement).toBe(nameInput);
    });

    it('refuses a blank name with a quiet message and writes nothing', async () => {
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);

        const nameInput = host.querySelector<HTMLInputElement>('#create-collection-name')!;
        typeInto(fixture, nameInput, '   ');
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();

        expect(library.createCollection).not.toHaveBeenCalled();
        expect(host.querySelector('#create-collection-name-error')?.textContent).toContain('name');
        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    });

    it('creates a collection and navigates to its collection view', async () => {
        library.createCollection.mockResolvedValue({
            status: 'created',
            collection: { ...newerCollection, id: 'collection-1', name: 'Vinyls' },
        });
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-collection-name')!, '  Vinyls  ');
        typeInto(
            fixture,
            host.querySelector<HTMLTextAreaElement>('#create-collection-description')!,
            '  Records I own  ',
        );
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(library.createCollection).toHaveBeenCalledWith({
            name: 'Vinyls',
            description: 'Records I own',
            preset: 'empty',
        });
        await vi.waitFor(() => {
            expect(TestBed.inject(Router).url).toBe('/collections/collection-1');
        });
        expect(host.querySelector('[role="dialog"]')).toBeNull();
    });

    it('submits the Vinyls preset when chosen in Start from', async () => {
        library.createCollection.mockResolvedValue({
            status: 'created',
            collection: { ...newerCollection, id: 'collection-vinyls', name: 'Records' },
        });
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-collection-name')!, 'Records');
        const presetSelect = host.querySelector<HTMLSelectElement>('#create-collection-preset')!;
        presetSelect.value = 'vinyls';
        presetSelect.dispatchEvent(new Event('change'));
        fixture.detectChanges();

        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(library.createCollection).toHaveBeenCalledWith({
            name: 'Records',
            description: null,
            preset: 'vinyls',
        });
        await vi.waitFor(() => {
            expect(TestBed.inject(Router).url).toBe('/collections/collection-vinyls');
        });
    });

    it('keeps the form open with a quiet error when saving the collection fails', async () => {
        library.createCollection.mockRejectedValue(new Error('storage failed'));
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-collection-name')!, 'Vinyls');
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
        expect(host.querySelector('.form-error')?.textContent).toContain('Could not save');
        expect(TestBed.inject(Router).url).toBe('/');
    });

    it('stays on the form when the library rejects the name as invalid', async () => {
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-collection-name')!, ' ');
        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-collection-name')!, 'Vinyls');
        library.createCollection.mockResolvedValue({ status: 'invalid-name' });
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
        expect(host.querySelector('.form-error')?.textContent).toContain('name');
    });

    it('closes the create form on Cancel without writing', async () => {
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);

        host.querySelector<HTMLButtonElement>('.cancel-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('[role="dialog"]')).toBeNull();
        expect(library.createCollection).not.toHaveBeenCalled();
    });

    it('closes the create form on Escape without writing', async () => {
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();

        expect(host.querySelector('[role="dialog"]')).toBeNull();
        expect(library.createCollection).not.toHaveBeenCalled();
    });

    it('shows a quiet error when collections cannot be loaded', async () => {
        library.listStandaloneCollections.mockRejectedValue(new Error('read failed'));
        const { host } = await renderHome();

        expect(host.querySelector('.home-error')?.textContent).toContain('Could not load');
    });

    it('offers Collection and Bundle from Create new...', async () => {
        const { fixture, host } = await renderHome();

        const createNew = host.querySelector<HTMLButtonElement>('.create-new-button')!;
        createNew.click();
        fixture.detectChanges();

        const choices = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
            .map((button) => button.textContent?.trim());
        expect(choices).toEqual(['Collection', 'Bundle']);
    });

    it('opens the create bundle form focused on the name with an optional description', async () => {
        const { fixture, host } = await renderHome();
        await openCreateBundleForm(fixture, host);

        const dialog = host.querySelector('[role="dialog"]');
        expect(dialog).not.toBeNull();
        expect(dialog?.getAttribute('aria-modal')).toBe('true');
        expect(dialog?.getAttribute('aria-labelledby')).toBe('create-bundle-title');
        expect(host.querySelector('#create-bundle-title')?.textContent).toContain('New bundle');
        const nameInput = host.querySelector<HTMLInputElement>('#create-bundle-name');
        expect(nameInput).not.toBeNull();
        expect(host.querySelector('#create-bundle-description')).not.toBeNull();
        expect(host.querySelector('label[for="create-bundle-name"]')?.textContent).toContain('Name');
        expect(host.querySelector('label[for="create-bundle-description"]')?.textContent)
            .toContain('Description');
        expect(document.activeElement).toBe(nameInput);
    });

    it('refuses a blank bundle name with a quiet message and emits nothing', async () => {
        const { fixture, host } = await renderHome();
        await openCreateBundleForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-bundle-name')!, '   ');
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();

        expect(library.createBundle).not.toHaveBeenCalled();
        expect(host.querySelector('#create-bundle-name-error')?.textContent).toContain('name');
        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    });

    it('creates a bundle and navigates to its bundle route', async () => {
        library.createBundle.mockResolvedValue({
            status: 'created',
            bundle: newerBundle,
        });
        const { fixture, host } = await renderHome();
        await openCreateBundleForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-bundle-name')!, '  Vinyl collection  ');
        typeInto(
            fixture,
            host.querySelector<HTMLTextAreaElement>('#create-bundle-description')!,
            '  Owned and wanted  ',
        );
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(library.createBundle).toHaveBeenCalledWith({
            name: 'Vinyl collection',
            description: 'Owned and wanted',
        });
        await vi.waitFor(() => {
            expect(TestBed.inject(Router).url).toBe('/bundles/bundle-2');
        });
        expect(host.querySelector('[role="dialog"]')).toBeNull();
    });

    it('creates a bundle with no description as null', async () => {
        library.createBundle.mockResolvedValue({ status: 'created', bundle: olderBundle });
        const { fixture, host } = await renderHome();
        await openCreateBundleForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-bundle-name')!, 'Records');
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(library.createBundle).toHaveBeenCalledWith({
            name: 'Records',
            description: null,
        });
        await vi.waitFor(() => {
            expect(TestBed.inject(Router).url).toBe('/bundles/bundle-1');
        });
    });

    it('keeps the bundle form open with a quiet error when saving the bundle fails', async () => {
        library.createBundle.mockRejectedValue(new Error('storage failed'));
        const { fixture, host } = await renderHome();
        await openCreateBundleForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-bundle-name')!, 'Records');
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
        expect(host.querySelector('.form-error')?.textContent).toContain('Could not save');
        expect(TestBed.inject(Router).url).toBe('/');
    });

    it('stays on the bundle form when the library rejects the name as invalid', async () => {
        library.createBundle.mockResolvedValue({ status: 'invalid-name' });
        const { fixture, host } = await renderHome();
        await openCreateBundleForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-bundle-name')!, 'Records');
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
        expect(host.querySelector('.form-error')?.textContent).toContain('name');
    });

    it('keeps the bundle form open with the limit message when the bundle cap is reached', async () => {
        library.createBundle.mockResolvedValue({
            status: 'limit-reached',
            limit: 'max_bundles_per_user',
            max: 2,
        });
        const { fixture, host } = await renderHome();
        await openCreateBundleForm(fixture, host);

        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-bundle-name')!, 'Records');
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
        expect(host.querySelector('.form-error')?.textContent).toContain('at most 2 bundles');
        expect(TestBed.inject(Router).url).toBe('/');
    });

    it('closes the bundle form on Escape without writing', async () => {
        const { fixture, host } = await renderHome();
        await openCreateBundleForm(fixture, host);

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();

        expect(host.querySelector('[role="dialog"]')).toBeNull();
        expect(library.createBundle).not.toHaveBeenCalled();
    });

    it('lists standalone collections and bundles interleaved newest first with member counts', async () => {
        library.listStandaloneCollections.mockResolvedValue([newerCollection, olderCollection]);
        library.listBundles.mockResolvedValue([
            { bundle: olderBundle, memberCount: 1 },
            { bundle: newerBundle, memberCount: 2 },
        ]);
        const { host } = await renderHome();

        const items = Array.from(host.querySelectorAll<HTMLElement>('.collection-list-item'));
        expect(items.map((item) => item.querySelector('.collection-card-name, .bundle-card-name')?.textContent?.trim()))
            .toEqual(['Vinyl collection', 'Vinyls', 'Records', 'Books']);

        const bundleCards = Array.from(host.querySelectorAll<HTMLAnchorElement>('.bundle-card'));
        expect(bundleCards).toHaveLength(2);
        expect(bundleCards[0].getAttribute('href')).toContain('/bundles/bundle-2');
        expect(bundleCards[0].querySelector('.bundle-card-description')?.textContent)
            .toContain('Owned and wanted');
        expect(bundleCards[0].querySelector('.bundle-member-count')?.textContent?.trim())
            .toBe('2 collections');
        expect(bundleCards[1].getAttribute('href')).toContain('/bundles/bundle-1');
        expect(bundleCards[1].querySelector('.bundle-card-description')).toBeNull();
        expect(bundleCards[1].querySelector('.bundle-member-count')?.textContent?.trim())
            .toBe('1 collection');

        const collectionCards = Array.from(host.querySelectorAll<HTMLAnchorElement>('.collection-card'));
        expect(collectionCards.map((card) => card.getAttribute('href'))).toEqual([
            '/collections/collection-2',
            '/collections/collection-1',
        ]);
    });

    it('reloads the home list when the active owner scope changes', async () => {
        library.listStandaloneCollections
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([newerCollection]);
        library.listBundles.mockResolvedValue([]);
        const { fixture, host } = await renderHome();

        expect(host.querySelector('.home-empty')).not.toBeNull();
        expect(host.querySelector('.collection-card')).toBeNull();

        ownerId.set('account-a');
        fixture.detectChanges();
        await vi.waitFor(() => {
            expect(host.querySelector('.collection-card')).not.toBeNull();
        });
        fixture.detectChanges();

        expect(library.listStandaloneCollections).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.collection-card-name')?.textContent).toContain('Vinyls');
    });

    it('updates the list in place on refresh without a loading state and keeps the create-form draft', async () => {
        library.listStandaloneCollections
            .mockResolvedValueOnce([olderCollection])
            .mockResolvedValueOnce([newerCollection, olderCollection]);
        library.listBundles.mockResolvedValue([]);
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);
        typeInto(fixture, host.querySelector<HTMLInputElement>('#create-collection-name')!, 'Draft');

        refreshVersion.set(1);
        fixture.detectChanges();
        expect(host.querySelector('.home-loading')).toBeNull();
        expect(host.querySelector('.collection-card-name')?.textContent).toContain('Books');

        await vi.waitFor(() => {
            expect(library.listStandaloneCollections).toHaveBeenCalledTimes(2);
            expect(host.querySelector('.collection-card-name')?.textContent).toContain('Vinyls');
        });
        fixture.detectChanges();

        expect(host.querySelector('.home-loading')).toBeNull();
        expect(Array.from(host.querySelectorAll('.collection-card-name'))
            .map((element) => element.textContent?.trim()))
            .toEqual(['Vinyls', 'Books']);
        expect(host.querySelector<HTMLInputElement>('#create-collection-name')!.value).toBe('Draft');
    });

    it('keeps the visible list and shows no error when a silent refresh fails', async () => {
        library.listStandaloneCollections.mockResolvedValueOnce([olderCollection]);
        library.listBundles.mockResolvedValue([]);
        const { fixture, host } = await renderHome();
        expect(host.querySelector('.collection-card-name')?.textContent).toContain('Books');

        library.listStandaloneCollections.mockRejectedValue(new Error('read failed'));
        refreshVersion.set(1);
        fixture.detectChanges();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('.collection-card-name')?.textContent).toContain('Books');
        expect(host.querySelector('.home-error')).toBeNull();
        expect(host.querySelector('.home-loading')).toBeNull();
    });

    it('loads the list when mounted with an existing refresh version instead of staying empty', async () => {
        refreshVersion.set(2);
        library.listStandaloneCollections.mockResolvedValue([olderCollection]);
        const { host } = await renderHome();

        expect(host.querySelector('.home-loading')).toBeNull();
        expect(host.querySelector('.collection-card-name')?.textContent).toContain('Books');
    });

    it('capitalizes the first letter of a typed collection name', async () => {
        library.createCollection.mockResolvedValue({
            status: 'created',
            collection: { ...newerCollection, id: 'collection-1', name: 'Vinyls' },
        });
        const { fixture, host } = await renderHome();
        await openCreateForm(fixture, host);

        const nameInput = host.querySelector<HTMLInputElement>('#create-collection-name')!;
        typeInto(fixture, nameInput, 'vinyls');
        expect(nameInput.value).toBe('Vinyls');

        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();

        expect(library.createCollection).toHaveBeenCalledWith({
            name: 'Vinyls',
            description: null,
            preset: 'empty',
        });
    });

    function browserBack(pageState: unknown): void {
        window.history.replaceState(pageState, '');
        window.dispatchEvent(new PopStateEvent('popstate'));
    }

    it('closes the create collection form on Back without writing', async () => {
        const { fixture, host } = await renderHome();
        const pageState = window.history.state;

        await openCreateForm(fixture, host);
        expect(host.querySelector('app-create-collection-form')).not.toBeNull();
        expect(window.history.state).not.toEqual(pageState);

        browserBack(pageState);
        fixture.detectChanges();

        expect(host.querySelector('app-create-collection-form')).toBeNull();
        expect(library.createCollection).not.toHaveBeenCalled();
    });

    it('closes the create bundle form on Back without writing', async () => {
        const { fixture, host } = await renderHome();
        const pageState = window.history.state;

        await openCreateBundleForm(fixture, host);
        expect(host.querySelector('app-create-bundle-form')).not.toBeNull();

        browserBack(pageState);
        fixture.detectChanges();

        expect(host.querySelector('app-create-bundle-form')).toBeNull();
        expect(library.createBundle).not.toHaveBeenCalled();
    });
});
