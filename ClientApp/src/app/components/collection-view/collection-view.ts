import {
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { CellValues, Collection, CollectionDetails, Column, EntryRow } from '../../models/library.model';
import { SyncState } from '../../models/sync.model';
import { LibraryService } from '../../services/library.service';
import { OwnerScopeService } from '../../services/owner-scope.service';
import { orderColumns } from '../../utils/column-editing.utils';
import { ExportTarget } from '../../utils/export.utils';
import { limitReachedMessage } from '../../utils/limits.utils';
import { describeSyncState } from '../../utils/sync-feedback.utils';
import {
    TableViewState,
    clearAllFilters,
    clearFilter,
    defaultViewState,
    reconcileViewState,
    setTextFilter,
    toggleEnumFilterValue,
    toggleSort,
} from '../../utils/table-view.utils';
import { BackLinkComponent } from '../back-link/back-link';
import { CollectionDefinitionModalComponent } from '../collection-definition-modal/collection-definition-modal';
import { CollectionGridComponent } from '../collection-grid/collection-grid';
import { ExportModalComponent } from '../export-modal/export-modal';
import { NotFoundPageComponent } from '../not-found-page/not-found-page';
import { RowFormComponent } from '../row-form/row-form';

interface RowFormState {
    mode: 'create' | 'edit';
    row: EntryRow | null;
}

interface CollectionRead {
    details: CollectionDetails | null;
    entries: EntryRow[];
    status: SyncState;
}

@Component({
    selector: 'app-collection-view',
    standalone: true,
    imports: [
        BackLinkComponent,
        NotFoundPageComponent,
        RowFormComponent,
        CollectionDefinitionModalComponent,
        CollectionGridComponent,
        ExportModalComponent,
    ],
    templateUrl: './collection-view.html',
    styleUrl: './collection-view.css',
})
export class CollectionViewComponent {
    readonly collectionId = input.required<string>();
    readonly showBackLink = input(true);
    readonly loaded = output<Collection>();
    readonly deleted = output<void>();

    private readonly library = inject(LibraryService);
    private readonly ownerScope = inject(OwnerScopeService);
    protected readonly details = signal<CollectionDetails | null>(null);
    protected readonly entries = signal<EntryRow[]>([]);
    protected readonly notFound = signal(false);
    protected readonly loadError = signal('');
    protected readonly rowForm = signal<RowFormState | null>(null);
    protected readonly definitionOpen = signal(false);
    protected readonly exportOpen = signal(false);
    protected readonly formBusy = signal(false);
    protected readonly formError = signal('');
    protected readonly syncState = signal<SyncState>('synced');
    protected readonly retryingSync = signal(false);
    protected readonly unsyncedMarker = computed(() => describeSyncState({
        state: this.syncState(),
        offline: this.ownerScope.offline(),
    }));
    protected readonly viewState = signal<TableViewState>(defaultViewState());
    protected readonly columns = computed(() => orderColumns(this.details()?.columns ?? []));
    protected readonly exportTarget = computed<ExportTarget>(() => ({
        kind: 'collection',
        collectionId: this.details()?.collection.id ?? '',
        sort: this.viewState().sort,
    }));
    private loadGeneration = 0;
    private syncStatusGeneration = 0;
    private currentCollectionId = '';
    private lastRequestedCollectionId = '';

    constructor() {
        effect(() => {
            this.ownerScope.activeOwnerId();
            const collectionId = this.collectionId();
            untracked(() => {
                if (collectionId !== this.lastRequestedCollectionId) {
                    this.lastRequestedCollectionId = collectionId;
                    this.definitionOpen.set(false);
                    this.exportOpen.set(false);
                }
                this.viewState.set(defaultViewState());
                this.applySyncState('synced');
                this.retryingSync.set(false);
                this.closeRowFormImmediately();
                void this.load(collectionId);
            });
        });

        effect(() => {
            const version = this.ownerScope.syncVersion();
            if (version === 0) return;
            untracked(() => {
                void this.refreshSyncState();
            });
        });

        effect(() => {
            const version = this.ownerScope.refreshVersion();
            if (version === 0) return;
            untracked(() => {
                void this.reloadInPlace();
            });
        });
    }

    protected openAddEntry(): void {
        this.formError.set('');
        this.formBusy.set(false);
        this.rowForm.set({ mode: 'create', row: null });
    }

    protected openEditEntry(row: EntryRow): void {
        this.formError.set('');
        this.formBusy.set(false);
        this.rowForm.set({ mode: 'edit', row });
    }

    protected openDefinition(): void {
        this.closeRowFormImmediately();
        this.definitionOpen.set(true);
    }

    protected closeDefinition(): void {
        this.definitionOpen.set(false);
    }

    protected openExport(): void {
        this.closeRowFormImmediately();
        this.definitionOpen.set(false);
        this.exportOpen.set(true);
    }

    protected closeExport(): void {
        this.exportOpen.set(false);
    }

    protected onDefinitionDeleted(): void {
        this.definitionOpen.set(false);
        this.deleted.emit();
    }

    protected async onDefinitionChanged(): Promise<void> {
        const collectionId = this.currentCollectionId;
        if (!collectionId) return;
        const generation = ++this.loadGeneration;
        try {
            const read = await this.readCollection(collectionId, generation);
            if (!read) return;
            if (collectionId !== this.currentCollectionId) return;
            if (!read.details) {
                this.definitionOpen.set(false);
                this.exportOpen.set(false);
                this.details.set(null);
                this.entries.set([]);
                this.notFound.set(true);
                return;
            }
            this.details.set(read.details);
            this.entries.set(read.entries);
            this.applySyncState(read.status);
            this.viewState.set(reconcileViewState(read.details.columns, this.viewState()));
        } catch {
            // Keep the details and entries already visible when a reload fails.
        }
    }

    protected onSort(columnId: string): void {
        this.viewState.update((state) => toggleSort(this.columns(), state, columnId));
    }

    protected onTextFilter(columnId: string, text: string): void {
        this.viewState.update((state) => setTextFilter(state, columnId, text));
    }

    protected onEnumFilterToggle(columnId: string, valueId: string): void {
        this.viewState.update((state) => toggleEnumFilterValue(state, columnId, valueId));
    }

    protected onClearFilter(columnId: string): void {
        this.viewState.update((state) => clearFilter(state, columnId));
    }

    protected onClearAllFilters(): void {
        this.viewState.update((state) => clearAllFilters(state));
    }

    protected cancelRowForm(): void {
        if (this.formBusy()) return;
        this.rowForm.set(null);
        this.formError.set('');
    }

    protected formValues(state: RowFormState): CellValues {
        return state.row?.values ?? {};
    }

    protected async saveEntry(values: CellValues): Promise<void> {
        const state = this.rowForm();
        if (!state || !this.currentCollectionId || this.formBusy()) return;

        this.formBusy.set(true);
        this.formError.set('');
        try {
            if (state.mode === 'create') {
                const result = await this.library.createEntry(this.currentCollectionId, values);
                if (result.status === 'limit-reached') {
                    this.formError.set(limitReachedMessage(result.limit, result.max));
                    this.formBusy.set(false);
                    return;
                }
            } else if (state.row) {
                await this.library.updateEntry(state.row.entry.id, values);
            }
        } catch {
            this.formError.set('Could not save this entry. Please try again.');
            this.formBusy.set(false);
            return;
        }

        this.rowForm.set(null);
        await this.refreshEntries();
        this.formBusy.set(false);
    }

    protected async deleteEntry(): Promise<void> {
        const state = this.rowForm();
        if (!state || state.mode !== 'edit' || !state.row || this.formBusy()) return;

        this.formBusy.set(true);
        this.formError.set('');
        try {
            await this.library.deleteEntry(state.row.entry.id);
        } catch {
            this.formError.set('Could not delete this entry. Please try again.');
            this.formBusy.set(false);
            return;
        }

        this.rowForm.set(null);
        await this.refreshEntries();
        this.formBusy.set(false);
    }

    protected async retrySync(): Promise<void> {
        if (this.retryingSync()) return;
        this.retryingSync.set(true);
        try {
            await this.ownerScope.refreshData();
            await this.refreshSyncState();
        } catch {
            // A failed retry keeps the marker visible; refreshData itself never rejects.
        } finally {
            this.retryingSync.set(false);
        }
    }

    private closeRowFormImmediately(): void {
        this.rowForm.set(null);
        this.formBusy.set(false);
        this.formError.set('');
    }

    private applySyncState(status: SyncState): void {
        this.syncStatusGeneration++;
        this.syncState.set(status);
    }

    private async readCollection(
        collectionId: string,
        generation: number,
    ): Promise<CollectionRead | null> {
        const [details, entries, status] = await Promise.all([
            this.library.getCollection(collectionId),
            this.library.listEntries(collectionId),
            this.library.getCollectionSyncState(collectionId),
        ]);
        if (generation !== this.loadGeneration) return null;
        return { details, entries, status };
    }

    private async refreshEntries(): Promise<void> {
        const collectionId = this.currentCollectionId;
        if (!collectionId) return;
        const generation = ++this.loadGeneration;
        try {
            const [entries, status] = await Promise.all([
                this.library.listEntries(collectionId),
                this.library.getCollectionSyncState(collectionId),
            ]);
            if (generation !== this.loadGeneration) return;
            if (collectionId !== this.currentCollectionId) return;
            this.entries.set(entries);
            this.applySyncState(status);
        } catch {
            // Keep the entries already visible when a reload fails.
        }
    }

    private async refreshSyncState(): Promise<void> {
        const collectionId = this.currentCollectionId;
        if (!collectionId) return;
        const statusGeneration = ++this.syncStatusGeneration;
        const loadGeneration = this.loadGeneration;
        try {
            const status = await this.library.getCollectionSyncState(collectionId);
            if (statusGeneration !== this.syncStatusGeneration) return;
            if (loadGeneration !== this.loadGeneration) return;
            if (collectionId !== this.currentCollectionId) return;
            this.syncState.set(status);
        } catch {
            // Keep the last known sync state when the status read fails.
        }
    }

    private async reloadInPlace(): Promise<void> {
        const collectionId = this.currentCollectionId;
        if (!collectionId) {
            const requested = this.collectionId();
            if (!requested) return;
            if (this.loadError()) {
                await this.load(requested);
            } else if (this.notFound()) {
                await this.recoverMissingCollection(requested);
            }
            return;
        }
        const generation = ++this.loadGeneration;
        try {
            const read = await this.readCollection(collectionId, generation);
            if (!read) return;
            if (collectionId !== this.currentCollectionId) return;
            if (!read.details) {
                this.currentCollectionId = '';
                this.details.set(null);
                this.entries.set([]);
                this.definitionOpen.set(false);
                this.exportOpen.set(false);
                this.closeRowFormImmediately();
                this.notFound.set(true);
                return;
            }
            this.details.set(read.details);
            this.entries.set(read.entries);
            this.applySyncState(read.status);
            this.viewState.set(reconcileViewState(read.details.columns, this.viewState()));
            this.reconcileRowForm(read.entries);
        } catch {
            // Keep visible details, entries, and status when a silent re-read fails.
        }
    }

    private async recoverMissingCollection(collectionId: string): Promise<void> {
        const generation = ++this.loadGeneration;
        try {
            const read = await this.readCollection(collectionId, generation);
            if (!read) return;
            if (collectionId !== this.collectionId()) return;
            if (!read.details) {
                this.definitionOpen.set(false);
                this.exportOpen.set(false);
                return;
            }
            this.currentCollectionId = collectionId;
            this.notFound.set(false);
            this.details.set(read.details);
            this.entries.set(read.entries);
            this.applySyncState(read.status);
            this.viewState.set(reconcileViewState(read.details.columns, this.viewState()));
        } catch {
            this.definitionOpen.set(false);
            // Stay on the not-found page when the silent re-read fails.
        }
    }

    private reconcileRowForm(entries: EntryRow[]): void {
        const state = this.rowForm();
        if (!state || state.mode !== 'edit' || !state.row) return;
        const entryId = state.row.entry.id;
        if (!entries.some((row) => row.entry.id === entryId)) {
            this.closeRowFormImmediately();
        }
    }

    private async load(collectionId: string): Promise<void> {
        const generation = ++this.loadGeneration;
        this.notFound.set(false);
        this.loadError.set('');
        try {
            const read = await this.readCollection(collectionId, generation);
            if (!read) return;
            if (!read.details) {
                this.currentCollectionId = '';
                this.details.set(null);
                this.entries.set([]);
                this.definitionOpen.set(false);
                this.exportOpen.set(false);
                this.notFound.set(true);
                return;
            }
            this.currentCollectionId = collectionId;
            this.details.set(read.details);
            this.entries.set(read.entries);
            this.applySyncState(read.status);
            this.loaded.emit(read.details.collection);
        } catch {
            if (generation !== this.loadGeneration) return;
            this.currentCollectionId = '';
            this.details.set(null);
            this.entries.set([]);
            this.definitionOpen.set(false);
            this.loadError.set('Could not load this collection.');
        }
    }
}
