import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Column } from '../../models/library.model';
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

    it('renders a blank create form with a focused label, five type options, and a back button', async () => {
        const { host } = await renderForm();

        expect(host.querySelector('h3')?.textContent).toContain('Add column');
        const backButton = host.querySelector<HTMLButtonElement>('.back-button')!;
        expect(backButton.getAttribute('aria-label')).toBe('Back to columns');
        const labelInput = host.querySelector<HTMLInputElement>('#column-form-label')!;
        expect(labelInput.value).toBe('');
        expect(document.activeElement).toBe(labelInput);

        const select = host.querySelector<HTMLSelectElement>('#column-form-type')!;
        expect(select.tagName).toBe('SELECT');
        expect(Array.from(select.options).map((option) => option.value))
            .toEqual(['text', 'number', 'decimal', 'date', 'bool']);
        expect(Array.from(select.options).map((option) => option.textContent?.trim()))
            .toEqual(['Text', 'Number', 'Decimal', 'Date', 'Yes/No']);
    });

    it('emits the trimmed label and chosen type on a valid create save', async () => {
        const { fixture, host, saved } = await renderForm();

        typeInto(fixture, host.querySelector<HTMLInputElement>('#column-form-label')!, '  Year  ');
        typeInto(fixture, host.querySelector<HTMLSelectElement>('#column-form-type')!, 'number');
        submit(fixture, host);

        expect(saved).toHaveBeenCalledTimes(1);
        expect(saved).toHaveBeenCalledWith({ label: 'Year', dataType: 'number' });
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
        expect(saved).toHaveBeenCalledWith({ label: 'Released', dataType: 'number' });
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
});
