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
    viewChild,
} from '@angular/core';

import {
    Collection,
    CollectionVisibility,
    Column,
    ColumnDataType,
    CreateColumnResult,
    EntryRow,
    UpdateColumnResult,
} from '../../models/library.model';
import { DialogBackOutcome, DialogBackService } from '../../services/dialog-back.service';
import { LibraryService } from '../../services/library.service';
import { SignInGateService } from '../../services/sign-in-gate.service';
import { buildAppUrl } from '../../utils/app-url.utils';
import { canDeleteColumn, columnTypeLabel, orderColumns } from '../../utils/column-editing.utils';
import { limitReachedMessage } from '../../utils/limits.utils';
import { capitalizeFirstLetter } from '../../utils/text.utils';
import { ColumnFormComponent, ColumnFormValue } from '../column-form/column-form';

@Component({
    selector: 'app-collection-definition-modal',
    standalone: true,
    imports: [ColumnFormComponent],
    templateUrl: './collection-definition-modal.html',
    styleUrl: './collection-definition-modal.css',
})
export class CollectionDefinitionModalComponent implements OnInit {
    readonly collection = input.required<Collection>();
    readonly columns = input<Column[]>([]);
    readonly entries = input<EntryRow[]>([]);

    readonly changed = output<void>();
    readonly deleted = output<void>();
    readonly closed = output<void>();

