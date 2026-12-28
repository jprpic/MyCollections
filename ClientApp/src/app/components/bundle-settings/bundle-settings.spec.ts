import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    AddCollectionToBundleResult,
    Bundle,
    Collection,
    CreateCollectionInput,
    CreateCollectionResult,
    DeleteBundleResult,
    RemoveCollectionFromBundleResult,
    UpdateBundleInput,
    UpdateBundleResult,
} from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { BundleSettingsComponent } from './bundle-settings';

const bundle: Bundle = {
    id: 'bundle-1',
    name: 'Records',
    description: 'My vinyls',
    visibility: 'private',
    createdAt: '2026-12-27T10:00:00.000Z',
};

function member(id: string, name: string, position: number): Collection {
    return {
        id,
        name,
        description: null,
        visibility: 'private',
        bundleId: 'bundle-1',
        bundlePosition: position,
        createdAt: '2026-12-27T10:00:00.000Z',
    };
}

function standalone(id: string, name: string): Collection {
    return {
        id,
        name,
        description: null,
        visibility: 'private',
        bundleId: null,
        bundlePosition: null,
        createdAt: '2026-12-27T10:00:00.000Z',
    };
}

const defaultMembers = [
    member('collection-1', 'Vinyls', 1),
    member('collection-2', 'Wishlist', 2),
];

