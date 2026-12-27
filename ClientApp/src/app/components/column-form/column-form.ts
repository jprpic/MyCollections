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

import { Column, ColumnDataType } from '../../models/library.model';
import { COLUMN_CREATE_TYPES, columnTypeLabel } from '../../utils/column-editing.utils';

@Component({
    selector: 'app-column-form',
    standalone: true,
    templateUrl: './column-form.html',
    styleUrl: './column-form.css',
})
export class ColumnFormComponent implements OnInit, AfterViewInit {
    readonly column = input<Column | null>(null);
    readonly busy = input(false);
    readonly errorMessage = input('');

    readonly saved = output<{ label: string; dataType: ColumnDataType }>();
    readonly back = output<void>();

    protected readonly createTypes = COLUMN_CREATE_TYPES;
    protected readonly isEdit = computed(() => this.column() !== null);
    protected readonly label = signal('');
    protected readonly dataType = signal<ColumnDataType>('text');
    protected readonly labelError = signal('');
    protected readonly dataTypeLabel = computed(() => columnTypeLabel(this.dataType()));
    private readonly labelInput = viewChild<ElementRef<HTMLInputElement>>('labelInput');

    ngOnInit(): void {
        const column = this.column();
        this.label.set(column?.label ?? '');
        this.dataType.set(column?.dataType ?? 'text');
    }

    ngAfterViewInit(): void {
        this.labelInput()?.nativeElement.focus();
    }

    protected onLabelInput(value: string): void {
        this.label.set(value);
        if (this.labelError()) this.labelError.set('');
    }

    protected onTypeChange(value: string): void {
        this.dataType.set(value as ColumnDataType);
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
        const column = this.column();
        this.saved.emit({ label, dataType: column ? column.dataType : this.dataType() });
    }

    protected goBack(): void {
        if (this.busy()) return;
        this.back.emit();
    }
}
