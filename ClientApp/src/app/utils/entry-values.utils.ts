import { CellValue, CellValues, Column } from '../models/library.model';

const wholeNumberPattern = /^-?\d+$/;
const decimalPattern = /^-?\d+(\.\d{1,6})?$/;
const calendarDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(year: number): boolean {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** True for a strict `YYYY-MM-DD` string naming a real calendar date, using pure arithmetic. */
export function isValidCalendarDate(text: string): boolean {
    const match = calendarDatePattern.exec(text);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12) return false;
    const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day >= 1 && day <= daysInMonth[month - 1];
}

/** Counts the decimal places of a finite number, including exponent notation. */
export function decimalPlaces(value: number): number {
    if (!Number.isFinite(value)) return Number.POSITIVE_INFINITY;
    const text = Math.abs(value).toString();
    const [mantissa, exponentPart] = text.split('e');
    const exponent = exponentPart ? Number(exponentPart) : 0;
    const dotIndex = mantissa.indexOf('.');
    const fractionLength = dotIndex === -1 ? 0 : mantissa.length - dotIndex - 1;
    return Math.max(0, fractionLength - exponent);
}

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
        case 'number': {
            if (typeof value !== 'number' || !Number.isSafeInteger(value)) return undefined;
            return value;
        }
        case 'decimal': {
            if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
            return decimalPlaces(value) <= 6 ? value : undefined;
        }
        case 'date': {
            if (typeof value !== 'string') return undefined;
            const trimmed = value.trim();
            return isValidCalendarDate(trimmed) ? trimmed : undefined;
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
    if (column.dataType === 'enum') {
        const allowed = column.enumValues ?? [];
        return typeof value === 'string' && allowed.some((entry) => entry.id === value)
            ? value
            : '';
    }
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
            case 'number': {
                if (!wholeNumberPattern.test(raw) || !Number.isSafeInteger(Number(raw))) {
                    errors[column.id] = 'Enter a whole number.';
                    break;
                }
                values[column.id] = Number(raw);
                break;
            }
            case 'decimal': {
                const parsed = Number(raw);
                if (!decimalPattern.test(raw) || !Number.isFinite(parsed)) {
                    errors[column.id] = 'Enter a number with up to 6 decimal places.';
                    break;
                }
                values[column.id] = parsed;
                break;
            }
            case 'date': {
                if (!isValidCalendarDate(raw)) {
                    errors[column.id] = 'Enter a valid date (YYYY-MM-DD).';
                    break;
                }
                values[column.id] = raw;
                break;
            }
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
