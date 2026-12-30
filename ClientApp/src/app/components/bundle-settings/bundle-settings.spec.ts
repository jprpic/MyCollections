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
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import { DialogBackService } from '../../services/dialog-back.service';
import { buildAppUrl } from '../../utils/app-url.utils';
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
    let ensureSignedIn: ReturnType<
        typeof vi.fn<(action: string, returnTarget?: string) => Promise<SignInGateOutcome>>
    >;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        ensureSignedIn = vi.fn(async (): Promise<SignInGateOutcome> => 'signed-in');
        library = {
            updateBundle: vi.fn(async (_id, input) => ({
                status: 'saved' as const,
                bundle: {
                    ...bundle,
                    name: input.name,
                    description: input.description ?? null,
                    visibility: input.visibility ?? bundle.visibility,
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
            providers: [
                { provide: LibraryService, useValue: library },
                { provide: SignInGateService, useValue: { ensureSignedIn } },
            ],
        }).compileComponents();
    });

    async function settle(fixture: ComponentFixture<BundleSettingsComponent>): Promise<void> {
        await fixture.whenStable();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    async function renderSettings(options: { members?: Collection[]; bundle?: Bundle } = {}): Promise<{
        fixture: ComponentFixture<BundleSettingsComponent>;
        host: HTMLElement;
        changed: ReturnType<typeof vi.fn>;
        deleted: ReturnType<typeof vi.fn>;
        closed: ReturnType<typeof vi.fn>;
    }> {
        const fixture = TestBed.createComponent(BundleSettingsComponent);
        fixture.componentRef.setInput('bundle', options.bundle ?? bundle);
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

    function browserBack(pageState: unknown): void {
        window.history.replaceState(pageState, '');
        window.dispatchEvent(new PopStateEvent('popstate'));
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
            visibility: 'private',
        });
        expect(changed).toHaveBeenCalledOnce();
        expect(host.querySelector('.settings-error')).toBeNull();
    });

    it('initializes the visibility select and gates making a private bundle public', async () => {
        const { fixture, host, changed } = await renderSettings();
        const select = host.querySelector<HTMLSelectElement>('#bundle-settings-visibility')!;

        expect(select.value).toBe('private');
        typeInto(fixture, select, 'public');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledWith('make this bundle public');
        expect(library.updateBundle).toHaveBeenCalledWith('bundle-1', {
            name: 'Records',
            description: 'My vinyls',
            visibility: 'public',
        });
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('does not gate a public bundle saved back to private', async () => {
        const publicBundle: Bundle = { ...bundle, visibility: 'public' };
        const { fixture, host } = await renderSettings({ bundle: publicBundle });
        const select = host.querySelector<HTMLSelectElement>('#bundle-settings-visibility')!;

        expect(select.value).toBe('public');
        typeInto(fixture, select, 'private');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).not.toHaveBeenCalled();
        expect(library.updateBundle).toHaveBeenCalledWith('bundle-1', {
            name: 'Records',
            description: 'My vinyls',
            visibility: 'private',
        });
    });

    it('keeps the modal open with drafts and writes nothing when the gate is cancelled', async () => {
        ensureSignedIn.mockResolvedValueOnce('cancelled');
        const { fixture, host, changed } = await renderSettings();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#bundle-settings-name')!, 'Records 2');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#bundle-settings-visibility')!, 'public');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledWith('make this bundle public');
        expect(library.updateBundle).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
        expect(host.querySelector<HTMLInputElement>('#bundle-settings-name')!.value).toBe('Records 2');
        expect(host.querySelector<HTMLSelectElement>('#bundle-settings-visibility')!.value).toBe('public');
        expect(host.querySelector('.settings-error')).toBeNull();
    });

    it('writes nothing in place when the gate redirects to Google', async () => {
        ensureSignedIn.mockResolvedValueOnce('redirected');
        const { fixture, host, changed } = await renderSettings();

        typeInto(fixture, host.querySelector<HTMLSelectElement>('#bundle-settings-visibility')!, 'public');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledWith('make this bundle public');
        expect(library.updateBundle).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
    });

    it('shows the name error without gating or writing when the name is blank and Public is selected', async () => {
        const { fixture, host, changed } = await renderSettings();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#bundle-settings-name')!, '   ');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#bundle-settings-visibility')!, 'public');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).not.toHaveBeenCalled();
        expect(library.updateBundle).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
        expect(host.querySelector('#bundle-settings-name-error')?.textContent)
            .toBe('Give the bundle a name.');
    });

    it('renders the share-link panel only when the saved bundle is public', async () => {
        const privateRender = await renderSettings();
        expect(privateRender.host.querySelector('.share-link-panel')).toBeNull();

        const publicRender = await renderSettings({
            bundle: { ...bundle, visibility: 'public' },
        });
        const panel = publicRender.host.querySelector('.share-link-panel')!;
        expect(panel.querySelector('.share-link-hint')?.textContent)
            .toContain('Only its public collections appear.');
        const input = publicRender.host.querySelector<HTMLInputElement>('#bundle-settings-share-link')!;
        expect(input.value).toBe(buildAppUrl('/b/bundle-1'));
        expect(input.value.endsWith('/b/bundle-1')).toBe(true);
        expect(input.readOnly).toBe(true);
    });

    it('copies the bundle share link to the clipboard and shows Copied', async () => {
        const writeText = vi.fn(async (_text: string) => undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });
        const { fixture, host } = await renderSettings({
            bundle: { ...bundle, visibility: 'public' },
        });
        const button = host.querySelector<HTMLButtonElement>('.copy-link-button')!;

        expect(button.textContent?.trim()).toBe('Copy link');
        button.click();
        await settle(fixture);

        expect(writeText).toHaveBeenCalledWith(buildAppUrl('/b/bundle-1'));
        expect(button.textContent?.trim()).toBe('Copied');
        expect(host.querySelector('.copy-error')).toBeNull();
    });

    it('keeps the share link selectable and shows a quiet alert when copying fails', async () => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: vi.fn(async () => {
                    throw new Error('denied');
                }),
            },
        });
        const { fixture, host } = await renderSettings({
            bundle: { ...bundle, visibility: 'public' },
        });

        host.querySelector<HTMLButtonElement>('.copy-link-button')!.click();
        await settle(fixture);

        const alert = host.querySelector('.copy-error');
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toContain('Could not copy the link.');
        const input = host.querySelector<HTMLInputElement>('#bundle-settings-share-link')!;
        expect(input.value).toBe(buildAppUrl('/b/bundle-1'));
        expect(input.readOnly).toBe(true);
        expect(host.querySelector<HTMLButtonElement>('.copy-link-button')?.textContent?.trim())
            .toBe('Copy link');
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

    it('steps Back from a sub-view to main and then closes the dialog', async () => {
        const pageState = window.history.state;
        const { fixture, host, closed } = await renderSettings();

        await openAddNewCollection(fixture, host);
        expect(host.querySelector('app-create-collection-form')).not.toBeNull();

        browserBack(pageState);
        fixture.detectChanges();

        expect(host.querySelector('app-create-collection-form')).toBeNull();
        expect(host.querySelector('.bundle-details-form')).not.toBeNull();
        expect(closed).not.toHaveBeenCalled();
        expect(window.history.state).not.toEqual(pageState);

        await openPickCollection(fixture, host);
        expect(host.querySelector('.pick-list, .pick-empty')).not.toBeNull();

        browserBack(pageState);
        fixture.detectChanges();
        expect(host.querySelector('.bundle-details-form')).not.toBeNull();
        expect(closed).not.toHaveBeenCalled();

        browserBack(pageState);
        fixture.detectChanges();
        expect(closed).toHaveBeenCalledOnce();
    });

    it('cancels a delete confirmation on Back and keeps the dialog open and guarded', async () => {
        const pageState = window.history.state;
        const { fixture, host, closed, deleted } = await renderSettings();

        host.querySelector<HTMLButtonElement>('.delete-bundle-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.bundle-delete-confirm')).not.toBeNull();

        browserBack(pageState);
        fixture.detectChanges();

        expect(host.querySelector('.bundle-delete-confirm')).toBeNull();
        expect(closed).not.toHaveBeenCalled();
        expect(deleted).not.toHaveBeenCalled();
        expect(window.history.state).not.toEqual(pageState);

        browserBack(pageState);
        fixture.detectChanges();
        expect(closed).toHaveBeenCalledOnce();
    });

    it('does not register its own Back guard for the embedded create-collection form', async () => {
        const pageState = window.history.state;
        const { fixture, host } = await renderSettings();
        const service = TestBed.inject(DialogBackService);
        const guardSpy = vi.spyOn(service, 'guard');

        await openAddNewCollection(fixture, host);

        expect(host.querySelector('app-create-collection-form')).not.toBeNull();
        expect(guardSpy).not.toHaveBeenCalled();

        browserBack(pageState);
        fixture.detectChanges();
        browserBack(pageState);
        fixture.detectChanges();
    });
});
