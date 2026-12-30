import {
    AfterViewInit,
    Component,
    DestroyRef,
    ElementRef,
    HostListener,
    OnInit,
    inject,
    input,
    output,
    signal,
} from '@angular/core';

import { CellValues, Column } from '../../models/library.model';
import { DialogBackOutcome, DialogBackService } from '../../services/dialog-back.service';
import { LayoutService } from '../../services/layout.service';
import { buildEntryValues, toDraftValue } from '../../utils/entry-values.utils';
import { capitalizeFirstLetter } from '../../utils/text.utils';

@Component({
    selector: 'app-row-form',
    standalone: true,
    templateUrl: './row-form.html',
    styleUrl: './row-form.css',
})
export class RowFormComponent implements OnInit, AfterViewInit {
    readonly columns = input<Column[]>([]);
    readonly mode = input<'create' | 'edit'>('create');
    readonly initialValues = input<CellValues>({});
    readonly busy = input(false);
    readonly errorMessage = input('');

    readonly saved = output<CellValues>();
    readonly deleted = output<void>();
    readonly cancelled = output<void>();

    protected readonly layout = inject(LayoutService);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly dialogBack = inject(DialogBackService);
    private readonly destroyRef = inject(DestroyRef);

    protected readonly drafts = signal<Record<string, string | boolean>>({});
    protected readonly fieldErrors = signal<Record<string, string>>({});
    protected readonly emptyMessage = signal('');
    protected readonly confirmingDelete = signal(false);

    ngOnInit(): void {
        const initial: Record<string, string | boolean> = {};
        for (const column of this.columns()) {
            initial[column.id] = toDraftValue(column, this.initialValues()[column.id]);
        }
        this.drafts.set(initial);
        this.dialogBack.guard(() => this.handleBack(), this.destroyRef);
    }

    ngAfterViewInit(): void {
        if (this.mode() !== 'create') return;
        this.host.nativeElement.querySelector<HTMLElement>('[data-row-form-input]')?.focus();
    }

    protected fieldId(column: Column): string {
        return `row-form-field-${column.id}`;
    }

    protected fieldErrorId(column: Column): string {
        return `row-form-field-${column.id}-error`;
    }

    protected draftText(columnId: string): string {
        const value = this.drafts()[columnId];
        return typeof value === 'string' ? value : '';
    }

    protected draftChecked(columnId: string): boolean {
        return this.drafts()[columnId] === true;
    }

    protected setDraft(columnId: string, value: string | boolean): void {
        this.drafts.update((drafts) => ({ ...drafts, [columnId]: value }));
        if (this.fieldErrors()[columnId]) {
            this.fieldErrors.update((errors) => {
                const next = { ...errors };
                delete next[columnId];
                return next;
            });
        }
        if (this.emptyMessage()) this.emptyMessage.set('');
    }

    protected setTextDraft(columnId: string, value: string): void {
        this.setDraft(columnId, capitalizeFirstLetter(value));
    }

    protected save(event?: Event): void {
        event?.preventDefault();
        if (this.busy()) return;

        const result = buildEntryValues(this.columns(), this.drafts());
        const errorColumns = Object.keys(result.errors);
        if (errorColumns.length > 0) {
            this.fieldErrors.set(result.errors);
            this.emptyMessage.set('');
            return;
        }
        this.fieldErrors.set({});
        if (result.isEmpty) {
            this.emptyMessage.set('Add at least one value to save this entry.');
            return;
        }
        this.emptyMessage.set('');
        this.saved.emit(result.values);
    }

    protected requestDelete(): void {
        if (this.busy()) return;
        this.confirmingDelete.set(true);
    }

    protected cancelDelete(): void {
        if (this.busy()) return;
        this.confirmingDelete.set(false);
    }

    protected confirmDelete(): void {
        if (this.busy()) return;
        this.deleted.emit();
    }

    protected cancel(): void {
        if (this.busy()) return;
        this.cancelled.emit();
    }

    protected handleBack(): DialogBackOutcome {
        if (this.busy()) return 'stay';
        if (this.confirmingDelete()) {
            this.confirmingDelete.set(false);
            return 'stay';
        }
        this.cancelled.emit();
        return 'close';
    }

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        this.handleBack();
    }
}
