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
import { RouterLink } from '@angular/router';

import { CellValues, Collection, CollectionDetails, Column, EntryRow } from '../../models/library.model';
import { SyncState } from '../../models/sync.model';
import { LayoutService } from '../../services/layout.service';
import { LibraryService } from '../../services/library.service';
import { OwnerScopeService } from '../../services/owner-scope.service';
import { orderColumns } from '../../utils/column-editing.utils';
import { formatCellValue } from '../../utils/entry-values.utils';
import { describeSyncState } from '../../utils/sync-feedback.utils';
import {
    SortDirection,
    TableViewState,
    activeFilterChips,
    applyTableView,
    clearAllFilters,
    clearFilter,
    defaultViewState,
    reconcileViewState,
    resolveSort,
    setTextFilter,
    toggleEnumFilterValue,
    toggleSort,
} from '../../utils/table-view.utils';
import { CollectionDefinitionModalComponent } from '../collection-definition-modal/collection-definition-modal';
import { NotFoundPageComponent } from '../not-found-page/not-found-page';
import { RowFormComponent } from '../row-form/row-form';

interface RowFormState {
    mode: 'create' | 'edit';
    row: EntryRow | null;
}

interface CardLine {
    columnId: string;
    label: string;
    value: string;
}

@Component({
    selector: 'app-collection-view',
    standalone: true,
    imports: [RouterLink, NotFoundPageComponent, RowFormComponent, CollectionDefinitionModalComponent],
    templateUrl: './collection-view.html',
    styleUrl: './collection-view.css',
})
export class CollectionViewComponent {
    readonly collectionId = input.required<string>();
    readonly showBackLink = input(true);
    readonly loaded = output<Collection>();
    readonly deleted = output<void>();

    protected readonly layout = inject(LayoutService);
    private readonly library = inject(LibraryService);
    private readonly ownerScope = inject(OwnerScopeService);
    protected readonly details = signal<CollectionDetails | null>(null);
    protected readonly entries = signal<EntryRow[]>([]);
    protected readonly notFound = signal(false);
    protected readonly loadError = signal('');
    protected readonly rowForm = signal<RowFormState | null>(null);
    protected readonly definitionOpen = signal(false);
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
    protected readonly effectiveSort = computed(() =>
        resolveSort(this.columns(), this.viewState()),
    );
    protected readonly visibleEntries = computed(() =>
        applyTableView(this.columns(), this.entries(), this.viewState()),
    );
    protected readonly filterChips = computed(() =>
        activeFilterChips(this.columns(), this.viewState()),
    );
    protected readonly exportQueryParams = computed(() => {
        const sort = this.viewState().sort;
        const params: Record<string, string> = {};
        if (sort) {
            params['sort'] = sort.columnId;
            params['dir'] = sort.direction;
        }
        return params;
    });
    protected readonly filteredEmpty = computed(() =>
        this.entries().length > 0
        && this.visibleEntries().length === 0
        && this.filterChips().length > 0,
    );
    private loadGeneration = 0;
    private currentCollectionId = '';

