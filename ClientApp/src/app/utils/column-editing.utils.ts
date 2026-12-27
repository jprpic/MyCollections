import { Column, ColumnCreateDataType, ColumnDataType } from '../models/library.model';

export const COLUMN_CREATE_TYPES: { dataType: ColumnCreateDataType; label: string }[] = [
    { dataType: 'text', label: 'Text' },
    { dataType: 'number', label: 'Number' },
    { dataType: 'decimal', label: 'Decimal' },
    { dataType: 'date', label: 'Date' },
    { dataType: 'bool', label: 'Yes/No' },
];

const columnTypeLabels: Record<ColumnDataType, string> = {
    text: 'Text',
    number: 'Number',
    decimal: 'Decimal',
    date: 'Date',
    bool: 'Yes/No',
    enum: 'Enum',
};

export function columnTypeLabel(dataType: ColumnDataType): string {
    return columnTypeLabels[dataType];
}

function compareStrings(left: string, right: string): number {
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
