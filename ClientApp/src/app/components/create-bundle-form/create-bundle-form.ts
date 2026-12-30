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
import { capitalizeFirstLetter } from '../../utils/text.utils';

export interface CreateBundleValues {
    name: string;
    description: string | null;
}

@Component({
    selector: 'app-create-bundle-form',
    standalone: true,
    templateUrl: './create-bundle-form.html',
    styleUrl: './create-bundle-form.css',
})
export class CreateBundleFormComponent implements OnInit, AfterViewInit {
    readonly submitting = input(false);
    readonly submitError = input('');
    readonly submitted = output<CreateBundleValues>();
    readonly cancelled = output<void>();
    protected readonly name = signal('');
    protected readonly description = signal('');
    protected readonly nameError = signal('');
    private readonly dialogBack = inject(DialogBackService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

    ngOnInit(): void {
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

    protected submit(event?: Event): void {
        event?.preventDefault();
        if (this.submitting()) return;

        const name = this.name().trim();
        if (!name) {
            this.nameError.set('Give the bundle a name.');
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

    protected handleBack(): DialogBackOutcome {
        if (this.submitting()) return 'stay';
        this.cancel();
        return 'close';
    }

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        this.handleBack();
    }
}