    constructor() {
        effect(() => {
            this.ownerScope.activeOwnerId();
            const collectionId = this.collectionId();
            untracked(() => {
                this.viewState.set(defaultViewState());
                this.syncState.set('synced');
                this.retryingSync.set(false);
                this.closeRowFormImmediately();
                this.definitionOpen.set(false);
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

    protected openFromButton(event: Event, row: EntryRow): void {
        event.stopPropagation();
        this.openEditEntry(row);
    }

    protected openDefinition(): void {
        this.closeRowFormImmediately();
        this.definitionOpen.set(true);
    }

    protected closeDefinition(): void {
        this.definitionOpen.set(false);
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
            const [details, entries, status] = await Promise.all([
                this.library.getCollection(collectionId),
                this.library.listEntries(collectionId),
                this.library.getCollectionSyncState(collectionId),
            ]);
            if (generation !== this.loadGeneration) return;
            if (collectionId !== this.currentCollectionId) return;
            if (!details) {
                this.definitionOpen.set(false);
                this.details.set(null);
                this.entries.set([]);
                this.notFound.set(true);
                return;
            }
            this.details.set(details);
            this.entries.set(entries);
            this.syncState.set(status);
            this.viewState.set(reconcileViewState(details.columns, this.viewState()));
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

    protected ariaSort(column: Column): 'ascending' | 'descending' | 'none' {
        const direction = this.sortDirection(column);
        return direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none';
    }

    protected sortDirection(column: Column): SortDirection | null {
        const sort = this.effectiveSort();
        return sort && sort.columnId === column.id ? sort.direction : null;
    }

    protected textFilterValue(columnId: string): string {
        const filter = this.viewState().filters[columnId];
        return filter && filter.kind === 'text' ? filter.startsWith : '';
    }

    protected isEnumValueSelected(columnId: string, valueId: string): boolean {
        const filter = this.viewState().filters[columnId];
        return !!filter && filter.kind === 'enum' && filter.valueIds.includes(valueId);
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
                await this.library.createEntry(this.currentCollectionId, values);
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

    protected cellText(column: Column, row: EntryRow): string {
        return formatCellValue(column, row.values[column.id]);
    }

    protected headline(columns: Column[], row: EntryRow): string {
        const first = columns[0];
        return first ? formatCellValue(first, row.values[first.id]) : '';
    }

    protected cardLines(columns: Column[], row: EntryRow): CardLine[] {
        const lines: CardLine[] = [];
        for (let index = 1; index < columns.length; index++) {
            const column = columns[index];
            const value = formatCellValue(column, row.values[column.id]);
            if (value !== '') {
                lines.push({ columnId: column.id, label: column.label, value });
            }
        }
        return lines;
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
            this.syncState.set(status);
        } catch {
            // Keep the entries already visible when a reload fails.
        }
    }

    private async refreshSyncState(): Promise<void> {
        const collectionId = this.currentCollectionId;
        if (!collectionId) return;
        const generation = this.loadGeneration;
        try {
            const status = await this.library.getCollectionSyncState(collectionId);
            if (generation !== this.loadGeneration) return;
            if (collectionId !== this.currentCollectionId) return;
            this.syncState.set(status);
        } catch {
            // Keep the last known sync state when the status read fails.
        }
    }

    private async reloadInPlace(): Promise<void> {
        const collectionId = this.currentCollectionId;
        if (!collectionId) {
            if (this.loadError() && this.collectionId()) {
                await this.load(this.collectionId());
            }
            return;
        }
        const generation = ++this.loadGeneration;
        try {
            const [details, entries, status] = await Promise.all([
                this.library.getCollection(collectionId),
                this.library.listEntries(collectionId),
                this.library.getCollectionSyncState(collectionId),
            ]);
            if (generation !== this.loadGeneration) return;
            if (collectionId !== this.currentCollectionId) return;
            if (!details) {
                this.currentCollectionId = '';
                this.details.set(null);
                this.entries.set([]);
                this.definitionOpen.set(false);
                this.closeRowFormImmediately();
                this.notFound.set(true);
                return;
            }
            this.details.set(details);
            this.entries.set(entries);
            this.syncState.set(status);
            this.viewState.set(reconcileViewState(details.columns, this.viewState()));
            this.reconcileRowForm(entries);
        } catch {
            // Keep visible details, entries, and status when a silent re-read fails.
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
            const [details, entries, status] = await Promise.all([
                this.library.getCollection(collectionId),
                this.library.listEntries(collectionId),
                this.library.getCollectionSyncState(collectionId),
            ]);
            if (generation !== this.loadGeneration) return;
            if (!details) {
                this.currentCollectionId = '';
                this.details.set(null);
                this.entries.set([]);
                this.notFound.set(true);
                return;
            }
            this.currentCollectionId = collectionId;
            this.details.set(details);
            this.entries.set(entries);
            this.syncState.set(status);
            this.loaded.emit(details.collection);
        } catch {
            if (generation !== this.loadGeneration) return;
            this.currentCollectionId = '';
            this.details.set(null);
            this.entries.set([]);
            this.loadError.set('Could not load this collection.');
        }
    }
}