describe('BundleSettingsComponent', () => {
    let library: {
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
    };

    beforeEach(async () => {
        TestBed.resetTestingModule();
        library = {
            updateBundle: vi.fn(async (_id, input) => ({
                status: 'saved' as const,
                bundle: {
                    ...bundle,
                    name: input.name,
                    description: input.description ?? null,
                },
            })),
            deleteBundle: vi.fn(async () => ({ status: 'deleted' as const })),
            removeCollectionFromBundle: vi.fn(async (_bundleId, collectionId) => ({
                status: 'removed' as const,
                collection: { ...standalone(collectionId, 'Removed') },
            })),
            createCollection: vi.fn(async (input) => ({
                status: 'created' as const,
                collection: {
                    ...member('collection-new', input.name, 3),
                    bundleId: input.bundleId ?? 'bundle-1',
                },
            })),
            listStandaloneCollections: vi.fn(async () => []),
            addCollectionToBundle: vi.fn(async (_bundleId, collectionId) => ({
                status: 'added' as const,
                collection: member(collectionId, 'Added', 3),
            })),
        };
        await TestBed.configureTestingModule({
            imports: [BundleSettingsComponent],
            providers: [{ provide: LibraryService, useValue: library }],
        }).compileComponents();
    });

    async function settle(fixture: ComponentFixture<BundleSettingsComponent>): Promise<void> {
        await fixture.whenStable();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    async function renderSettings(options: { members?: Collection[] } = {}): Promise<{
        fixture: ComponentFixture<BundleSettingsComponent>;
        host: HTMLElement;
        changed: ReturnType<typeof vi.fn>;
        deleted: ReturnType<typeof vi.fn>;
        closed: ReturnType<typeof vi.fn>;
    }> {
        const fixture = TestBed.createComponent(BundleSettingsComponent);
        fixture.componentRef.setInput('bundle', bundle);
        fixture.componentRef.setInput('members', options.members ?? defaultMembers);
        const changed = vi.fn();
        const deleted = vi.fn();
        const closed = vi.fn();
        fixture.componentInstance.changed.subscribe(changed);
        fixture.componentInstance.deleted.subscribe(deleted);
        fixture.componentInstance.closed.subscribe(closed);
        fixture.detectChanges();
        await settle(fixture);
        return { fixture, host: fixture.nativeElement as HTMLElement, changed, deleted, closed };
    }

    function typeInto(
        fixture: ComponentFixture<BundleSettingsComponent>,
        element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
        value: string,
    ): void {
        element.value = value;
        element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input'));
        fixture.detectChanges();
    }

    function submitDetails(
        fixture: ComponentFixture<BundleSettingsComponent>,
        host: HTMLElement,
    ): void {
        host.querySelector('.bundle-details-form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
    }

    async function openAddNewCollection(
        fixture: ComponentFixture<BundleSettingsComponent>,
        host: HTMLElement,
    ): Promise<void> {
        host.querySelector<HTMLButtonElement>('.add-collection-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.add-new-collection-button')!.click();
        fixture.detectChanges();
        await settle(fixture);
    }

    async function openPickCollection(
        fixture: ComponentFixture<BundleSettingsComponent>,
        host: HTMLElement,
    ): Promise<void> {
        host.querySelector<HTMLButtonElement>('.add-collection-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.choose-existing-button')!.click();
        fixture.detectChanges();
        await settle(fixture);
    }

    it('renders the dialog with prefilled details and ordered members', async () => {
        const { host } = await renderSettings();

        const dialog = host.querySelector('[role="dialog"]')!;
        expect(dialog.getAttribute('aria-modal')).toBe('true');
        expect(host.querySelector('#bundle-settings-title')?.textContent).toContain('Bundle settings');
        expect(host.querySelector<HTMLInputElement>('#bundle-settings-name')!.value).toBe('Records');
        expect(host.querySelector<HTMLTextAreaElement>('#bundle-settings-description')!.value)
            .toBe('My vinyls');
        expect(Array.from(host.querySelectorAll('.member-name'))
            .map((element) => element.textContent?.trim())).toEqual(['Vinyls', 'Wishlist']);
        expect(host.querySelectorAll('.member-remove-button')).toHaveLength(2);
    });

    it('saves bundle details and emits changed', async () => {
        const { fixture, host, changed } = await renderSettings();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#bundle-settings-name')!, '  Vinyl bundle  ');
        typeInto(fixture, host.querySelector<HTMLTextAreaElement>('#bundle-settings-description')!, '  Updated  ');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(library.updateBundle).toHaveBeenCalledWith('bundle-1', {
            name: 'Vinyl bundle',
            description: 'Updated',
        });
        expect(changed).toHaveBeenCalledOnce();
        expect(host.querySelector('.settings-error')).toBeNull();
    });

    it('shows an inline message for a blank bundle name and saves nothing', async () => {
        const { fixture, host, changed } = await renderSettings();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#bundle-settings-name')!, '   ');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(library.updateBundle).not.toHaveBeenCalled();
        expect(host.querySelector('#bundle-settings-name-error')?.textContent).toContain('name');
        expect(changed).not.toHaveBeenCalled();
    });

    it('removes a member without confirmation and emits changed', async () => {
        const { fixture, host, changed } = await renderSettings();

        host.querySelector<HTMLButtonElement>('.member-remove-button')!.click();
        await settle(fixture);

        expect(library.removeCollectionFromBundle).toHaveBeenCalledWith('bundle-1', 'collection-1');
        expect(changed).toHaveBeenCalledOnce();
        expect(host.querySelector('.bundle-delete-confirm')).toBeNull();
    });

    it('opens the embedded new-collection form and submits it with the bundle id and preset', async () => {
        const { fixture, host, changed } = await renderSettings();
        await openAddNewCollection(fixture, host);

        const embedded = host.querySelector('app-create-collection-form');
        expect(embedded).not.toBeNull();
        expect(embedded!.querySelector('.modal-backdrop')).toBeNull();
        expect(embedded!.querySelector('.create-collection-embedded')).not.toBeNull();

        typeInto(fixture, embedded!.querySelector<HTMLInputElement>('#create-collection-name')!, 'Singles');
        const preset = embedded!.querySelector<HTMLSelectElement>('#create-collection-preset')!;
        typeInto(fixture, preset, 'vinyls');
        embedded!.querySelector('form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
        await settle(fixture);

        expect(library.createCollection).toHaveBeenCalledWith({
            name: 'Singles',
            description: null,
            preset: 'vinyls',
            bundleId: 'bundle-1',
        });
        expect(changed).toHaveBeenCalledOnce();
        expect(host.querySelector('.bundle-details-form')).not.toBeNull();
        expect(host.querySelector('app-create-collection-form')).toBeNull();
    });

    it('shows the member limit message in the embedded create form without emitting changed', async () => {
        library.createCollection.mockResolvedValue({
            status: 'limit-reached',
            limit: 'max_collections_per_bundle',
            max: 4,
        });
        const { fixture, host, changed } = await renderSettings();
        await openAddNewCollection(fixture, host);

        const embedded = host.querySelector('app-create-collection-form')!;
        typeInto(fixture, embedded.querySelector<HTMLInputElement>('#create-collection-name')!, 'Singles');
        embedded.querySelector('form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
        await settle(fixture);

        expect(host.querySelector('app-create-collection-form')).not.toBeNull();
        expect(embedded.querySelector('.form-error')?.textContent)
            .toContain('at most 4 collections');
        expect(changed).not.toHaveBeenCalled();
    });

    it('lists standalone collections and adds the chosen one', async () => {
        library.listStandaloneCollections.mockResolvedValue([standalone('standalone-1', 'Books')]);
        const { fixture, host, changed } = await renderSettings();
        await openPickCollection(fixture, host);

        expect(library.listStandaloneCollections).toHaveBeenCalledTimes(1);
        const rows = Array.from(host.querySelectorAll('.pick-row'));
        expect(rows).toHaveLength(1);
        expect(rows[0].querySelector('.pick-name')?.textContent).toContain('Books');

        host.querySelector<HTMLButtonElement>('.pick-add-button')!.click();
        await settle(fixture);

        expect(library.addCollectionToBundle).toHaveBeenCalledWith('bundle-1', 'standalone-1');
        expect(changed).toHaveBeenCalledOnce();
        expect(host.querySelector('.bundle-details-form')).not.toBeNull();
        expect(host.querySelector('.pick-row')).toBeNull();
    });

    it('shows a quiet message when there are no standalone collections to add', async () => {
        const { fixture, host } = await renderSettings();
        await openPickCollection(fixture, host);

        expect(host.querySelector('.pick-empty')?.textContent)
            .toContain('No standalone collections to add.');
        expect(host.querySelector('.pick-row')).toBeNull();
    });

    it('shows a quiet error and reloads the list when the chosen collection can no longer be added', async () => {
        library.listStandaloneCollections
            .mockResolvedValueOnce([standalone('standalone-1', 'Books')])
            .mockResolvedValueOnce([]);
        library.addCollectionToBundle.mockResolvedValue({ status: 'already-in-bundle' });
        const { fixture, host, changed } = await renderSettings();
        await openPickCollection(fixture, host);

        host.querySelector<HTMLButtonElement>('.pick-add-button')!.click();
        await settle(fixture);
        fixture.detectChanges();

        expect(library.listStandaloneCollections).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.settings-error')?.textContent).toContain('Could not add');
        expect(host.querySelector('.pick-empty')?.textContent)
            .toContain('No standalone collections to add.');
        expect(changed).not.toHaveBeenCalled();
    });

    it('shows the member limit message in the pick view without emitting changed', async () => {
        library.listStandaloneCollections.mockResolvedValue([standalone('standalone-1', 'Books')]);
        library.addCollectionToBundle.mockResolvedValue({
            status: 'limit-reached',
            limit: 'max_collections_per_bundle',
            max: 4,
        });
        const { fixture, host, changed } = await renderSettings();
        await openPickCollection(fixture, host);

        host.querySelector<HTMLButtonElement>('.pick-add-button')!.click();
        await settle(fixture);
        fixture.detectChanges();

        expect(host.querySelector('.settings-error')?.textContent)
            .toContain('at most 4 collections');
        expect(host.querySelector('.pick-row')).not.toBeNull();
        expect(changed).not.toHaveBeenCalled();
    });

    it('asks for confirmation before deleting and keeps the bundle when cancelled', async () => {
        const { fixture, host, deleted } = await renderSettings();

        host.querySelector<HTMLButtonElement>('.delete-bundle-button')!.click();
        fixture.detectChanges();
        const confirm = host.querySelector('.bundle-delete-confirm');
        expect(confirm).not.toBeNull();
        expect(confirm?.textContent)
            .toContain('Delete this bundle? Its collections will stay as standalone collections.');
        expect(confirm?.textContent).toContain('Keep bundle');

        host.querySelector<HTMLButtonElement>('.keep-bundle-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('.bundle-delete-confirm')).toBeNull();
        expect(library.deleteBundle).not.toHaveBeenCalled();
        expect(deleted).not.toHaveBeenCalled();
    });

    it('deletes the bundle after confirmation and emits deleted', async () => {
        const { fixture, host, deleted, changed } = await renderSettings();

        host.querySelector<HTMLButtonElement>('.delete-bundle-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.confirm-delete-bundle-button')!.click();
        await settle(fixture);

        expect(library.deleteBundle).toHaveBeenCalledWith('bundle-1');
        expect(deleted).toHaveBeenCalledOnce();
        expect(changed).not.toHaveBeenCalled();
    });

    it('unwinds Escape from confirmation to sub-view to close', async () => {
        const { fixture, host, closed } = await renderSettings();

        host.querySelector<HTMLButtonElement>('.delete-bundle-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.bundle-delete-confirm')).not.toBeNull();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(host.querySelector('.bundle-delete-confirm')).toBeNull();
        expect(closed).not.toHaveBeenCalled();

        await openAddNewCollection(fixture, host);
        expect(host.querySelector('app-create-collection-form')).not.toBeNull();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(host.querySelector('.bundle-details-form')).not.toBeNull();
        expect(host.querySelector('app-create-collection-form')).toBeNull();
        expect(closed).not.toHaveBeenCalled();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(closed).toHaveBeenCalledOnce();
    });

    it('shows a quiet error and keeps the modal open when storage rejects', async () => {
        library.updateBundle.mockRejectedValue(new Error('storage failed'));
        const { fixture, host, changed } = await renderSettings();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#bundle-settings-name')!, 'Records');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
        expect(host.querySelector('.settings-error')?.textContent).toContain('Could not save');
        expect(changed).not.toHaveBeenCalled();
    });
});
