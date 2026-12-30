import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Column, EntryRow } from '../../models/library.model';
import { ColumnFormComponent } from './column-form';

function column(overrides: Partial<Column> = {}): Column {
    return {
        id: 'column-1',
        collectionId: 'collection-1',
        label: 'Year',
        dataType: 'number',
        position: 2,
        enumValues: null,
        createdAt: '2026-12-27T10:00:00.000Z',
        ...overrides,
    };
}

describe('ColumnFormComponent', () => {
    beforeEach(async () => {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [ColumnFormComponent],
        }).compileComponents();
    });

    async function renderForm(options: {
        column?: Column | null;
        entries?: EntryRow[];
        busy?: boolean;
        errorMessage?: string;
    } = {}): Promise<{
        fixture: ComponentFixture<ColumnFormComponent>;
        host: HTMLElement;
        saved: ReturnType<typeof vi.fn>;
        back: ReturnType<typeof vi.fn>;
    }> {
        const fixture = TestBed.createComponent(ColumnFormComponent);
        fixture.componentRef.setInput('column', options.column ?? null);
        fixture.componentRef.setInput('entries', options.entries ?? []);
        fixture.componentRef.setInput('busy', options.busy ?? false);
        fixture.componentRef.setInput('errorMessage', options.errorMessage ?? '');
        const saved = vi.fn();
        const back = vi.fn();
        fixture.componentInstance.saved.subscribe(saved);
        fixture.componentInstance.back.subscribe(back);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        return { fixture, host: fixture.nativeElement as HTMLElement, saved, back };
    }

    function typeInto(
        fixture: ComponentFixture<ColumnFormComponent>,
        element: HTMLInputElement | HTMLSelectElement,
        value: string,
    ): void {
        element.value = value;
        element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input'));
        fixture.detectChanges();
    }

    function submit(fixture: ComponentFixture<ColumnFormComponent>, host: HTMLElement): void {
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();
    }

    it('renders a blank create form with a focused label, six type options, and a back button', async () => {
        const { host } = await renderForm();

        expect(host.querySelector('h3')?.textContent).toContain('Add column');
        const backButton = host.querySelector<HTMLButtonElement>('.back-button')!;
        expect(backButton.getAttribute('aria-label')).toBe('Back to columns');
        const labelInput = host.querySelector<HTMLInputElement>('#column-form-label')!;
        expect(labelInput.value).toBe('');
        expect(document.activeElement).toBe(labelInput);
        expect(host.querySelector('.values-editor')).toBeNull();

        const select = host.querySelector<HTMLSelectElement>('#column-form-type')!;
        expect(select.tagName).toBe('SELECT');
        expect(Array.from(select.options).map((option) => option.value))
            .toEqual(['text', 'number', 'decimal', 'enum', 'date', 'bool']);
        expect(Array.from(select.options).map((option) => option.textContent?.trim()))
            .toEqual(['Text', 'Number', 'Decimal', 'Choices', 'Date', 'Yes/No']);
    });

    it('emits the trimmed label and chosen type on a valid create save', async () => {
        const { fixture, host, saved } = await renderForm();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, '  Year  ');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#column-form-type')!, 'number');
        submit(fixture, host);

        expect(saved).toHaveBeenCalledTimes(1);
        expect(saved).toHaveBeenCalledWith({
            label: 'Year',
            dataType: 'number',
            enumValues: null,
        });
    });

    it('capitalizes the first letter of a typed column label', async () => {
        const { fixture, host, saved } = await renderForm();

        const labelInput = host.querySelector<HTMLInputElement>('#column-form-label')!;
        typeInto(fixture, labelInput, 'year');
        expect(labelInput.value).toBe('Year');

        submit(fixture, host);
        expect(saved).toHaveBeenCalledWith({
            label: 'Year',
            dataType: 'text',
            enumValues: null,
        });
    });

    it('shows an inline message and emits nothing when the label is blank', async () => {
        const { fixture, host, saved } = await renderForm();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, '   ');
        submit(fixture, host);

        expect(saved).not.toHaveBeenCalled();
        expect(host.querySelector('#column-form-label-error')?.textContent)
            .toBe('Give the column a label.');
        expect(host.querySelector<HTMLInputElement>('#column-form-label')!.getAttribute('aria-invalid'))
            .toBe('true');
    });

    it('prefills an edit form with a read-only type and delete-and-re-add hint instead of a select', async () => {
        const { fixture, host, saved } = await renderForm({ column: column() });

        expect(host.querySelector('h3')?.textContent).toContain('Edit column');
        expect(host.querySelector<HTMLInputElement>('#column-form-label')!.value).toBe('Year');
        expect(host.querySelector('#column-form-type')).toBeNull();
        expect(host.querySelector('.readonly-type-value')?.textContent).toContain('Number');
        expect(host.querySelector('.type-hint')?.textContent).toContain(
            "The data type can't be changed. Delete this column and add a new one to change its type.",
        );

        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, 'Released');
        submit(fixture, host);
        expect(saved).toHaveBeenCalledWith({
            label: 'Released',
            dataType: 'number',
            enumValues: null,
        });
    });

    it('does not focus any input when opening an edit form', async () => {
        const { host } = await renderForm({ column: column() });

        expect(document.activeElement).not.toBe(host.querySelector('#column-form-label'));
        expect(host.contains(document.activeElement)).toBe(false);
    });

    it('emits back from the back arrow and ignores it while busy', async () => {
        const { host, back } = await renderForm();
        host.querySelector<HTMLButtonElement>('.back-button')!.click();
        expect(back).toHaveBeenCalledTimes(1);

        const busyRender = await renderForm({ busy: true });
        const busyBack = busyRender.host.querySelector<HTMLButtonElement>('.back-button')!;
        expect(busyBack.disabled).toBe(true);
        busyBack.click();
        expect(busyRender.back).not.toHaveBeenCalled();
    });

    it('disables saving while busy and shows the supplied error message', async () => {
        const { fixture, host, saved } = await renderForm({
            busy: true,
            errorMessage: 'Could not save this column.',
        });

        expect(host.querySelector<HTMLButtonElement>('.save-button')!.disabled).toBe(true);
        expect(host.querySelector('.form-error')?.textContent).toContain('Could not save this column.');
        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, 'Year');
        submit(fixture, host);
        expect(saved).not.toHaveBeenCalled();
    });

    function enumColumn(overrides: Partial<Column> = {}): Column {
        return column({
            id: 'column-condition',
            label: 'Condition',
            dataType: 'enum',
            position: 3,
            enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
            ...overrides,
        });
    }

    function entryRow(id: string, values: EntryRow['values']): EntryRow {
        return {
            entry: { id, collectionId: 'collection-1', createdAt: '2026-12-27T10:05:00.000Z' },
            values,
        };
    }

    function valueRows(host: HTMLElement): HTMLElement[] {
        return Array.from(host.querySelectorAll<HTMLElement>('.value-row'));
    }

    function valueInputs(host: HTMLElement): HTMLInputElement[] {
        return Array.from(host.querySelectorAll<HTMLInputElement>('.value-label-input'));
    }

    it('shows the values editor when Enum is chosen and appends blank rows with Add value', async () => {
        const { fixture, host } = await renderForm();

        typeInto(fixture, host.querySelector<HTMLSelectElement>('#column-form-type')!, 'enum');
        expect(host.querySelector('.values-editor')).not.toBeNull();
        expect(valueRows(host)).toHaveLength(0);

        host.querySelector<HTMLButtonElement>('.add-value-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.add-value-button')!.click();
        fixture.detectChanges();

        expect(valueRows(host)).toHaveLength(2);
        const inputs = valueInputs(host);
        expect(inputs.map((input) => input.value)).toEqual(['', '']);
        expect(inputs.map((input) => input.getAttribute('aria-label')))
            .toEqual(['Value 1 label', 'Value 2 label']);
        expect(valueRows(host).map((row) => row.querySelector('.value-order')?.textContent?.trim()))
            .toEqual(['1', '2']);

        typeInto(fixture, host.querySelector<HTMLSelectElement>('#column-form-type')!, 'text');
        expect(host.querySelector('.values-editor')).toBeNull();
    });

    it('emits trimmed enum labels with generated ids in order on a valid create save', async () => {
        const { fixture, host, saved } = await renderForm();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, '  Condition  ');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#column-form-type')!, 'enum');
        host.querySelector<HTMLButtonElement>('.add-value-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.add-value-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, valueInputs(host)[0], '  M  ');
        typeInto(fixture, valueInputs(host)[1], ' VG ');

        submit(fixture, host);

        expect(saved).toHaveBeenCalledTimes(1);
        const emitted = saved.mock.calls[0][0];
        expect(emitted.label).toBe('Condition');
        expect(emitted.dataType).toBe('enum');
        expect(emitted.enumValues).toEqual([
            { id: expect.any(String), label: 'M' },
            { id: expect.any(String), label: 'VG' },
        ]);
        expect(emitted.enumValues[0].id).toBeTruthy();
        expect(emitted.enumValues[0].id).not.toBe(emitted.enumValues[1].id);
    });

    it('rejects a blank enum value label inline and emits nothing', async () => {
        const { fixture, host, saved } = await renderForm();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, 'Condition');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#column-form-type')!, 'enum');
        host.querySelector<HTMLButtonElement>('.add-value-button')!.click();
        fixture.detectChanges();
        typeInto(fixture, valueInputs(host)[0], '   ');
        submit(fixture, host);

        expect(saved).not.toHaveBeenCalled();
        expect(host.querySelector('#column-form-values-error')?.textContent)
            .toBe('Give each value a label.');
        expect(valueInputs(host)[0].getAttribute('aria-invalid')).toBe('true');
    });

    it('prefills an enum edit form with a read-only type and ordered values, keeping ids on rename', async () => {
        const { fixture, host, saved } = await renderForm({ column: enumColumn() });

        expect(host.querySelector('h3')?.textContent).toContain('Edit column');
        expect(host.querySelector('#column-form-type')).toBeNull();
        expect(host.querySelector('.readonly-type-value')?.textContent).toContain('Choices');
        expect(valueInputs(host).map((input) => input.value)).toEqual(['M', 'VG']);
        expect(valueInputs(host).map((input) => input.getAttribute('aria-label')))
            .toEqual(['Value 1 label', 'Value 2 label']);

        typeInto(fixture, valueInputs(host)[0], '  Mint  ');
        submit(fixture, host);

        expect(saved).toHaveBeenCalledTimes(1);
        expect(saved).toHaveBeenCalledWith({
            label: 'Condition',
            dataType: 'enum',
            enumValues: [
                { id: 'm', label: 'Mint' },
                { id: 'vg', label: 'VG' },
            ],
        });
    });

    it('reorders enum values with arrows, disables arrows at boundaries, and keeps ids', async () => {
        const { fixture, host, saved } = await renderForm({
            column: enumColumn({
                enumValues: [
                    { id: 'm', label: 'M' },
                    { id: 'vg', label: 'VG' },
                    { id: 'g', label: 'G' },
                ],
            }),
        });

        const initialRows = valueRows(host);
        expect(initialRows[0].querySelector<HTMLButtonElement>('.value-up-button')!.disabled)
            .toBe(true);
        expect(initialRows[0].querySelector<HTMLButtonElement>('.value-down-button')!.disabled)
            .toBe(false);
        expect(initialRows[2].querySelector<HTMLButtonElement>('.value-down-button')!.disabled)
            .toBe(true);

        initialRows[0].querySelector<HTMLButtonElement>('.value-down-button')!.click();
        fixture.detectChanges();

        expect(valueInputs(host).map((input) => input.value)).toEqual(['VG', 'M', 'G']);
        expect(valueRows(host)[0].querySelector<HTMLButtonElement>('.value-up-button')!.disabled)
            .toBe(true);
        expect(valueRows(host)[2].querySelector<HTMLButtonElement>('.value-down-button')!.disabled)
            .toBe(true);

        submit(fixture, host);
        expect(saved).toHaveBeenCalledWith({
            label: 'Condition',
            dataType: 'enum',
            enumValues: [
                { id: 'vg', label: 'VG' },
                { id: 'm', label: 'M' },
                { id: 'g', label: 'G' },
            ],
        });
    });

    it('confirms enum value deletion with the affected-entry count and removes the draft only on confirm', async () => {
        const { fixture, host, saved } = await renderForm({
            column: enumColumn(),
            entries: [
                entryRow('entry-1', { 'column-condition': 'm' }),
                entryRow('entry-2', { 'column-condition': 'm' }),
                entryRow('entry-3', { 'column-condition': 'vg' }),
            ],
        });

        valueRows(host)[0].querySelector<HTMLButtonElement>('.value-delete-button')!.click();
        fixture.detectChanges();

        const confirmation = host.querySelector('.value-delete-confirm')!;
        expect(confirmation.textContent).toContain(
            'Delete value "M"? 2 entries use it. Their cells will be cleared when you save.',
        );

        host.querySelector<HTMLButtonElement>('.keep-value-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.value-delete-confirm')).toBeNull();
        expect(valueInputs(host)).toHaveLength(2);

        valueRows(host)[0].querySelector<HTMLButtonElement>('.value-delete-button')!.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>('.confirm-delete-value-button')!.click();
        fixture.detectChanges();

        expect(valueInputs(host).map((input) => input.value)).toEqual(['VG']);
        expect(host.querySelector('.value-delete-confirm')).toBeNull();

        submit(fixture, host);
        expect(saved).toHaveBeenCalledWith({
            label: 'Condition',
            dataType: 'enum',
            enumValues: [{ id: 'vg', label: 'VG' }],
        });
    });

    it('uses singular wording for one affected entry and blank wording for an unlabelled new value', async () => {
        const editing = await renderForm({
            column: enumColumn(),
            entries: [entryRow('entry-1', { 'column-condition': 'vg' })],
        });

        valueRows(editing.host)[1].querySelector<HTMLButtonElement>('.value-delete-button')!.click();
        editing.fixture.detectChanges();
        expect(editing.host.querySelector('.value-delete-confirm')?.textContent).toContain(
            'Delete value "VG"? 1 entry uses it. Its cell will be cleared when you save.',
        );

        const creating = await renderForm();
        typeInto(
            creating.fixture,
            creating.host.querySelector<HTMLInputElement>('#column-form-label')!,
            'Condition',
        );
        typeInto(
            creating.fixture,
            creating.host.querySelector<HTMLSelectElement>('#column-form-type')!,
            'enum',
        );
        creating.host.querySelector<HTMLButtonElement>('.add-value-button')!.click();
        creating.fixture.detectChanges();

        valueRows(creating.host)[0]
            .querySelector<HTMLButtonElement>('.value-delete-button')!.click();
        creating.fixture.detectChanges();
        expect(creating.host.querySelector('.value-delete-confirm')?.textContent).toContain(
            'Delete this value? No entries use it.',
        );
    });

    it('shows no values editor when editing a non-enum column', async () => {
        const { host } = await renderForm({ column: column() });
        expect(host.querySelector('.values-editor')).toBeNull();
    });

    it('exposes dismissConfirmation for an open value delete confirmation', async () => {
        const { fixture, host } = await renderForm({ column: enumColumn() });

        expect(fixture.componentInstance.dismissConfirmation()).toBe(false);

        valueRows(host)[0].querySelector<HTMLButtonElement>('.value-delete-button')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.value-delete-confirm')).not.toBeNull();

        expect(fixture.componentInstance.dismissConfirmation()).toBe(true);
        fixture.detectChanges();
        expect(host.querySelector('.value-delete-confirm')).toBeNull();
        expect(fixture.componentInstance.dismissConfirmation()).toBe(false);
    });
});
