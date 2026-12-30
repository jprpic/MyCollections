import {
    AfterViewInit,
    Component,
    ElementRef,
    OnInit,
    computed,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';

import {
    Column,
    ColumnDataType,
    ColumnEnumValue,
    EntryRow,
} from '../../models/library.model';
import {
    COLUMN_CREATE_TYPES,
    addEnumValue,
    columnTypeLabel,
    countEnumValueUsage,
    hasBlankEnumValueLabel,
    moveEnumValue,
    removeEnumValue,
    renameEnumValue,
} from '../../utils/column-editing.utils';
import { capitalizeFirstLetter } from '../../utils/text.utils';

export interface ColumnFormValue {
    label: string;
    dataType: ColumnDataType;
    enumValues: ColumnEnumValue[] | null;
}

@Component({
    selector: 'app-column-form',
    standalone: true,
    templateUrl: './column-form.html',
    styleUrl: './column-form.css',
})
export class ColumnFormComponent implements OnInit, AfterViewInit {
    readonly column = input<Column | null>(null);
    readonly entries = input<EntryRow[]>([]);
    readonly busy = input(false);
    readonly errorMessage = input('');

    readonly saved = output<ColumnFormValue>();
    readonly back = output<void>();

    protected readonly createTypes = COLUMN_CREATE_TYPES;
    protected readonly isEdit = computed(() => this.column() !== null);
    protected readonly label = signal('');
    protected readonly dataType = signal<ColumnDataType>('text');
    protected readonly labelError = signal('');
    protected readonly enumValues = signal<ColumnEnumValue[]>([]);
    protected readonly enumValuesError = signal('');
    protected readonly confirmingDeleteId = signal<string | null>(null);
    protected readonly dataTypeLabel = computed(() => columnTypeLabel(this.dataType()));
    protected readonly effectiveType = computed<ColumnDataType>(() => {
        const column = this.column();
        return column ? column.dataType : this.dataType();
    });
    protected readonly isEnum = computed(() => this.effectiveType() === 'enum');
    private readonly labelInput = viewChild<ElementRef<HTMLInputElement>>('labelInput');

    ngOnInit(): void {
        const column = this.column();
        this.label.set(column?.label ?? '');
        this.dataType.set(column?.dataType ?? 'text');
        this.enumValues.set((column?.enumValues ?? []).map((value) => ({ ...value })));
    }

    ngAfterViewInit(): void {
        if (this.column() !== null) return;
        this.labelInput()?.nativeElement.focus();
    }

    protected onLabelInput(value: string): void {
        this.label.set(capitalizeFirstLetter(value));
        if (this.labelError()) this.labelError.set('');
    }

    protected onTypeChange(value: string): void {
        this.dataType.set(value as ColumnDataType);
        this.enumValuesError.set('');
        this.confirmingDeleteId.set(null);
    }

    protected addValue(): void {
        if (this.busy()) return;
        this.enumValues.update((values) => addEnumValue(values, crypto.randomUUID()));
        this.confirmingDeleteId.set(null);
        if (this.enumValuesError()) this.enumValuesError.set('');
    }

    protected onValueLabelInput(id: string, label: string): void {
        this.enumValues.update((values) =>
            renameEnumValue(values, id, capitalizeFirstLetter(label)),
        );
        if (this.enumValuesError()) this.enumValuesError.set('');
    }

    protected moveValue(id: string, direction: 'up' | 'down'): void {
        if (this.busy()) return;
        this.enumValues.update((values) => moveEnumValue(values, id, direction));
    }

    protected requestDeleteValue(id: string): void {
        if (this.busy()) return;
        this.confirmingDeleteId.set(id);
    }

    protected cancelDeleteValue(): void {
        if (this.busy()) return;
        this.confirmingDeleteId.set(null);
    }

    protected confirmDeleteValue(id: string): void {
        if (this.busy()) return;
        this.enumValues.update((values) => removeEnumValue(values, id));
        this.confirmingDeleteId.set(null);
        if (this.enumValuesError()) this.enumValuesError.set('');
    }

    protected deleteConfirmText(value: ColumnEnumValue): string {
        const column = this.column();
        const count = column ? countEnumValueUsage(this.entries(), column.id, value.id) : 0;
        const label = value.label.trim();
        const prefix = label ? `Delete value "${label}"?` : 'Delete this value?';
        if (count === 0) return `${prefix} No entries use it.`;
        if (count === 1) return `${prefix} 1 entry uses it. Its cell will be cleared when you save.`;
        return `${prefix} ${count} entries use it. Their cells will be cleared when you save.`;
    }

    dismissConfirmation(): boolean {
        if (this.confirmingDeleteId() === null) return false;
        this.confirmingDeleteId.set(null);
        return true;
    }

    protected submit(event?: Event): void {
        event?.preventDefault();
        if (this.busy()) return;

        const label = this.label().trim();
        if (!label) {
            this.labelError.set('Give the column a label.');
            this.labelInput()?.nativeElement.focus();
            return;
        }
        this.labelError.set('');

        const effectiveType = this.effectiveType();
        if (effectiveType === 'enum' && hasBlankEnumValueLabel(this.enumValues())) {
            this.enumValuesError.set('Give each value a label.');
            return;
        }
        this.enumValuesError.set('');

        const column = this.column();
        const dataType = column ? column.dataType : this.dataType();
        const enumValues = effectiveType === 'enum'
            ? this.enumValues().map((value) => ({ id: value.id, label: value.label.trim() }))
            : null;
        this.saved.emit({ label, dataType, enumValues });
    }

    protected goBack(): void {
        if (this.busy()) return;
        this.back.emit();
    }
}
