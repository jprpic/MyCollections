import '@angular/compiler';
import { Component, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CellValues, Column, EntryRow } from '../../models/library.model';
import { PublicCollectionDetails } from '../../models/public-library.model';
import { LayoutService } from '../../services/layout.service';
import { PublicLibraryService } from '../../services/public-library.service';
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import { ReaderCollectionPageComponent } from './reader-collection-page';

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

const nameColumn: Column = {
    id: 'column-1',
    collectionId: 'collection-1',
    label: 'Name',
    dataType: 'text',
    position: 1,
    enumValues: null,
    createdAt: '2026-12-27T10:00:00.000Z',
};

const conditionColumn: Column = {
    id: 'column-2',
    collectionId: 'collection-1',
    label: 'Condition',
    dataType: 'enum',
    position: 2,
    enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
    createdAt: '2026-12-27T10:00:00.000Z',
};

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

function publicDetails(options: {
    id?: string;
    name?: string;
    description?: string | null;
    ownerDisplayName?: string;
    columns?: Column[];
    entries?: EntryRow[];
} = {}): PublicCollectionDetails {
    const id = options.id ?? 'collection-1';
    return {
        collection: {
            id,
            name: options.name ?? 'Vinyls',
            description: options.description === undefined ? 'Records I own' : options.description,
            visibility: 'public',
            bundleId: null,
            bundlePosition: null,
            createdAt: '2026-12-27T10:00:00.000Z',
        },
        ownerId: 'owner-1',
        ownerDisplayName: options.ownerDisplayName ?? 'Ada',
        columns: options.columns ?? [{ ...nameColumn, collectionId: id }, { ...conditionColumn, collectionId: id }],
        entries: options.entries ?? [
            entryRow('entry-1', { 'column-1': 'Dark Side', 'column-2': 'm' }),
            entryRow('entry-2', { 'column-1': 'Wish You Were Here', 'column-2': 'vg' }),
        ],
    };
}

