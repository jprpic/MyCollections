import {
    Column,
    ColumnCreateDataType,
    ColumnDataType,
    ColumnEnumValue,
    EntryRow,
} from '../models/library.model';

export const COLUMN_CREATE_TYPES: { dataType: ColumnCreateDataType; label: string }[] = [
    { dataType: 'text', label: 'Text' },
    { dataType: 'number', label: 'Number' },
    { dataType: 'decimal', label: 'Decimal' },
    { dataType: 'enum', label: 'Choices' },
    { dataType: 'date', label: 'Date' },
    { dataType: 'bool', label: 'Yes/No' },
];

const columnTypeLabels: Record<ColumnDataType, string> = {
    text: 'Text',
    number: 'Number',
    decimal: 'Decimal',
    date: 'Date',
    bool: 'Yes/No',
    enum: 'Choices',
};

export function columnTypeLabel(dataType: ColumnDataType): string {
    return columnTypeLabels[dataType];
}

export function compareStrings(left: string, right: string): number {
    return left < right ? -1 : left > right ? 1 : 0;
}

/** Orders columns by position, then creation time, then id. */
export function compareColumnOrder(left: Column, right: Column): number {
    return left.position - right.position
        || compareStrings(left.createdAt, right.createdAt)
        || compareStrings(left.id, right.id);
}

/** Returns a sorted copy of the columns without mutating the input. */
export function orderColumns(columns: Column[]): Column[] {
    return [...columns].sort(compareColumnOrder);
}

/** The position after the last ordered column, or 1 when there are none. */
export function nextColumnPosition(columns: Column[]): number {
    if (columns.length === 0) return 1;
    const ordered = orderColumns(columns);
    return ordered[ordered.length - 1].position + 1;
}

/** A collection always keeps at least one column. */
export function canDeleteColumn(columns: Column[]): boolean {
    return columns.length > 1;
}

export interface ColumnPositionChange {
    columnId: string;
    position: number;
}

export interface ColumnReorderOutcome {
    columns: Column[];
    changes: ColumnPositionChange[];
}

/**
 * Moves a column one place up or down and rewrites positions as 1..n, reporting only the
 * columns whose stored position actually changed. Returns null when the id is absent.
 */
export function reorderColumns(
    columns: Column[],
    columnId: string,
    direction: 'up' | 'down',
): ColumnReorderOutcome | null {
    const ordered = orderColumns(columns);
    const index = ordered.findIndex((column) => column.id === columnId);
    if (index === -1) return null;

    const target = direction === 'up' ? index - 1 : index + 1;
    if (target >= 0 && target < ordered.length) {
        const current = ordered[index];
        ordered[index] = ordered[target];
        ordered[target] = current;
    }

    const changes: ColumnPositionChange[] = [];
    const positioned = ordered.map((column, positionIndex) => {
        const position = positionIndex + 1;
        if (column.position !== position) {
            changes.push({ columnId: column.id, position });
        }
        return { ...column, position };
    });

    return { columns: positioned, changes };
}

/** Appends a blank-labelled enum value with the supplied id without mutating the input. */
export function addEnumValue(values: ColumnEnumValue[], id: string): ColumnEnumValue[] {
    return [...values, { id, label: '' }];
}

/** Renames an enum value in place while keeping its id and position. */
export function renameEnumValue(
    values: ColumnEnumValue[],
    id: string,
    label: string,
): ColumnEnumValue[] {
    return values.map((value) => (value.id === id ? { ...value, label } : value));
}

/** Swaps an enum value one place up or down; boundary moves leave the order unchanged. */
export function moveEnumValue(
    values: ColumnEnumValue[],
    id: string,
    direction: 'up' | 'down',
): ColumnEnumValue[] {
    const result = [...values];
    const index = result.findIndex((value) => value.id === id);
    if (index === -1) return result;

    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= result.length) return result;

    const current = result[index];
    result[index] = result[target];
    result[target] = current;
    return result;
}

export function removeEnumValue(values: ColumnEnumValue[], id: string): ColumnEnumValue[] {
    return values.filter((value) => value.id !== id);
}

export function hasBlankEnumValueLabel(values: ColumnEnumValue[]): boolean {
    return values.some((value) => value.label.trim() === '');
}

/**
 * Trims enum value ids and labels. Returns null when any id or label is blank or when
 * ids repeat after trimming; an empty array is valid.
 */
export function normalizeEnumValues(values: ColumnEnumValue[]): ColumnEnumValue[] | null {
    const normalized: ColumnEnumValue[] = [];
    const seenIds = new Set<string>();
    for (const value of values) {
        const id = value.id.trim();
        const label = value.label.trim();
        if (!id || !label || seenIds.has(id)) return null;
        seenIds.add(id);
        normalized.push({ id, label });
    }
    return normalized;
}

/** Compares enum value arrays by order, id, and label, treating null/undefined as empty. */
export function enumValuesEqual(
    left: ColumnEnumValue[] | null | undefined,
    right: ColumnEnumValue[] | null | undefined,
): boolean {
    const leftValues = left ?? [];
    const rightValues = right ?? [];
    if (leftValues.length !== rightValues.length) return false;
    return leftValues.every((value, index) =>
        value.id === rightValues[index].id && value.label === rightValues[index].label,
    );
}

/** Number of entries whose cell in the given column holds the given enum value id. */
export function countEnumValueUsage(entries: EntryRow[], columnId: string, valueId: string): number {
    return entries.filter((row) => row.values[columnId] === valueId).length;
}
