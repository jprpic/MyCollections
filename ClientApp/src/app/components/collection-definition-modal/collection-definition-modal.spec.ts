import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Collection, Column, EntryRow } from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { SignInGateService } from '../../services/sign-in-gate.service';
import { buildAppUrl } from '../../utils/app-url.utils';
import { CollectionDefinitionModalComponent } from './collection-definition-modal';

function collection(overrides: Partial<Collection> = {}): Collection {
    return {
        id: 'collection-1',
        name: 'Vinyls',
        description: 'Records I own',
        visibility: 'private',
        bundleId: null,
        bundlePosition: null,
        createdAt: '2026-12-27T10:00:00.000Z',
        ...overrides,
    };
}

function column(
    id: string,
    label: string,
    dataType: Column['dataType'],
    position: number,
): Column {
    return {
        id,
        collectionId: 'collection-1',
        label,
        dataType,
        position,
        enumValues: null,
        createdAt: '2026-12-27T10:00:00.000Z',
    };
}

const nameColumn = column('column-1', 'Name', 'text', 1);
const yearColumn = column('column-2', 'Year', 'number', 2);
const priceColumn = column('column-3', 'Price', 'decimal', 3);
const defaultColumns = [nameColumn, yearColumn, priceColumn];

describe('CollectionDefinitionModalComponent', () => {
    let library: {
        updateCollection: ReturnType<typeof vi.fn>;
        deleteCollection: ReturnType<typeof vi.fn>;
        createColumn: ReturnType<typeof vi.fn>;
        updateColumn: ReturnType<typeof vi.fn>;
        deleteColumn: ReturnType<typeof vi.fn>;
        reorderColumn: ReturnType<typeof vi.fn>;
    };
    let ensureSignedIn: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        ensureSignedIn = vi.fn(async () => 'signed-in' as const);
        library = {
            updateCollection: vi.fn(async () => ({ status: 'saved', collection: collection() })),
            deleteCollection: vi.fn(async () => ({ status: 'deleted' })),
            createColumn: vi.fn(async () => ({
                status: 'created',
                column: column('column-new', 'New', 'text', 4),
            })),
            updateColumn: vi.fn(async () => ({ status: 'saved', column: yearColumn })),
            deleteColumn: vi.fn(async () => ({ status: 'deleted' })),
            reorderColumn: vi.fn(async () => ({
                status: 'reordered',
                columns: defaultColumns,
            })),
        };
        await TestBed.configureTestingModule({
            imports: [CollectionDefinitionModalComponent],
            providers: [
                { provide: LibraryService, useValue: library },
                { provide: SignInGateService, useValue: { ensureSignedIn } },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        Reflect.deleteProperty(navigator, 'clipboard');
    });

    async function renderModal(options: {
        details?: Collection;
        columns?: Column[];
        entries?: EntryRow[];
    } = {}): Promise<{
        fixture: ComponentFixture<CollectionDefinitionModalComponent>;
        host: HTMLElement;
        changed: ReturnType<typeof vi.fn>;
        deleted: ReturnType<typeof vi.fn>;
        closed: ReturnType<typeof vi.fn>;
    }> {
        const fixture = TestBed.createComponent(CollectionDefinitionModalComponent);
        fixture.componentRef.setInput('collection', options.details ?? collection());
        fixture.componentRef.setInput('columns', options.columns ?? defaultColumns);
        fixture.componentRef.setInput('entries', options.entries ?? []);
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

    async function settle(fixture: ComponentFixture<CollectionDefinitionModalComponent>): Promise<void> {
        await fixture.whenStable();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    function typeInto(
        fixture: ComponentFixture<CollectionDefinitionModalComponent>,
        element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
        value: string,
    ): void {
        element.value = value;
        element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input'));
        fixture.detectChanges();
    }

    function submitDetails(
        fixture: ComponentFixture<CollectionDefinitionModalComponent>,
        host: HTMLElement,
    ): void {
        host.querySelector('.collection-details-form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
    }

    function submitColumnForm(
        fixture: ComponentFixture<CollectionDefinitionModalComponent>,
        host: HTMLElement,
    ): void {
        host.querySelector('app-column-form form')!
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
    }

    function columnRows(host: HTMLElement): HTMLElement[] {
        return Array.from(host.querySelectorAll<HTMLElement>('.column-row'));
    }

    it('renders the dialog with prefilled collection details and ordered column rows', async () => {
        const { host } = await renderModal();

        const dialog = host.querySelector('[role="dialog"]')!;
        expect(dialog.getAttribute('aria-modal')).toBe('true');
        expect(host.querySelector('#definition-title')?.textContent).toContain('Edit collection');
        expect(host.querySelector<HTMLInputElement>('#definition-name')!.value).toBe('Vinyls');
        expect(host.querySelector<HTMLTextAreaElement>('#definition-description')!.value)
            .toBe('Records I own');

        const rows = columnRows(host);
        expect(rows).toHaveLength(3);
        expect(rows.map((row) => row.querySelector('.column-order')?.textContent?.trim()))
            .toEqual(['1', '2', '3']);
        expect(rows.map((row) => row.querySelector('.column-open-button')?.textContent?.trim()))
            .toEqual(['Name', 'Year', 'Price']);
        expect(rows.map((row) => row.querySelector('.column-type')?.textContent?.trim()))
            .toEqual(['Text', 'Number', 'Decimal']);
    });

    it('saves collection details with a trimmed name and null for a blank description', async () => {
        const { fixture, host, changed } = await renderModal();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#definition-name')!, '  Records  ');
        typeInto(fixture, host.querySelector<HTMLTextAreaElement>('#definition-description')!, '   ');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(library.updateCollection).toHaveBeenCalledWith('collection-1', {
            name: 'Records',
            description: null,
            visibility: 'private',
        });
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('shows an inline error and writes nothing when the collection name is blank', async () => {
        const { fixture, host, changed } = await renderModal();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#definition-name')!, '   ');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(library.updateCollection).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
        expect(host.querySelector('#definition-name-error')?.textContent)
            .toBe('Give the collection a name.');
    });

    it('initializes the visibility select and saves the chosen visibility', async () => {
        const { fixture, host, changed } = await renderModal();
        const select = host.querySelector<HTMLSelectElement>('#definition-visibility')!;

        expect(select.value).toBe('private');
        typeInto(fixture, select, 'public');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledWith('make this collection public');
        expect(library.updateCollection).toHaveBeenCalledWith('collection-1', {
            name: 'Vinyls',
            description: 'Records I own',
            visibility: 'public',
        });
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('does not gate a signed-in public collection saved back to private', async () => {
        const { fixture, host } = await renderModal({
            details: collection({ visibility: 'public' }),
        });
        const select = host.querySelector<HTMLSelectElement>('#definition-visibility')!;

        expect(select.value).toBe('public');
        typeInto(fixture, select, 'private');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).not.toHaveBeenCalled();
        expect(library.updateCollection).toHaveBeenCalledWith('collection-1', {
            name: 'Vinyls',
            description: 'Records I own',
            visibility: 'private',
        });
    });

    it('keeps the modal open with drafts and writes nothing when the gate is cancelled', async () => {
        ensureSignedIn.mockResolvedValueOnce('cancelled');
        const { fixture, host, changed } = await renderModal();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#definition-name')!, 'Records');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#definition-visibility')!, 'public');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledWith('make this collection public');
        expect(library.updateCollection).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
        expect(host.querySelector<HTMLInputElement>('#definition-name')!.value).toBe('Records');
        expect(host.querySelector<HTMLSelectElement>('#definition-visibility')!.value).toBe('public');
        expect(host.querySelector('.definition-error')).toBeNull();
    });

    it('writes nothing in place when the gate redirects to Google', async () => {
        ensureSignedIn.mockResolvedValueOnce('redirected');
        const { fixture, host, changed } = await renderModal();

        typeInto(fixture, host.querySelector<HTMLSelectElement>('#definition-visibility')!, 'public');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).toHaveBeenCalledWith('make this collection public');
        expect(library.updateCollection).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
    });

    it('shows the name error without gating or writing when the name is blank and Public is selected', async () => {
        const { fixture, host, changed } = await renderModal();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#definition-name')!, '   ');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#definition-visibility')!, 'public');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(ensureSignedIn).not.toHaveBeenCalled();
        expect(library.updateCollection).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
        expect(host.querySelector('#definition-name-error')?.textContent)
            .toBe('Give the collection a name.');
    });

    it('renders the share-link panel only when the saved collection is public', async () => {
        const privateRender = await renderModal();
        expect(privateRender.host.querySelector('.share-link-panel')).toBeNull();

        const publicRender = await renderModal({
            details: collection({ visibility: 'public' }),
        });
        const input = publicRender.host.querySelector<HTMLInputElement>('#definition-share-link')!;
        expect(input.value).toBe(buildAppUrl('/c/collection-1'));
        expect(input.value.endsWith('/c/collection-1')).toBe(true);
        expect(input.readOnly).toBe(true);
    });

    it('copies the share link to the clipboard and shows Copied', async () => {
        const writeText = vi.fn(async (_text: string) => undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });
        const { fixture, host } = await renderModal({
            details: collection({ visibility: 'public' }),
        });
        const button = host.querySelector<HTMLButtonElement>('.copy-link-button')!;

        expect(button.textContent?.trim()).toBe('Copy link');
        button.click();
        await settle(fixture);

        expect(writeText).toHaveBeenCalledWith(buildAppUrl('/c/collection-1'));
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
        const { fixture, host } = await renderModal({
            details: collection({ visibility: 'public' }),
        });

        host.querySelector<HTMLButtonElement>('.copy-link-button')!.click();
        await settle(fixture);

        const alert = host.querySelector('.copy-error');
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toContain('Could not copy the link.');
        const input = host.querySelector<HTMLInputElement>('#definition-share-link')!;
        expect(input.value).toBe(buildAppUrl('/c/collection-1'));
        expect(input.readOnly).toBe(true);
        expect(host.querySelector<HTMLButtonElement>('.copy-link-button')?.textContent?.trim())
            .toBe('Copy link');
    });

    it('opens the prefilled column form with a read-only type and returns to the list with the back arrow', async () => {
        const { fixture, host } = await renderModal();

        columnRows(host)[1].querySelector<HTMLButtonElement>('.column-open-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('app-column-form')).not.toBeNull();
        expect(host.querySelector('h3')?.textContent).toContain('Edit column');
        expect(host.querySelector<HTMLInputElement>('#column-form-label')!.value).toBe('Year');
        expect(host.querySelector('#column-form-type')).toBeNull();
        expect(host.querySelector('.readonly-type-value')?.textContent).toContain('Number');
        expect(host.querySelector('.type-hint')?.textContent).toContain(
            "The data type can't be changed. Delete this column and add a new one to change its type.",
        );

        host.querySelector<HTMLButtonElement>('.back-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('app-column-form')).toBeNull();
        expect(columnRows(host)).toHaveLength(3);
    });

    it('opens a blank column form with six type options from Add column and creates the column', async () => {
        const { fixture, host, changed } = await renderModal();

        host.querySelector<HTMLButtonElement>('.add-column-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('h3')?.textContent).toContain('Add column');
        const select = host.querySelector<HTMLSelectElement>('#column-form-type')!;
        expect(Array.from(select.options).map((option) => option.value))
            .toEqual(['text', 'number', 'decimal', 'enum', 'date', 'bool']);
        expect(host.querySelector<HTMLInputElement>('#column-form-label')!.value).toBe('');

        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, 'Released');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#column-form-type')!, 'date');
        submitColumnForm(fixture, host);
        await settle(fixture);

        expect(library.createColumn).toHaveBeenCalledWith('collection-1', {
            label: 'Released',
            dataType: 'date',
        });
        expect(changed).toHaveBeenCalledTimes(1);
        expect(host.querySelector('app-column-form')).toBeNull();
        expect(columnRows(host)).toHaveLength(3);
    });

    it('updates a column label through updateColumn and returns to the list', async () => {
        const { fixture, host, changed } = await renderModal();

        columnRows(host)[1].querySelector<HTMLButtonElement>('.column-open-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, 'Released');
        submitColumnForm(fixture, host);
        await settle(fixture);

        expect(library.updateColumn).toHaveBeenCalledWith('column-2', { label: 'Released' });
        expect(library.createColumn).not.toHaveBeenCalled();
        expect(changed).toHaveBeenCalledTimes(1);
        expect(host.querySelector('app-column-form')).toBeNull();
    });

    it('shows an inline error and calls nothing when a column label is blank', async () => {
        const { fixture, host, changed } = await renderModal();

        host.querySelector<HTMLButtonElement>('.add-column-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, '   ');
        submitColumnForm(fixture, host);
        await settle(fixture);

        expect(library.createColumn).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
        expect(host.querySelector('#column-form-label-error')?.textContent)
            .toBe('Give the column a label.');
        expect(host.querySelector('app-column-form')).not.toBeNull();
    });

    it('reorders columns with the arrows and disables arrows at the boundaries', async () => {
        const { fixture, host, changed } = await renderModal();
        const rows = columnRows(host);

        expect(rows[0].querySelector<HTMLButtonElement>('.column-up-button')!.disabled).toBe(true);
        expect(rows[0].querySelector<HTMLButtonElement>('.column-down-button')!.disabled).toBe(false);
        expect(rows[1].querySelector<HTMLButtonElement>('.column-up-button')!.disabled).toBe(false);
        expect(rows[1].querySelector<HTMLButtonElement>('.column-down-button')!.disabled).toBe(false);
        expect(rows[2].querySelector<HTMLButtonElement>('.column-up-button')!.disabled).toBe(false);
        expect(rows[2].querySelector<HTMLButtonElement>('.column-down-button')!.disabled).toBe(true);

        rows[0].querySelector<HTMLButtonElement>('.column-down-button')!.click();
        await settle(fixture);

        expect(library.reorderColumn).toHaveBeenCalledWith('column-1', 'down');
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('emits nothing when a reorder comes back unchanged', async () => {
        library.reorderColumn.mockResolvedValueOnce({ status: 'unchanged', columns: defaultColumns });
        const { fixture, host, changed } = await renderModal();

        columnRows(host)[0].querySelector<HTMLButtonElement>('.column-down-button')!.click();
        await settle(fixture);

        expect(library.reorderColumn).toHaveBeenCalledWith('column-1', 'down');
        expect(changed).not.toHaveBeenCalled();
    });

    it('confirms deletion of a column and removes it only on confirmation', async () => {
        const { fixture, host, changed } = await renderModal();

        const yearRow = columnRows(host)[1];
        yearRow.querySelector<HTMLButtonElement>('.column-delete-button')!.click();
        fixture.detectChanges();

        const confirmation = host.querySelector('.column-delete-confirm')!;
        expect(confirmation.textContent).toContain('Delete column "Year"? Its values will be removed.');
        expect(library.deleteColumn).not.toHaveBeenCalled();

        host.querySelector<HTMLButtonElement>('.keep-column-button')!.click();
        fixture.detectChanges();
        expect(library.deleteColumn).not.toHaveBeenCalled();
        expect(host.querySelector('.column-delete-confirm')).toBeNull();

        columnRows(host)[1].querySelector<HTMLButtonElement>('.column-delete-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.confirm-delete-column-button')!.click();
        await settle(fixture);

        expect(library.deleteColumn).toHaveBeenCalledWith('column-2');
        expect(changed).toHaveBeenCalledTimes(1);
        expect(host.querySelector('.column-delete-confirm')).toBeNull();
    });

    it('hides the delete control when only one column remains', async () => {
        const { host } = await renderModal({ columns: [nameColumn] });

        expect(columnRows(host)).toHaveLength(1);
        expect(host.querySelector('.column-delete-button')).toBeNull();
    });

    it('confirms collection deletion with an entries warning and emits deleted', async () => {
        const { fixture, host, deleted } = await renderModal();

        host.querySelector<HTMLButtonElement>('.delete-collection-button')!.click();
        fixture.detectChanges();

        const confirmation = host.querySelector('.collection-delete-confirm')!;
        expect(confirmation.textContent).toContain(
            'Delete this collection? Its entries and columns will be deleted too.',
        );
        expect(library.deleteCollection).not.toHaveBeenCalled();

        host.querySelector<HTMLButtonElement>('.keep-collection-button')!.click();
        fixture.detectChanges();
        expect(library.deleteCollection).not.toHaveBeenCalled();
        expect(host.querySelector('.collection-delete-confirm')).toBeNull();

        host.querySelector<HTMLButtonElement>('.delete-collection-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.confirm-delete-collection-button')!.click();
        await settle(fixture);

        expect(library.deleteCollection).toHaveBeenCalledWith('collection-1');
        expect(deleted).toHaveBeenCalledTimes(1);
    });

    it('backs out of the column form and closes the modal on Escape', async () => {
        const { fixture, host, closed } = await renderModal();

        host.querySelector<HTMLButtonElement>('.add-column-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('app-column-form')).not.toBeNull();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(host.querySelector('app-column-form')).toBeNull();
        expect(closed).not.toHaveBeenCalled();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it('dismisses an open confirmation before closing on Escape', async () => {
        const { fixture, host, closed } = await renderModal();

        host.querySelector<HTMLButtonElement>('.delete-collection-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.collection-delete-confirm')).not.toBeNull();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(host.querySelector('.collection-delete-confirm')).toBeNull();
        expect(closed).not.toHaveBeenCalled();
    });

    it('emits closed from the Close button', async () => {
        const { host, closed } = await renderModal();

        host.querySelector<HTMLButtonElement>('.close-button')!.click();

        expect(closed).toHaveBeenCalledTimes(1);
    });

    it('keeps the modal open with a quiet error when saving details or a column fails', async () => {
        library.updateCollection.mockRejectedValueOnce(new Error('storage failed'));
        const { fixture, host, changed } = await renderModal();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#definition-name')!, 'Records');
        submitDetails(fixture, host);
        await settle(fixture);

        expect(host.querySelector('.definition-error')?.textContent).toContain('Could not save');
        expect(changed).not.toHaveBeenCalled();
        expect(host.querySelector('[role="dialog"]')).not.toBeNull();

        library.createColumn.mockRejectedValueOnce(new Error('storage failed'));
        host.querySelector<HTMLButtonElement>('.add-column-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, 'Released');
        submitColumnForm(fixture, host);
        await settle(fixture);

        expect(host.querySelector('app-column-form')).not.toBeNull();
        expect(host.querySelector('app-column-form .form-error')?.textContent)
            .toContain('Could not save this column.');
        expect(changed).not.toHaveBeenCalled();
    });

    it('keeps the column form open with a limit message when the column cap is reached', async () => {
        library.createColumn.mockResolvedValueOnce({
            status: 'limit-reached',
            limit: 'max_columns_per_collection',
            max: 3,
        });
        const { fixture, host, changed } = await renderModal();

        host.querySelector<HTMLButtonElement>('.add-column-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, 'Released');
        submitColumnForm(fixture, host);
        await settle(fixture);

        expect(host.querySelector('app-column-form')).not.toBeNull();
        expect(host.querySelector('app-column-form .form-error')?.textContent)
            .toContain('at most 3 columns');
        expect(changed).not.toHaveBeenCalled();
    });

    it('clears an open column delete confirmation when a column form is opened and closed', async () => {
        const { fixture, host } = await renderModal();

        columnRows(host)[1].querySelector<HTMLButtonElement>('.column-delete-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.column-delete-confirm')).not.toBeNull();

        columnRows(host)[0].querySelector<HTMLButtonElement>('.column-open-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.back-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('.column-delete-confirm')).toBeNull();
    });

    const conditionColumn: Column = {
        ...column('column-4', 'Condition', 'enum', 4),
        enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
    };

    function entryRow(id: string, values: EntryRow['values']): EntryRow {
        return {
            entry: { id, collectionId: 'collection-1', createdAt: '2026-12-27T10:05:00.000Z' },
            values,
        };
    }

    function enumValueRows(host: HTMLElement): HTMLElement[] {
        return Array.from(host.querySelectorAll<HTMLElement>('.value-row'));
    }

    function enumValueInputs(host: HTMLElement): HTMLInputElement[] {
        return Array.from(host.querySelectorAll<HTMLInputElement>('.value-label-input'));
    }

    it('shows Choices in the column list and passes entries into the values editor', async () => {
        const { fixture, host } = await renderModal({
            columns: [...defaultColumns, conditionColumn],
            entries: [
                entryRow('entry-1', { 'column-4': 'm' }),
                entryRow('entry-2', { 'column-4': 'm' }),
            ],
        });

        expect(columnRows(host)[3].querySelector('.column-type')?.textContent?.trim())
            .toBe('Choices');

        columnRows(host)[3].querySelector<HTMLButtonElement>('.column-open-button')!.click();
        fixture.detectChanges();

        expect(host.querySelector('.readonly-type-value')?.textContent).toContain('Choices');
        expect(enumValueInputs(host).map((input) => input.value)).toEqual(['M', 'VG']);

        enumValueRows(host)[0].querySelector<HTMLButtonElement>('.value-delete-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.value-delete-confirm')?.textContent).toContain(
            'Delete value "M"? 2 entries use it. Their cells will be cleared when you save.',
        );
    });

    it('saves an enum edit through updateColumn with the whole enum values array preserving ids', async () => {
        const { fixture, host, changed } = await renderModal({
            columns: [...defaultColumns, conditionColumn],
        });

        columnRows(host)[3].querySelector<HTMLButtonElement>('.column-open-button')!.click();
        fixture.detectChanges();

        typeInto(fixture, enumValueInputs(host)[1], 'Very Good');
        enumValueRows(host)[1].querySelector<HTMLButtonElement>('.value-up-button')!.click();
        fixture.detectChanges();
        submitColumnForm(fixture, host);
        await settle(fixture);

        expect(library.updateColumn).toHaveBeenCalledWith('column-4', {
            label: 'Condition',
            enumValues: [
                { id: 'vg', label: 'Very Good' },
                { id: 'm', label: 'M' },
            ],
        });
        expect(changed).toHaveBeenCalledTimes(1);
        expect(host.querySelector('app-column-form')).toBeNull();
    });

    it('creates an enum column with the values from the editor', async () => {
        const { fixture, host, changed } = await renderModal();

        host.querySelector<HTMLButtonElement>('.add-column-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, 'Condition');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#column-form-type')!, 'enum');
        host.querySelector<HTMLButtonElement>('.add-value-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.add-value-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, enumValueInputs(host)[0], ' M ');
        typeInto(fixture, enumValueInputs(host)[1], ' VG ');
        submitColumnForm(fixture, host);
        await settle(fixture);

        expect(library.createColumn).toHaveBeenCalledWith('collection-1', {
            label: 'Condition',
            dataType: 'enum',
            enumValues: [
                { id: expect.any(String), label: 'M' },
                { id: expect.any(String), label: 'VG' },
            ],
        });
        const values = library.createColumn.mock.calls[0][1].enumValues;
        expect(values[0].id).toBeTruthy();
        expect(values[0].id).not.toBe(values[1].id);
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('dismisses a value delete confirmation with Escape before backing out of the column form', async () => {
        const { fixture, host, closed } = await renderModal({
            columns: [...defaultColumns, conditionColumn],
        });

        columnRows(host)[3].querySelector<HTMLButtonElement>('.column-open-button')!.click();
        fixture.detectChanges();
        enumValueRows(host)[0].querySelector<HTMLButtonElement>('.value-delete-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.value-delete-confirm')).not.toBeNull();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(host.querySelector('.value-delete-confirm')).toBeNull();
        expect(host.querySelector('app-column-form')).not.toBeNull();
        expect(closed).not.toHaveBeenCalled();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(host.querySelector('app-column-form')).toBeNull();
        expect(closed).not.toHaveBeenCalled();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it('keeps the enum form open with a quiet error when updateColumn rejects', async () => {
        library.updateColumn.mockRejectedValueOnce(new Error('storage failed'));
        const { fixture, host, changed } = await renderModal({
            columns: [...defaultColumns, conditionColumn],
        });

        columnRows(host)[3].querySelector<HTMLButtonElement>('.column-open-button')!.click();
        fixture.detectChanges();
        submitColumnForm(fixture, host);
        await settle(fixture);

        expect(host.querySelector('app-column-form')).not.toBeNull();
        expect(host.querySelector('app-column-form .form-error')?.textContent)
            .toContain('Could not save this column.');
        expect(changed).not.toHaveBeenCalled();
    });
});
