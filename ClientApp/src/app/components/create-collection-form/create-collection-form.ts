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

export interface CreateCollectionValues {
    name: string;
    description: string | null;
}

@Component({
    selector: 'app-create-collection-form',
    standalone: true,
    templateUrl: './create-collection-form.html',
    styleUrl: './create-collection-form.css',
})
export class CreateCollectionFormComponent implements AfterViewInit {
    readonly submitting = input(false);
    readonly submitError = input('');
    readonly submitted = output<CreateCollectionValues>();
    readonly cancelled = output<void>();
    protected readonly name = signal('');
    protected readonly description = signal('');
    protected readonly nameError = signal('');
    private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

    ngAfterViewInit(): void {
        this.nameInput()?.nativeElement.focus();
    }

    protected onNameInput(value: string): void {
        this.name.set(value);
        if (this.nameError()) this.nameError.set('');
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
        this.submitted.emit({ name, description: description || null });
    }

    protected cancel(): void {
        if (this.submitting()) return;
        this.cancelled.emit();
    }

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        this.cancel();
    }
}