    private readonly library = inject(LibraryService);
    private readonly gate = inject(SignInGateService);
    private readonly dialogBack = inject(DialogBackService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly columnForm = viewChild(ColumnFormComponent);

    protected readonly view = signal<'list' | 'column'>('list');
    protected readonly editingColumn = signal<Column | null>(null);
    protected readonly orderedColumns = computed(() => orderColumns(this.columns()));
    protected readonly canDeleteColumns = computed(() => canDeleteColumn(this.orderedColumns()));
    protected readonly shareLink = computed(() => buildAppUrl(`/c/${this.collection().id}`));

    protected readonly nameDraft = signal('');
    protected readonly descriptionDraft = signal('');
    protected readonly nameError = signal('');
    protected readonly visibilityDraft = signal<CollectionVisibility>('private');
    protected readonly copyState = signal<'idle' | 'copied' | 'failed'>('idle');
    protected readonly confirmingCollectionDelete = signal(false);
    protected readonly confirmingColumnDeleteId = signal<string | null>(null);
    protected readonly busy = signal(false);
    protected readonly errorMessage = signal('');

    ngOnInit(): void {
        const collection = this.collection();
        this.nameDraft.set(collection.name);
        this.descriptionDraft.set(collection.description ?? '');
        this.visibilityDraft.set(collection.visibility);
        this.dialogBack.guard(() => this.handleBack(), this.destroyRef);
    }

    protected onVisibilityChange(value: string): void {
        this.visibilityDraft.set(value === 'public' ? 'public' : 'private');
    }

    protected typeLabel(dataType: ColumnDataType): string {
        return columnTypeLabel(dataType);
    }

    protected onNameInput(value: string): void {
        this.nameDraft.set(capitalizeFirstLetter(value));
        if (this.nameError()) this.nameError.set('');
    }

    protected onDescriptionInput(value: string): void {
        this.descriptionDraft.set(capitalizeFirstLetter(value));
    }

    protected openEditColumn(column: Column): void {
        if (this.busy()) return;
        this.errorMessage.set('');
        this.clearConfirmations();
        this.editingColumn.set(column);
        this.view.set('column');
    }

    protected openAddColumn(): void {
        if (this.busy()) return;
        this.errorMessage.set('');
        this.clearConfirmations();
        this.editingColumn.set(null);
        this.view.set('column');
    }

    protected backToList(): void {
        if (this.busy()) return;
        this.errorMessage.set('');
        this.clearConfirmations();
        this.editingColumn.set(null);
        this.view.set('list');
    }

    protected async saveDetails(event?: Event): Promise<void> {
        event?.preventDefault();
        if (this.busy()) return;

        const name = this.nameDraft().trim();
        if (!name) {
            this.nameError.set('Give the collection a name.');
            return;
        }
        this.nameError.set('');
        await this.runBusy('Could not save the collection details. Please try again.', async () => {
            const visibility = this.visibilityDraft();
            if (visibility === 'public' && this.collection().visibility !== 'public') {
                const outcome = await this.gate.ensureSignedIn('make this collection public');
                if (outcome !== 'signed-in') return true;
            }
            const result = await this.library.updateCollection(this.collection().id, {
                name,
                description: this.descriptionDraft().trim() || null,
                visibility,
            });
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

    protected async saveColumn(values: ColumnFormValue): Promise<void> {
        await this.runBusy('Could not save this column. Please try again.', async () => {
            const editing = this.editingColumn();
            let result: CreateColumnResult | UpdateColumnResult;
            if (editing) {
                result = editing.dataType === 'enum'
                    ? await this.library.updateColumn(editing.id, {
                        label: values.label,
                        enumValues: values.enumValues ?? [],
                    })
                    : await this.library.updateColumn(editing.id, { label: values.label });
            } else if (values.dataType === 'enum') {
                result = await this.library.createColumn(this.collection().id, {
                    label: values.label,
                    dataType: 'enum',
                    enumValues: values.enumValues ?? [],
                });
            } else {
                result = await this.library.createColumn(this.collection().id, {
                    label: values.label,
                    dataType: values.dataType,
                });
            }
            if (result.status === 'limit-reached') {
                return limitReachedMessage(result.limit, result.max);
            }
            if (result.status !== 'saved' && result.status !== 'created') return false;
            this.view.set('list');
            this.editingColumn.set(null);
            this.changed.emit();
            return true;
        });
    }

    protected async moveColumn(column: Column, direction: 'up' | 'down'): Promise<void> {
        await this.runBusy('Could not reorder the columns. Please try again.', async () => {
            const result = await this.library.reorderColumn(column.id, direction);
            if (result.status === 'not-found') return false;
            if (result.status === 'reordered') this.changed.emit();
            return true;
        });
    }

    protected requestDeleteColumn(column: Column): void {
        if (this.busy()) return;
        this.clearConfirmations();
        this.confirmingColumnDeleteId.set(column.id);
    }

    protected cancelDeleteColumn(): void {
        if (this.busy()) return;
        this.confirmingColumnDeleteId.set(null);
    }

    protected async confirmDeleteColumn(column: Column): Promise<void> {
        await this.runBusy('Could not delete this column. Please try again.', async () => {
            const result = await this.library.deleteColumn(column.id);
            if (result.status !== 'deleted') return false;
            this.confirmingColumnDeleteId.set(null);
            this.changed.emit();
            return true;
        });
    }

    protected requestDeleteCollection(): void {
        if (this.busy()) return;
        this.clearConfirmations();
        this.confirmingCollectionDelete.set(true);
    }

    protected cancelDeleteCollection(): void {
        if (this.busy()) return;
        this.confirmingCollectionDelete.set(false);
    }

    protected async confirmDeleteCollection(): Promise<void> {
        await this.runBusy('Could not delete this collection. Please try again.', async () => {
            const result = await this.library.deleteCollection(this.collection().id);
            if (result.status !== 'deleted') return false;
            this.deleted.emit();
            return true;
        });
    }

    private clearConfirmations(): void {
        this.confirmingCollectionDelete.set(false);
        this.confirmingColumnDeleteId.set(null);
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

    protected close(): void {
        if (this.busy()) return;
        this.closed.emit();
    }

    protected handleBack(): DialogBackOutcome {
        if (this.busy()) return 'stay';
        if (this.confirmingCollectionDelete() || this.confirmingColumnDeleteId()) {
            this.clearConfirmations();
            return 'stay';
        }
        if (this.view() === 'column') {
            if (this.columnForm()?.dismissConfirmation()) return 'stay';
            this.backToList();
            return 'stay';
        }
        this.close();
        return 'close';
    }

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        this.handleBack();
    }
}
