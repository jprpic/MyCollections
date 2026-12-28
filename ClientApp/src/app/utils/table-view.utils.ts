import { CellValue, Column, EntryRow } from '../models/library.model';
import { compareStrings, orderColumns } from './column-editing.utils';

export type SortDirection = 'asc' | 'desc';

export interface TableSort {
    columnId: string;
    direction: SortDirection;
}

export type ColumnFilter =
    | { kind: 'text'; startsWith: string }
    | { kind: 'enum'; valueIds: string[] };

export interface TableViewState {
    /** null means default sort: first column by column order, ascending. */
    sort: TableSort | null;
    /** Only active, non-blank filters keyed by column id; absent key = no filter. */
    filters: Record<string, ColumnFilter>;
}

export interface ActiveFilterChip {
    columnId: string;
    columnLabel: string;
    label: string;
}

export function defaultViewState(): TableViewState {
    return { sort: null, filters: {} };
}

/** The explicit sort when its column exists, else the first ordered column ascending. */
export function resolveSort(columns: Column[], state: TableViewState): TableSort | null {
    const explicit = state.sort;
    if (explicit && columns.some((column) => column.id === explicit.columnId)) {
        return explicit;
    }
    const ordered = orderColumns(columns);
    if (ordered.length === 0) return null;
    return { columnId: ordered[0].id, direction: 'asc' };
}

/**
 * Tapping the current resolved sort column flips its direction; tapping another existing
 * column starts ascending on it; tapping an absent column leaves the state unchanged.
 */
export function toggleSort(
    columns: Column[],
    state: TableViewState,
    columnId: string,
): TableViewState {
    if (!columns.some((column) => column.id === columnId)) return state;
    const current = resolveSort(columns, state);
    const direction: SortDirection = current && current.columnId === columnId
        ? (current.direction === 'asc' ? 'desc' : 'asc')
        : 'asc';
    return { ...state, sort: { columnId, direction } };
}

/** Trims the input; blank removes the filter, otherwise stores a starts-with text filter. */
export function setTextFilter(
    state: TableViewState,
    columnId: string,
    text: string,
): TableViewState {
    const trimmed = text.trim();
    const filters = { ...state.filters };
    if (trimmed === '') {
        delete filters[columnId];
    } else {
        filters[columnId] = { kind: 'text', startsWith: trimmed };
    }
    return { ...state, filters };
}

/** Toggles one enum value id in the column's multi-select; empty selection removes the filter. */
export function toggleEnumFilterValue(
    state: TableViewState,
    columnId: string,
    valueId: string,
): TableViewState {
    const existing = state.filters[columnId];
    const selected = existing && existing.kind === 'enum' ? [...existing.valueIds] : [];
    const index = selected.indexOf(valueId);
    if (index === -1) {
        selected.push(valueId);
    } else {
        selected.splice(index, 1);
    }
    const filters = { ...state.filters };
    if (selected.length === 0) {
        delete filters[columnId];
    } else {
        filters[columnId] = { kind: 'enum', valueIds: selected };
    }
    return { ...state, filters };
}

export function clearFilter(state: TableViewState, columnId: string): TableViewState {
    const filters = { ...state.filters };
    delete filters[columnId];
    return { ...state, filters };
}

/** Clears every filter while preserving the current sort. */
export function clearAllFilters(state: TableViewState): TableViewState {
    return { sort: state.sort, filters: {} };
}

/**
 * Normalizes one stored filter against its column: rejects wrong column kinds, trims text
 * input, drops stale enum ids, and returns null when nothing active remains.
 */
function normalizeFilter(column: Column, filter: ColumnFilter): ColumnFilter | null {
    if (filter.kind === 'text') {
        if (column.dataType !== 'text') return null;
        const startsWith = filter.startsWith.trim();
        return startsWith === '' ? null : { kind: 'text', startsWith };
    }
    if (column.dataType !== 'enum') return null;
    const allowed = new Set((column.enumValues ?? []).map((value) => value.id));
    const valueIds = filter.valueIds.filter((id) => allowed.has(id));
    return valueIds.length === 0 ? null : { kind: 'enum', valueIds };
}

/**
 * Drops state that no longer applies after columns change: an explicit sort on a deleted
 * column resets to default, filters on missing/wrong-type columns are removed, stale enum
 * value ids are dropped, and filters that become blank are removed.
 */
export function reconcileViewState(columns: Column[], state: TableViewState): TableViewState {
    const sort = state.sort && columns.some((column) => column.id === state.sort!.columnId)
        ? state.sort
        : null;
    const filters: Record<string, ColumnFilter> = {};
    for (const column of orderColumns(columns)) {
        const stored = state.filters[column.id];
        if (!stored) continue;
        const filter = normalizeFilter(column, stored);
        if (filter) filters[column.id] = filter;
    }
    return { sort, filters };
}

