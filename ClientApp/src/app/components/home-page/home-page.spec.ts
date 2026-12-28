import '@angular/compiler';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Collection, CreateCollectionInput, CreateCollectionResult } from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { HomePageComponent } from './home-page';

@Component({
    selector: 'app-test-collection-route',
    standalone: true,
    template: '<p class="test-collection-route">Collection</p>',
})
class TestCollectionRouteComponent {}

describe('HomePageComponent', () => {
    let library: {
        listCollections: ReturnType<typeof vi.fn<() => Promise<Collection[]>>>;
        createCollection: ReturnType<typeof vi.fn<(input: CreateCollectionInput) => Promise<CreateCollectionResult>>>;
        getCollection: ReturnType<typeof vi.fn>;
    };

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

    beforeEach(async () => {
        TestBed.resetTestingModule();
        library = {
            listCollections: vi.fn(async () => []),
            createCollection: vi.fn(async () => ({ status: 'invalid-name' })),
            getCollection: vi.fn(async () => null),
        };
        await TestBed.configureTestingModule({
            imports: [HomePageComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestCollectionRouteComponent },
                    { path: 'collections/:collectionId', component: TestCollectionRouteComponent },
                ]),
                { provide: LibraryService, useValue: library },
            ],
        }).compileComponents();
    });

    async function renderHome(): Promise<{ fixture: ComponentFixture<HomePageComponent>; host: HTMLElement }> {
        const fixture = TestBed.createComponent(HomePageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        return { fixture, host: fixture.nativeElement as HTMLElement };
    }

    async function openCreateForm(
        fixture: ComponentFixture<HomePageComponent>,
        host: HTMLElement,
    ): Promise<void> {
        const createNew = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
            .find((button) => button.textContent?.includes('Create new...'));
        expect(createNew).toBeTruthy();
        createNew!.click();
        fixture.detectChanges();

        const choice = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
            .find((button) => button.textContent?.trim() === 'Collection');
        expect(choice).toBeTruthy();
        choice!.click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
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
        library.listCollections.mockResolvedValue([newerCollection, olderCollection]);
        const { host } = await renderHome();

        const cards = Array.from(host.querySelectorAll<HTMLAnchorElement>('.collection-card'));
        expect(cards).toHaveLength(2);
        expect(cards[0].querySelector('.collection-card-name')?.textContent).toContain('Vinyls');
        expect(cards[0].querySelector('.collection-card-description')?.textContent).toContain('Records I own');
        expect(cards[0].getAttribute('href')).toContain('/collections/collection-2');
        expect(cards[1].querySelector('.collection-card-name')?.textContent).toContain('Books');
        expect(cards[1].querySelector('.collection-card-description')).toBeNull();
    });

    it('shows the first-run empty state explaining how to create the first collection', async () => {
        const { host } = await renderHome();

        const empty = host.querySelector('.home-empty');
        expect(empty).not.toBeNull();
        expect(empty?.textContent).toContain('No collections yet');
        expect(empty?.textContent).toContain('Create new...');
        expect(empty?.textContent).toContain('first collection');
        expect(host.querySelector('.collection-card')).toBeNull();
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
        library.listCollections.mockRejectedValue(new Error('read failed'));
        const { host } = await renderHome();

        expect(host.querySelector('.home-error')?.textContent).toContain('Could not load');
    });
});
