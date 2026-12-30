import {
    Component,
    DestroyRef,
    HostListener,
    OnInit,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';

import { Bundle, Collection, CollectionVisibility } from '../../models/library.model';
import { DialogBackOutcome, DialogBackService } from '../../services/dialog-back.service';
import { LibraryService } from '../../services/library.service';
import { SignInGateService } from '../../services/sign-in-gate.service';
import { buildAppUrl } from '../../utils/app-url.utils';
import { limitReachedMessage } from '../../utils/limits.utils';
import { capitalizeFirstLetter } from '../../utils/text.utils';
import {
    CreateCollectionFormComponent,
    CreateCollectionValues,
} from '../create-collection-form/create-collection-form';

@Component({
    selector: 'app-bundle-settings',
    standalone: true,
    imports: [CreateCollectionFormComponent],
    templateUrl: './bundle-settings.html',
    styleUrl: './bundle-settings.css',
})
export class BundleSettingsComponent implements OnInit {
    readonly bundle = input.required<Bundle>();
    readonly members = input<Collection[]>([]);

    readonly changed = output<void>();
    readonly deleted = output<void>();
    readonly closed = output<void>();

    private readonly library = inject(LibraryService);
    private readonly gate = inject(SignInGateService);
    private readonly dialogBack = inject(DialogBackService);
    private readonly destroyRef = inject(DestroyRef);
    protected readonly view = signal<'main' | 'new-collection' | 'pick-collection'>('main');
    protected readonly nameDraft = signal('');
    protected readonly descriptionDraft = signal('');
    protected readonly nameError = signal('');
    protected readonly visibilityDraft = signal<CollectionVisibility>('private');
    protected readonly copyState = signal<'idle' | 'copied' | 'failed'>('idle');
    protected readonly shareLink = computed(() => buildAppUrl(`/b/${this.bundle().id}`));
    protected readonly confirmingDelete = signal(false);
    protected readonly busy = signal(false);
    protected readonly errorMessage = signal('');
    protected readonly addOptionsOpen = signal(false);
    protected readonly standaloneCollections = signal<Collection[]>([]);
    protected readonly pickLoading = signal(false);

    ngOnInit(): void {
        const bundle = this.bundle();
        this.nameDraft.set(bundle.name);
        this.descriptionDraft.set(bundle.description ?? '');
        this.visibilityDraft.set(bundle.visibility);
        this.dialogBack.guard(() => this.handleBack(), this.destroyRef);
    }

    protected onNameInput(value: string): void {
        this.nameDraft.set(capitalizeFirstLetter(value));
        if (this.nameError()) this.nameError.set('');
    }

    protected onDescriptionInput(value: string): void {
        this.descriptionDraft.set(capitalizeFirstLetter(value));
    }

    protected onVisibilityChange(value: string): void {
        this.visibilityDraft.set(value === 'public' ? 'public' : 'private');
    }

    protected async saveDetails(event?: Event): Promise<void> {
        event?.preventDefault();
        if (this.busy()) return;

        const name = this.nameDraft().trim();
        if (!name) {
            this.nameError.set('Give the bundle a name.');
            return;
        }
        this.nameError.set('');
        await this.runBusy('Could not save the bundle details. Please try again.', async () => {
            const visibility = this.visibilityDraft();
            if (visibility === 'public' && this.bundle().visibility !== 'public') {
                const outcome = await this.gate.ensureSignedIn('make this bundle public');
                if (outcome !== 'signed-in') return true;
            }
            const result = await this.library.updateBundle(this.bundle().id, {
                name,
                description: this.descriptionDraft().trim() || null,
                visibility,
            });
            if (result.status === 'invalid-name') {
                this.nameError.set('Give the bundle a name.');
                return true;
            }
            if (result.status !== 'saved') return false;
            this.copyState.set('idle');
            this.changed.emit();
            return true;
        });
    }

    protected async copyShareLink(): Promise<void> {
        try {
            if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
                throw new Error('Clipboard unavailable');
            }
            await navigator.clipboard.writeText(this.shareLink());
            this.copyState.set('copied');
        } catch {
            this.copyState.set('failed');
        }
    }

    protected async removeMember(collection: Collection): Promise<void> {
        await this.runBusy('Could not remove this collection. Please try again.', async () => {
            const result = await this.library.removeCollectionFromBundle(
                this.bundle().id,
                collection.id,
            );
            if (result.status !== 'removed') return false;
            this.changed.emit();
            return true;
        });
    }

    protected toggleAddOptions(): void {
        if (this.busy()) return;
        this.addOptionsOpen.update((open) => !open);
    }

    protected openNewCollection(): void {
        if (this.busy()) return;
        this.errorMessage.set('');
        this.addOptionsOpen.set(false);
        this.view.set('new-collection');
    }

    protected openPickCollection(): void {
        if (this.busy()) return;
        this.errorMessage.set('');
        this.addOptionsOpen.set(false);
        this.view.set('pick-collection');
        void this.loadStandaloneCollections();
    }

    protected backToMain(): void {
        if (this.busy()) return;
        this.errorMessage.set('');
        this.addOptionsOpen.set(false);
        this.view.set('main');
    }

    protected async createCollectionInBundle(values: CreateCollectionValues): Promise<void> {
        await this.runBusy('Could not create this collection. Please try again.', async () => {
            const result = await this.library.createCollection({
                ...values,
                bundleId: this.bundle().id,
            });
            if (result.status === 'limit-reached') {
                return limitReachedMessage(result.limit, result.max);
            }
            if (result.status !== 'created') return false;
            this.addOptionsOpen.set(false);
            this.view.set('main');
            this.changed.emit();
            return true;
        });
    }

    protected async addExisting(collection: Collection): Promise<void> {
        await this.runBusy('Could not add this collection. Please try again.', async () => {
            const result = await this.library.addCollectionToBundle(
                this.bundle().id,
                collection.id,
            );
            if (result.status === 'limit-reached') {
                return limitReachedMessage(result.limit, result.max);
            }
            if (result.status === 'added') {
                this.addOptionsOpen.set(false);
                this.view.set('main');
                this.changed.emit();
                return true;
            }
            if (result.status === 'collection-not-found' || result.status === 'already-in-bundle') {
                await this.loadStandaloneCollections();
            }
            return false;
        });
    }

    protected requestDeleteBundle(): void {
        if (this.busy()) return;
        this.confirmingDelete.set(true);
    }

    protected cancelDeleteBundle(): void {
        if (this.busy()) return;
        this.confirmingDelete.set(false);
    }

    protected async confirmDeleteBundle(): Promise<void> {
        await this.runBusy('Could not delete this bundle. Please try again.', async () => {
            const result = await this.library.deleteBundle(this.bundle().id);
            if (result.status !== 'deleted') return false;
            this.deleted.emit();
            return true;
        });
    }

    protected close(): void {
        if (this.busy()) return;
        this.closed.emit();
    }

    protected handleBack(): DialogBackOutcome {
        if (this.busy()) return 'stay';
        if (this.confirmingDelete()) {
            this.confirmingDelete.set(false);
            return 'stay';
        }
        if (this.view() !== 'main') {
            this.backToMain();
            return 'stay';
        }
        this.close();
        return 'close';
    }

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        this.handleBack();
    }

    private async loadStandaloneCollections(): Promise<void> {
        this.pickLoading.set(true);
        try {
            const collections = await this.library.listStandaloneCollections();
            this.standaloneCollections.set(collections);
        } catch {
            this.standaloneCollections.set([]);
            this.errorMessage.set('Could not load your collections. Please try again.');
        } finally {
            this.pickLoading.set(false);
        }
    }

    private async runBusy(
        failureMessage: string,
        action: () => Promise<boolean | string>,
    ): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.errorMessage.set('');
        try {
            const outcome = await action();
            if (typeof outcome === 'string') this.errorMessage.set(outcome);
            else if (!outcome) this.errorMessage.set(failureMessage);
        } catch {
            this.errorMessage.set(failureMessage);
        } finally {
            this.busy.set(false);
        }
    }
}
