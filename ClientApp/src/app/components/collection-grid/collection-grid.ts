import {
    Component,
    DestroyRef,
    ElementRef,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';

import { Column, EntryRow } from '../../models/library.model';
import { LayoutService } from '../../services/layout.service';
import { formatCellValue } from '../../utils/entry-values.utils';
import {
    SortDirection,
    TableViewState,
    activeFilterChips,
    applyTableView,
    resolveSort,
} from '../../utils/table-view.utils';

interface CardLine {
    columnId: string;
    label: string;
    value: string;
}

interface EnumFilterPanelPosition {
    left: number;
    top: number | null;
    bottom: number | null;
    maxHeight: number;
}

/**
 * Presentational table/cards/chips/filter grid shared by the owner view and the
 * read-only reader views. It owns no sort or filter state: the parent passes a
 * controlled view state and receives requests back through outputs.
 */
@Component({
    selector: 'app-collection-grid',
    standalone: true,
    templateUrl: './collection-grid.html',
    styleUrl: './collection-grid.css',
})
export class CollectionGridComponent {
    readonly columns = input.required<Column[]>();
    readonly entries = input.required<EntryRow[]>();
    readonly viewState = input.required<TableViewState>();
    readonly interactive = input(false);
    readonly emptyMessage = input('No entries yet. Entries you add will show up here.');
    readonly tableLabel = input('Collection entries');

    readonly rowOpen = output<EntryRow>();
    readonly sortRequested = output<string>();
    readonly textFilterChanged = output<{ columnId: string; text: string }>();
    readonly enumFilterToggled = output<{ columnId: string; valueId: string }>();
    readonly filterCleared = output<string>();
    readonly allFiltersCleared = output<void>();

    protected readonly layout = inject(LayoutService);
    protected readonly mobileSheetOpen = signal(false);
    protected readonly openEnumColumnId = signal<string | null>(null);
    protected readonly enumPanelPosition = signal<EnumFilterPanelPosition>({
        left: 0,
        top: 0,
        bottom: null,
        maxHeight: 260,
    });
    protected readonly openEnumColumn = computed(() => {
        const columnId = this.openEnumColumnId();
        if (!columnId || !this.layout.isWide()) return null;
        const column = this.columns().find((candidate) => candidate.id === columnId);
        if (
            !column
            || column.dataType !== 'enum'
            || (column.enumValues?.length ?? 0) === 0
        ) {
            return null;
        }
        return column;
    });
    protected readonly effectiveSort = computed(() =>
        resolveSort(this.columns(), this.viewState()),
    );
    protected readonly visibleEntries = computed(() =>
        applyTableView(this.columns(), this.entries(), this.viewState()),
    );
    protected readonly filterChips = computed(() =>
        activeFilterChips(this.columns(), this.viewState()),
    );
    protected readonly filteredEmpty = computed(() =>
        this.entries().length > 0
        && this.visibleEntries().length === 0
        && this.filterChips().length > 0,
    );
    protected readonly filterableColumns = computed(() =>
        this.columns().filter((column) =>
            column.dataType === 'text'
            || (column.dataType === 'enum' && (column.enumValues?.length ?? 0) > 0),
        ),
    );
    protected readonly mobileToolbarLabel = computed(() => {
        const base = this.filterableColumns().length > 0 ? 'Filter & sort' : 'Sort';
        const active = this.filterChips().length;
        return active > 0 ? `${base} (${active})` : base;
    });
    private readonly mobileCollectionId = computed(() =>
        this.columns()[0]?.collectionId ?? '',
    );
    private readonly mobileSheetClose = viewChild<ElementRef<HTMLButtonElement>>(
        'mobileSheetClose',
    );

    private readonly destroyRef = inject(DestroyRef);
    private panelTrigger: HTMLElement | null = null;
    private detachPanelListeners: (() => void) | null = null;
    private mobileSheetTrigger: HTMLElement | null = null;
    private detachMobileSheetListener: (() => void) | null = null;
    private lastMobileCollectionId: string | null = null;

    constructor() {
        effect(() => {
            if (this.openEnumColumnId() !== null && this.openEnumColumn() === null) {
                this.closeEnumFilterPanel();
            }
        });
        effect(() => {
            const isWide = this.layout.isWide();
            const hasEntries = this.entries().length > 0;
            const collectionId = this.mobileCollectionId();
            const previousCollectionId = this.lastMobileCollectionId;
            this.lastMobileCollectionId = collectionId;
            if (!this.mobileSheetOpen()) return;
            if (
                isWide
                || !hasEntries
                || (previousCollectionId !== null && previousCollectionId !== collectionId)
            ) {
                this.closeMobileSheet(false);
            }
        });
        effect(() => {
            if (!this.mobileSheetOpen()) return;
            this.mobileSheetClose()?.nativeElement.focus();
        });
        this.destroyRef.onDestroy(() => {
            this.detachEnumPanelListeners();
            this.detachMobileSheetListeners();
        });
    }

    protected openMobileSheet(event: Event): void {
        if (this.mobileSheetOpen()) return;
        this.mobileSheetTrigger = event.currentTarget instanceof HTMLElement
            ? event.currentTarget
            : null;
        this.mobileSheetOpen.set(true);
        this.attachMobileSheetListeners();
    }

    protected closeMobileSheet(restoreFocus = false): void {
        const wasOpen = this.mobileSheetOpen();
        this.detachMobileSheetListeners();
        this.mobileSheetOpen.set(false);
        if (restoreFocus && wasOpen) {
            this.mobileSheetTrigger?.focus();
        }
        this.mobileSheetTrigger = null;
    }

    protected onMobileBackdropClick(event: MouseEvent): void {
        if (event.target !== event.currentTarget) return;
        this.closeMobileSheet(true);
    }

    protected onMobileSortChange(columnId: string): void {
        const current = this.effectiveSort();
        if (current && current.columnId === columnId) return;
        if (!this.columns().some((column) => column.id === columnId)) return;
        this.sortRequested.emit(columnId);
    }

    private attachMobileSheetListeners(): void {
        this.detachMobileSheetListeners();
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            this.closeMobileSheet(true);
        };
        document.addEventListener('keydown', onKeyDown);
        this.detachMobileSheetListener = () => {
            document.removeEventListener('keydown', onKeyDown);
        };
    }

    private detachMobileSheetListeners(): void {
        this.detachMobileSheetListener?.();
        this.detachMobileSheetListener = null;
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

    protected enumFilterSelectedCount(columnId: string): number {
        const filter = this.viewState().filters[columnId];
        return filter && filter.kind === 'enum' ? filter.valueIds.length : 0;
    }

    protected isEnumFilterOpen(columnId: string): boolean {
        return this.openEnumColumn()?.id === columnId;
    }

    protected mobileSortDirectionLabel(): string {
        const sort = this.effectiveSort();
        return sort && sort.direction === 'desc' ? 'Descending ↓' : 'Ascending ↑';
    }

    protected toggleMobileSortDirection(): void {
        const sort = this.effectiveSort();
        if (sort) this.sortRequested.emit(sort.columnId);
    }

    protected toggleEnumFilterPanel(event: Event, column: Column): void {
        if (this.openEnumColumnId() === column.id) {
            this.closeEnumFilterPanel();
            return;
        }
        const trigger = event.currentTarget instanceof HTMLElement
            ? event.currentTarget
            : null;
        this.openEnumColumnId.set(column.id);
        this.panelTrigger = trigger;
        this.positionEnumPanel(trigger);
        this.attachEnumPanelListeners();
    }

    protected closeEnumFilterPanel(restoreFocus = false): void {
        const wasOpen = this.openEnumColumnId() !== null;
        this.detachEnumPanelListeners();
        this.openEnumColumnId.set(null);
        if (restoreFocus && wasOpen) {
            this.panelTrigger?.focus();
        }
        this.panelTrigger = null;
    }

    private positionEnumPanel(trigger: HTMLElement | null): void {
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
        const margin = 12;
        const panelWidth = 200;
        const panelGap = 6;
        let left = rect.left;
        if (viewportWidth > 0) {
            left = Math.min(left, viewportWidth - panelWidth - margin);
            left = Math.max(margin, left);
        }
        const spaceBelow = viewportHeight - rect.bottom - margin;
        const spaceAbove = rect.top - margin;
        if (spaceAbove > spaceBelow && spaceBelow < 180) {
            this.enumPanelPosition.set({
                left,
                top: null,
                bottom: Math.max(margin, viewportHeight - rect.top + panelGap),
                maxHeight: Math.max(120, spaceAbove - panelGap),
            });
            return;
        }
        this.enumPanelPosition.set({
            left,
            top: Math.max(margin, rect.bottom + panelGap),
            bottom: null,
            maxHeight: Math.max(120, spaceBelow - panelGap),
        });
    }

    private attachEnumPanelListeners(): void {
        this.detachEnumPanelListeners();
        const onPointerDown = (event: Event): void => {
            const target = event.target;
            if (
                target instanceof Element
                && target.closest('.enum-filter-panel, .enum-filter-trigger')
            ) {
                return;
            }
            this.closeEnumFilterPanel();
        };
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            this.closeEnumFilterPanel(true);
        };
        const onViewportChange = (): void => {
            this.closeEnumFilterPanel();
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown);
        window.addEventListener('resize', onViewportChange);
        window.addEventListener('scroll', onViewportChange, true);
        this.detachPanelListeners = () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('resize', onViewportChange);
            window.removeEventListener('scroll', onViewportChange, true);
        };
    }

    private detachEnumPanelListeners(): void {
        this.detachPanelListeners?.();
        this.detachPanelListeners = null;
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

    protected openFromButton(event: Event, row: EntryRow): void {
        event.stopPropagation();
        if (!this.interactive()) return;
        this.rowOpen.emit(row);
    }
}