type SortValue = string | number | boolean;

/** Normalizes a cell into a comparable value, or undefined when the cell counts as missing. */
function normalizedSortValue(
    column: Column,
    value: CellValue | undefined,
): SortValue | undefined {
    switch (column.dataType) {
        case 'text':
            return typeof value === 'string' && value.trim() !== ''
                ? value.toLowerCase()
                : undefined;
        case 'number':
        case 'decimal':
            return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
        case 'enum': {
            if (typeof value !== 'string') return undefined;
            const index = (column.enumValues ?? []).findIndex((entry) => entry.id === value);
            return index === -1 ? undefined : index;
        }
        case 'date':
            return typeof value === 'string' && value.trim() !== '' ? value : undefined;
        case 'bool':
            return typeof value === 'boolean' ? value : undefined;
        default:
            return undefined;
    }
}

function compareSortValues(left: SortValue, right: SortValue): number {
    if (typeof left === 'string' && typeof right === 'string') {
        return compareStrings(left, right);
    }
    if (typeof left === 'number' && typeof right === 'number') {
        return left < right ? -1 : left > right ? 1 : 0;
    }
    const leftBool = left === true ? 1 : 0;
    const rightBool = right === true ? 1 : 0;
    return leftBool - rightBool;
}

function tiebreak(left: EntryRow, right: EntryRow): number {
    return compareStrings(left.entry.createdAt, right.entry.createdAt)
        || compareStrings(left.entry.id, right.entry.id);
}

function compareEntries(
    column: Column,
    direction: SortDirection,
    left: EntryRow,
    right: EntryRow,
): number {
    const leftValue = normalizedSortValue(column, left.values[column.id]);
    const rightValue = normalizedSortValue(column, right.values[column.id]);
    if (leftValue === undefined && rightValue === undefined) return tiebreak(left, right);
    if (leftValue === undefined) return 1;
    if (rightValue === undefined) return -1;
    let comparison = compareSortValues(leftValue, rightValue);
    if (direction === 'desc') comparison = -comparison;
    if (comparison !== 0) return comparison;
    return tiebreak(left, right);
}

interface ActiveFilter {
    column: Column;
    filter: ColumnFilter;
}

function activeFilters(columns: Column[], filters: Record<string, ColumnFilter>): ActiveFilter[] {
    const active: ActiveFilter[] = [];
    for (const column of orderColumns(columns)) {
        const stored = filters[column.id];
        if (!stored) continue;
        const filter = normalizeFilter(column, stored);
        if (filter) active.push({ column, filter });
    }
    return active;
}

function matchesFilter(column: Column, filter: ColumnFilter, row: EntryRow): boolean {
    const value = row.values[column.id];
    if (typeof value !== 'string') return false;
    if (filter.kind === 'text') {
        return value.toLowerCase().startsWith(filter.startsWith.toLowerCase());
    }
    return filter.valueIds.includes(value);
}

/** Filters with AND across active filters, then orders by the resolved sort; new array. */
export function applyTableView(
    columns: Column[],
    entries: EntryRow[],
    state: TableViewState,
): EntryRow[] {
    const active = activeFilters(columns, state.filters);
    const filtered = active.length === 0
        ? [...entries]
        : entries.filter((row) =>
            active.every(({ column, filter }) => matchesFilter(column, filter, row)),
        );
    const sort = resolveSort(columns, state);
    if (!sort) return filtered;
    const column = columns.find((entry) => entry.id === sort.columnId);
    if (!column) return filtered;
    return filtered.sort((left, right) => compareEntries(column, sort.direction, left, right));
}

/** One readable chip per active filter, in column order. */
export function activeFilterChips(columns: Column[], state: TableViewState): ActiveFilterChip[] {
    const chips: ActiveFilterChip[] = [];
    for (const column of orderColumns(columns)) {
        const stored = state.filters[column.id];
        if (!stored) continue;
        const filter = normalizeFilter(column, stored);
        if (!filter) continue;
        if (filter.kind === 'text') {
            chips.push({
                columnId: column.id,
                columnLabel: column.label,
                label: `${column.label}: starts with "${filter.startsWith}"`,
            });
        } else {
            const labels = (column.enumValues ?? [])
                .filter((value) => filter.valueIds.includes(value.id))
                .map((value) => value.label);
            if (labels.length === 0) continue;
            chips.push({
                columnId: column.id,
                columnLabel: column.label,
                label: `${column.label}: ${labels.join(', ')}`,
            });
        }
    }
    return chips;
}
