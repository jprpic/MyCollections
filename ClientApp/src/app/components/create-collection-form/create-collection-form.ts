import { NgTemplateOutlet } from '@angular/common';
import {
    AfterViewInit,
    Component,
    ElementRef,
    HostListener,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';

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
export class CreateCollectionFormComponent implements AfterViewInit {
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
    private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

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

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        if (this.embedded()) return;
        this.cancel();
    }
}
