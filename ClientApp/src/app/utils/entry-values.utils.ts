import { CellValue, CellValues, Column } from '../models/library.model';

/**
 * Normalizes a value into a typed, non-empty domain cell value, or `undefined` for
 * empty/invalid input. Used for both stored-record reads and write normalization.
 */
export function normalizeCellValue(column: Column, value: unknown): CellValue | undefined {
    switch (column.dataType) {
        case 'text': {
            if (typeof value !== 'string') return undefined;
            const trimmed = value.trim();
            return trimmed === '' ? undefined : trimmed;
        }
        case 'number':
        case 'decimal': {
            if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
            return value;
        }
        case 'date': {
            if (typeof value !== 'string') return undefined;
            const trimmed = value.trim();
            return trimmed === '' ? undefined : trimmed;
        }
        case 'enum': {
            if (typeof value !== 'string') return undefined;
            const allowed = column.enumValues ?? [];
            return allowed.some((entry) => entry.id === value) ? value : undefined;
        }
        case 'bool':
            return value === true ? true : undefined;
        default:
            return undefined;
    }
}

/** Initial row-form draft value for a column. */
export function toDraftValue(column: Column, value: CellValue | undefined): string | boolean {
    if (column.dataType === 'bool') return value === true;
    if (value === undefined) return '';
    return String(value);
}

export interface BuiltEntryValues {
    values: CellValues;
    errors: Record<string, string>;
    isEmpty: boolean;
}

/** Converts row-form drafts into normalized values plus per-column validation errors. */
export function buildEntryValues(
    columns: Column[],
    drafts: Record<string, string | boolean>,
): BuiltEntryValues {
    const values: CellValues = {};
    const errors: Record<string, string> = {};

    for (const column of columns) {
        const draft = drafts[column.id];
        if (column.dataType === 'bool') {
            if (draft === true) values[column.id] = true;
            continue;
        }

        const raw = typeof draft === 'string' ? draft.trim() : '';
        if (raw === '') continue;

        switch (column.dataType) {
            case 'text':
                values[column.id] = raw;
                break;
            case 'number':
            case 'decimal': {
                const parsed = Number(raw);
                if (!Number.isFinite(parsed)) {
                    errors[column.id] = 'Enter a valid number.';
                    break;
                }
                values[column.id] = parsed;
                break;
            }
            case 'date':
                values[column.id] = raw;
                break;
            case 'enum': {
                const allowed = column.enumValues ?? [];
                if (allowed.some((entry) => entry.id === raw)) values[column.id] = raw;
                break;
            }
        }
    }

    return { values, errors, isEmpty: Object.keys(values).length === 0 };
}

/** Display text for a cell value in the table and cards; empty renders blank. */
export function formatCellValue(column: Column, value: CellValue | undefined): string {
    if (value === undefined) return '';
    switch (column.dataType) {
        case 'text':
        case 'date':
            return typeof value === 'string' ? value : '';
        case 'number':
        case 'decimal':
            return typeof value === 'number' ? String(value) : '';
        case 'enum': {
            if (typeof value !== 'string') return '';
            const match = (column.enumValues ?? []).find((entry) => entry.id === value);
            return match ? match.label : '';
        }
        case 'bool':
            return value === true ? 'Yes' : '';
        default:
            return '';
    }
}
