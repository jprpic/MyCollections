import { Component, computed, inject, input, output } from '@angular/core';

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