describe('ReaderCollectionPageComponent', () => {
    let isWide: WritableSignal<boolean>;
    let ensureSignedIn: ReturnType<
        typeof vi.fn<(action: string, returnTarget?: string) => Promise<SignInGateOutcome>>
    >;
    let getPublicCollection: ReturnType<
        typeof vi.fn<(collectionId: string) => Promise<PublicCollectionDetails | null>>
    >;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        isWide = signal(false);
        ensureSignedIn = vi.fn(async (): Promise<SignInGateOutcome> => 'signed-in');
        getPublicCollection = vi.fn(async (): Promise<PublicCollectionDetails | null> => null);
        await TestBed.configureTestingModule({
            imports: [TestReaderHostComponent],
            providers: [
                provideRouter([
                    { path: '', component: TestReaderHomeComponent },
                    { path: 'c/:collectionId', component: ReaderCollectionPageComponent },
                ]),
                { provide: LayoutService, useValue: { isWide } },
                { provide: SignInGateService, useValue: { ensureSignedIn } },
                { provide: PublicLibraryService, useValue: { getPublicCollection } },
            ],
        }).compileComponents();
    });

    async function settle(fixture: ComponentFixture<TestReaderHostComponent>): Promise<void> {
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
    ): Promise<{ fixture: ComponentFixture<TestReaderHostComponent>; host: HTMLElement; router: Router }> {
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

    it('sorts and filters read-only cards from the phone sheet with its own ephemeral state', async () => {
        isWide.set(false);
        getPublicCollection.mockResolvedValue(publicDetails({
            entries: [
                entryRow('entry-1', { 'column-1': 'Dark Side', 'column-2': 'm' }),
                entryRow('entry-2', { 'column-1': 'dark moon', 'column-2': 'vg' }),
                entryRow('entry-3', { 'column-1': 'Wish', 'column-2': 'm' }),
                entryRow('entry-4', { 'column-1': 'Darker', 'column-2': 'm' }),
            ],
        }));
        const { fixture, host } = await renderAt('/c/collection-1');

        expect(mobileToolbarButton(host).textContent?.trim()).toBe('Filter & sort');
        expect(cardHeadlines(host)).toEqual(['dark moon', 'Dark Side', 'Darker', 'Wish']);
        expect(host.querySelectorAll('.entry-card button')).toHaveLength(0);

        const sheet = await openMobileSheet(fixture, host);
        expect(document.activeElement).toBe(sheet.querySelector('.mobile-sheet-close'));

        typeInto(fixture, mobileSortSelect(host), 'column-2');
        expect(cardHeadlines(host)).toEqual(['Dark Side', 'Wish', 'Darker', 'dark moon']);
        expect(mobileDirectionButton(host).textContent?.trim()).toBe('Ascending ↑');

        mobileDirectionButton(host).click();
        fixture.detectChanges();
        expect(cardHeadlines(host)).toEqual(['dark moon', 'Dark Side', 'Wish', 'Darker']);
        expect(mobileDirectionButton(host).textContent?.trim()).toBe('Descending ↓');

        typeInto(fixture, mobileTextFilter(host, 'Name'), 'dark');
        expect(cardHeadlines(host)).toEqual(['dark moon', 'Dark Side', 'Darker']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);

        setCheckbox(fixture, mobileEnumOption(host, 'M'), true);
        expect(cardHeadlines(host)).toEqual(['Dark Side', 'Darker']);
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(2);
        expect(mobileToolbarButton(host).textContent?.trim()).toBe('Filter & sort (2)');

        const cards = Array.from(host.querySelectorAll<HTMLElement>('.entry-card'));
        expect(cards.every((card) => card.tagName === 'DIV')).toBe(true);
        cards[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).toBeNull();

        host.querySelector<HTMLButtonElement>('.mobile-clear-filters')!.click();
        fixture.detectChanges();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(cardHeadlines(host)).toHaveLength(4);
        expect(mobileDirectionButton(host).textContent?.trim()).toBe('Descending ↓');
    });

    it('closes the phone sheet and resets state when the collection id changes', async () => {
        isWide.set(false);
        getPublicCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-2'
                ? publicDetails({
                    id: 'collection-2',
                    name: 'Books',
                    description: null,
                    entries: [entryRow('entry-9', { 'column-1': 'Delta' })],
                })
                : publicDetails(),
        );
        const { fixture, host, router } = await renderAt('/c/collection-1');

        await openMobileSheet(fixture, host);
        typeInto(fixture, mobileTextFilter(host, 'Name'), 'dark');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);

        await router.navigateByUrl('/c/collection-2');
        await settle(fixture);

        expect(host.querySelector('.mobile-sheet')).toBeNull();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(cardHeadlines(host)).toEqual(['Delta']);
    });

    it('loads a shared collection read-only with its name, description, owner, and table', async () => {
        isWide.set(true);
        getPublicCollection.mockResolvedValue(publicDetails());
        const { fixture, host } = await renderAt('/c/collection-1');

        expect(ensureSignedIn).toHaveBeenCalledWith(
            'view this shared collection',
            '/c/collection-1',
        );
        expect(getPublicCollection).toHaveBeenCalledWith('collection-1');
        expect(host.querySelector('.reader-collection-name')?.textContent).toBe('Vinyls');
        expect(host.querySelector('.reader-description')?.textContent).toBe('Records I own');
        expect(host.querySelector('.reader-owner')?.textContent).toContain('by Ada');
        const ownerLink = host.querySelector<HTMLAnchorElement>('.reader-owner-link')!;
        expect(ownerLink.textContent?.trim()).toBe('Ada');
        expect(ownerLink.getAttribute('href')).toBe('/u/owner-1');
        expect(host.querySelector('.back-link')?.getAttribute('href')).toBe('/');

        const rows = Array.from(host.querySelectorAll('.collection-table tbody tr.entry-row'));
        expect(rows).toHaveLength(2);
        expect(visibleRowNames(host)).toEqual(['Dark Side', 'Wish You Were Here']);
        expect(Array.from(rows[0].querySelectorAll('td')).map((cell) => cell.textContent?.trim()))
            .toEqual(['Dark Side', 'M']);

        expect(host.querySelector('.edit-table-button')).toBeNull();
        expect(host.querySelector('.add-entry-button')).toBeNull();
        expect(host.querySelector('.collection-export-button')).toBeNull();
        expect(host.querySelector('.entry-open-button')).toBeNull();
        expect(host.querySelector('button')).not.toBeNull();

        rows[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).toBeNull();
        expect(host.querySelector('app-collection-definition-modal')).toBeNull();
    });

    it('renders read-only cards on phones with no controls or row form', async () => {
        isWide.set(false);
        getPublicCollection.mockResolvedValue(publicDetails());
        const { fixture, host } = await renderAt('/c/collection-1');

        const cards = Array.from(host.querySelectorAll<HTMLElement>('.entry-card'));
        expect(cards).toHaveLength(2);
        expect(cards.every((card) => card.tagName === 'DIV')).toBe(true);
        expect(host.querySelectorAll('.entry-card button')).toHaveLength(0);
        expect(cardHeadlines(host)).toEqual(['Dark Side', 'Wish You Were Here']);
        expect(host.querySelector('.entry-card-line .entry-card-label')?.textContent).toContain('Condition');

        cards[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        fixture.detectChanges();
        expect(host.querySelector('app-row-form')).toBeNull();
    });

    it('omits the owner line and shows the shared empty message when there is no owner or no entries', async () => {
        isWide.set(true);
        getPublicCollection.mockResolvedValue(publicDetails({
            ownerDisplayName: '',
            entries: [],
        }));
        const { host } = await renderAt('/c/collection-1');

        expect(host.querySelector('.reader-owner')).toBeNull();
        expect(host.querySelector('.collection-empty')?.textContent)
            .toContain('This collection has no entries.');
        expect(host.querySelector('.collection-table tbody tr.entry-row')).toBeNull();
    });

    it('sorts and filters entries with its own ephemeral state and chips across layouts', async () => {
        isWide.set(true);
        getPublicCollection.mockResolvedValue(publicDetails({
            entries: [
                entryRow('entry-1', { 'column-1': 'Dark Side', 'column-2': 'm' }),
                entryRow('entry-2', { 'column-1': 'dark moon', 'column-2': 'vg' }),
                entryRow('entry-3', { 'column-1': 'Wish', 'column-2': 'm' }),
                entryRow('entry-4', { 'column-1': 'Darker', 'column-2': 'm' }),
            ],
        }));
        const { fixture, host } = await renderAt('/c/collection-1');

        expect(visibleRowNames(host)).toEqual(['dark moon', 'Dark Side', 'Darker', 'Wish']);
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');

        headerSortButton(host, 'Name').click();
        fixture.detectChanges();
        expect(visibleRowNames(host)).toEqual(['Wish', 'Darker', 'Dark Side', 'dark moon']);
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

    it('resets sort and filters when the collection id changes or after leaving and returning', async () => {
        isWide.set(true);
        getPublicCollection.mockImplementation(async (collectionId) =>
            collectionId === 'collection-2'
                ? publicDetails({ id: 'collection-2', name: 'Books', description: null })
                : publicDetails(),
        );
        const { fixture, host, router } = await renderAt('/c/collection-1');

        typeInto(fixture, filterInput(host, 'Name'), 'dark');
        headerSortButton(host, 'Condition').click();
        fixture.detectChanges();
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);

        await router.navigateByUrl('/c/collection-2');
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenLastCalledWith(
            'view this shared collection',
            '/c/collection-2',
        );
        expect(host.querySelector('.reader-collection-name')?.textContent).toBe('Books');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');

        typeInto(fixture, filterInput(host, 'Name'), 'a');
        expect(host.querySelectorAll('.filter-chip')).toHaveLength(1);
        await router.navigateByUrl('/');
        await settle(fixture);
        await router.navigateByUrl('/c/collection-1');
        await settle(fixture);

        expect(host.querySelectorAll('.filter-chip')).toHaveLength(0);
        expect(filterInput(host, 'Name').value).toBe('');
        expect(headerAt(host, 0).getAttribute('aria-sort')).toBe('ascending');
    });

    it('renders the shared not-found page when the collection is not visible', async () => {
        getPublicCollection.mockResolvedValue(null);
        const { host } = await renderAt('/c/collection-1');

        expect(host.querySelector('app-not-found-page')).not.toBeNull();
        expect(host.querySelector('#not-found-title')?.textContent).toContain('Not found');
        expect(host.querySelector('.reader-collection-name')).toBeNull();
    });

    it('gates a signed-out visitor, keeps them signed out on cancel, and loads after signing in', async () => {
        ensureSignedIn
            .mockResolvedValueOnce('cancelled')
            .mockResolvedValueOnce('signed-in');
        getPublicCollection.mockResolvedValue(publicDetails());
        const { fixture, host } = await renderAt('/c/collection-1');

        expect(ensureSignedIn).toHaveBeenCalledWith(
            'view this shared collection',
            '/c/collection-1',
        );
        expect(getPublicCollection).not.toHaveBeenCalled();
        expect(host.querySelector('.reader-signed-out-message')?.textContent)
            .toBe('Sign in to view this shared collection.');
        expect(host.querySelector('.reader-collection-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.reader-sign-in-button')!.click();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(ensureSignedIn).toHaveBeenLastCalledWith(
            'view this shared collection',
            '/c/collection-1',
        );
        expect(getPublicCollection).toHaveBeenCalledWith('collection-1');
        expect(host.querySelector('.reader-collection-name')?.textContent).toBe('Vinyls');
    });

    it('keeps loading and does not fetch when the gate redirects to Google', async () => {
        ensureSignedIn.mockResolvedValueOnce('redirected');
        const { host } = await renderAt('/c/collection-1');

        expect(getPublicCollection).not.toHaveBeenCalled();
        expect(host.querySelector('.reader-loading')?.getAttribute('role')).toBe('status');
        expect(host.querySelector('.reader-error')).toBeNull();
        expect(host.querySelector('app-not-found-page')).toBeNull();
    });

    it('shows a quiet error and Retry re-gates and reloads', async () => {
        getPublicCollection
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(publicDetails());
        const { fixture, host } = await renderAt('/c/collection-1');

        const alert = host.querySelector('.reader-error-message');
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toBe('Could not load this shared collection.');
        expect(host.querySelector('.reader-collection-name')).toBeNull();

        host.querySelector<HTMLButtonElement>('.reader-retry-button')!.click();
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledTimes(2);
        expect(getPublicCollection).toHaveBeenCalledTimes(2);
        expect(host.querySelector('.reader-collection-name')?.textContent).toBe('Vinyls');
    });

    it('ignores a stale response for a previous collection id', async () => {
        let resolveFirst!: (value: PublicCollectionDetails | null) => void;
        let resolveSecond!: (value: PublicCollectionDetails | null) => void;
        getPublicCollection.mockImplementation((collectionId) =>
            new Promise<PublicCollectionDetails | null>((resolve) => {
                if (collectionId === 'collection-1') resolveFirst = resolve;
                else resolveSecond = resolve;
            }),
        );
        const { fixture, host, router } = await renderAt('/c/collection-1');
        expect(getPublicCollection).toHaveBeenCalledWith('collection-1');

        await router.navigateByUrl('/c/collection-2');
        await settle(fixture);
        expect(getPublicCollection).toHaveBeenCalledWith('collection-2');

        resolveSecond(publicDetails({ id: 'collection-2', name: 'Books', description: null }));
        await settle(fixture);
        expect(host.querySelector('.reader-collection-name')?.textContent).toBe('Books');

        resolveFirst(publicDetails({ id: 'collection-1', name: 'Vinyls' }));
        await settle(fixture);
        expect(host.querySelector('.reader-collection-name')?.textContent).toBe('Books');
    });
});
