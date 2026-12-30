import { NgTemplateOutlet } from '@angular/common';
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
    viewChild,
} from '@angular/core';

import { DialogBackOutcome, DialogBackService } from '../../services/dialog-back.service';
import {
    COLLECTION_PRESETS,
    DEFAULT_PRESET_ID,
    PresetId,
} from '../../utils/presets.utils';
import { capitalizeFirstLetter } from '../../utils/text.utils';

export interface CreateCollectionValues {
    name: string;
    description: string | null;
    preset: PresetId;
}

@Component({
    selector: 'app-create-collection-form',
    standalone: true,
    imports: [NgTemplateOutlet],
    templateUrl: './create-collection-form.html',
    styleUrl: './create-collection-form.css',
})
export class CreateCollectionFormComponent implements OnInit, AfterViewInit {
    readonly submitting = input(false);
    readonly submitError = input('');
    readonly embedded = input(false);
    readonly submitted = output<CreateCollectionValues>();
    readonly cancelled = output<void>();
    protected readonly name = signal('');
    protected readonly description = signal('');
    protected readonly preset = signal<PresetId>(DEFAULT_PRESET_ID);
    protected readonly presetOptions = COLLECTION_PRESETS;
    protected readonly nameError = signal('');
    private readonly dialogBack = inject(DialogBackService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

    ngOnInit(): void {
        if (this.embedded()) return;
        this.dialogBack.guard(() => this.handleBack(), this.destroyRef);
    }

    ngAfterViewInit(): void {
        this.nameInput()?.nativeElement.focus();
    }

    protected onNameInput(value: string): void {
        this.name.set(capitalizeFirstLetter(value));
        if (this.nameError()) this.nameError.set('');
    }

    protected onDescriptionInput(value: string): void {
        this.description.set(capitalizeFirstLetter(value));
    }

    protected onPresetChange(value: string): void {
        const preset = COLLECTION_PRESETS.find((option) => option.id === value);
        if (preset) this.preset.set(preset.id);
    }

    protected submit(event?: Event): void {
        event?.preventDefault();
        if (this.submitting()) return;

        const name = this.name().trim();
        if (!name) {
            this.nameError.set('Give the collection a name.');
            this.nameInput()?.nativeElement.focus();
            return;
        }

        this.nameError.set('');
        const description = this.description().trim();
        this.submitted.emit({ name, description: description || null, preset: this.preset() });
    }

    protected cancel(): void {
        if (this.submitting()) return;
        this.cancelled.emit();
    }

    protected handleBack(): DialogBackOutcome {
        if (this.submitting()) return 'stay';
        this.cancel();
        return 'close';
    }

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        if (this.embedded()) return;
        this.handleBack();
    }
}
