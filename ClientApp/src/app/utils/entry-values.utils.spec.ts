import { describe, expect, it } from 'vitest';

import { Column, ColumnDataType } from '../models/library.model';
import {
    buildEntryValues,
    decimalPlaces,
    formatCellValue,
    isValidCalendarDate,
    normalizeCellValue,
    toDraftValue,
} from './entry-values.utils';

function column(dataType: ColumnDataType, overrides: Partial<Column> = {}): Column {
    return {
        id: `column-${dataType}`,
        collectionId: 'collection-1',
        label: dataType,
        dataType,
        position: 1,
        enumValues: dataType === 'enum'
            ? [{ id: 'm', label: 'M' }, { id: 'nm', label: 'NM' }]
            : null,
        createdAt: '2026-12-27T10:00:00.000Z',
        ...overrides,
    };
}

describe('normalizeCellValue', () => {
    it('trims text and treats blank text as empty', () => {
        const text = column('text');
        expect(normalizeCellValue(text, '  Dark Side  ')).toBe('Dark Side');
        expect(normalizeCellValue(text, '   ')).toBeUndefined();
        expect(normalizeCellValue(text, '')).toBeUndefined();
        expect(normalizeCellValue(text, null)).toBeUndefined();
        expect(normalizeCellValue(text, 42)).toBeUndefined();
    });

    it('accepts only whole safe integers for number columns', () => {
        const number = column('number');
        expect(normalizeCellValue(number, 0)).toBe(0);
        expect(normalizeCellValue(number, 1973)).toBe(1973);
        expect(normalizeCellValue(number, -7)).toBe(-7);
        expect(normalizeCellValue(number, 12.5)).toBeUndefined();
        expect(normalizeCellValue(number, Number.MAX_SAFE_INTEGER + 1)).toBeUndefined();
        expect(normalizeCellValue(number, Number.NaN)).toBeUndefined();
        expect(normalizeCellValue(number, Number.POSITIVE_INFINITY)).toBeUndefined();
        expect(normalizeCellValue(number, '12')).toBeUndefined();
        expect(normalizeCellValue(number, null)).toBeUndefined();
    });

    it('accepts finite decimals with at most six decimal places', () => {
        const decimal = column('decimal');
        expect(normalizeCellValue(decimal, 0)).toBe(0);
        expect(normalizeCellValue(decimal, 9.99)).toBe(9.99);
        expect(normalizeCellValue(decimal, 0.000001)).toBe(0.000001);
        expect(normalizeCellValue(decimal, 1.2345678)).toBeUndefined();
        expect(normalizeCellValue(decimal, Number.NaN)).toBeUndefined();
        expect(normalizeCellValue(decimal, Number.POSITIVE_INFINITY)).toBeUndefined();
        expect(normalizeCellValue(decimal, '12')).toBeUndefined();
        expect(normalizeCellValue(decimal, null)).toBeUndefined();
    });

    it('keeps only real calendar dates without timezone conversion', () => {
        const date = column('date');
        expect(normalizeCellValue(date, '2026-12-27')).toBe('2026-12-27');
        expect(normalizeCellValue(date, '2028-02-29')).toBe('2028-02-29');
        expect(normalizeCellValue(date, '2026-02-30')).toBeUndefined();
        expect(normalizeCellValue(date, '2026-13-01')).toBeUndefined();
        expect(normalizeCellValue(date, '2026-2-3')).toBeUndefined();
        expect(normalizeCellValue(date, '  ')).toBeUndefined();
        expect(normalizeCellValue(date, ' 2026-12-27 ')).toBe('2026-12-27');
        expect(normalizeCellValue(date, 20261227)).toBeUndefined();
    });

    it('accepts enum ids present in the column values only', () => {
        const enumColumn = column('enum');
        expect(normalizeCellValue(enumColumn, 'm')).toBe('m');
        expect(normalizeCellValue(enumColumn, 'missing')).toBeUndefined();
        expect(normalizeCellValue(enumColumn, '')).toBeUndefined();
        expect(normalizeCellValue(column('enum', { enumValues: null }), 'm')).toBeUndefined();
    });

    it('reads bool true only and treats false as empty', () => {
        const bool = column('bool');
        expect(normalizeCellValue(bool, true)).toBe(true);
        expect(normalizeCellValue(bool, false)).toBeUndefined();
        expect(normalizeCellValue(bool, null)).toBeUndefined();
        expect(normalizeCellValue(bool, 'true')).toBeUndefined();
    });
});

describe('isValidCalendarDate', () => {
    it('accepts real calendar dates including leap days', () => {
        expect(isValidCalendarDate('2026-12-27')).toBe(true);
        expect(isValidCalendarDate('2028-02-29')).toBe(true);
        expect(isValidCalendarDate('2000-02-29')).toBe(true);
        expect(isValidCalendarDate('2026-01-31')).toBe(true);
    });

    it('rejects impossible dates and malformed shapes', () => {
        expect(isValidCalendarDate('2026-02-30')).toBe(false);
        expect(isValidCalendarDate('2026-02-29')).toBe(false);
        expect(isValidCalendarDate('1900-02-29')).toBe(false);
        expect(isValidCalendarDate('2026-13-01')).toBe(false);
        expect(isValidCalendarDate('2026-00-10')).toBe(false);
        expect(isValidCalendarDate('2026-04-31')).toBe(false);
        expect(isValidCalendarDate('2026-2-3')).toBe(false);
        expect(isValidCalendarDate('27-12-2026')).toBe(false);
        expect(isValidCalendarDate('')).toBe(false);
    });
});

describe('decimalPlaces', () => {
    it('counts finite decimal places including exponent notation', () => {
        expect(decimalPlaces(0)).toBe(0);
        expect(decimalPlaces(9.99)).toBe(2);
        expect(decimalPlaces(0.000001)).toBe(6);
        expect(decimalPlaces(1.2345678)).toBe(7);
        expect(decimalPlaces(1e-7)).toBe(7);
        expect(decimalPlaces(1e3)).toBe(0);
        expect(decimalPlaces(-2.5)).toBe(1);
    });
});

describe('toDraftValue', () => {
    it('returns blank strings for empty non-bool values and false for bool', () => {
        expect(toDraftValue(column('text'), undefined)).toBe('');
        expect(toDraftValue(column('number'), undefined)).toBe('');
        expect(toDraftValue(column('decimal'), undefined)).toBe('');
        expect(toDraftValue(column('date'), undefined)).toBe('');
        expect(toDraftValue(column('enum'), undefined)).toBe('');
        expect(toDraftValue(column('bool'), undefined)).toBe(false);
        expect(toDraftValue(column('bool'), true)).toBe(true);
    });

    it('stringifies numbers and keeps text, date, and enum ids', () => {
        expect(toDraftValue(column('number'), 0)).toBe('0');
        expect(toDraftValue(column('decimal'), 2.5)).toBe('2.5');
        expect(toDraftValue(column('text'), 'Dark Side')).toBe('Dark Side');
        expect(toDraftValue(column('date'), '2026-12-27')).toBe('2026-12-27');
        expect(toDraftValue(column('enum'), 'nm')).toBe('nm');
    });

    it('keeps a valid enum id and returns blank for a stale id or missing enum values', () => {
        expect(toDraftValue(column('enum'), 'm')).toBe('m');
        expect(toDraftValue(column('enum'), 'gone')).toBe('');
        expect(toDraftValue(column('enum', { enumValues: null }), 'm')).toBe('');
        expect(toDraftValue(column('enum', { enumValues: [] }), 'm')).toBe('');
    });
});

describe('buildEntryValues', () => {
    it('treats blank fields as empty and reports the entry as empty', () => {
        const columns = [column('text'), column('bool')];
        const result = buildEntryValues(columns, { 'column-text': '   ', 'column-bool': false });
        expect(result.values).toEqual({});
        expect(result.errors).toEqual({});
        expect(result.isEmpty).toBe(true);
    });

    it('normalizes typed drafts into domain values', () => {
        const columns = [
            column('text', { id: 'text' }),
            column('number', { id: 'number' }),
            column('decimal', { id: 'decimal' }),
            column('date', { id: 'date' }),
            column('enum', { id: 'enum' }),
            column('bool', { id: 'bool' }),
        ];
        const result = buildEntryValues(columns, {
            text: '  Dark Side  ',
            number: ' 1973 ',
            decimal: ' 9.99 ',
            date: '2026-12-27',
            enum: 'nm',
            bool: true,
        });
        expect(result.errors).toEqual({});
        expect(result.isEmpty).toBe(false);
        expect(result.values).toEqual({
            text: 'Dark Side',
            number: 1973,
            decimal: 9.99,
            date: '2026-12-27',
            enum: 'nm',
            bool: true,
        });
    });

    it('drops enum drafts that are not one of the column values', () => {
        const columns = [column('enum', { id: 'enum' })];
        const result = buildEntryValues(columns, { enum: 'gone' });
        expect(result.values).toEqual({});
        expect(result.errors).toEqual({});
        expect(result.isEmpty).toBe(true);
    });

    it('accepts whole numbers and rejects non-integers, non-numeric input, and unsafe integers', () => {
        const number = column('number', { id: 'number' });
        expect(buildEntryValues([number], { number: ' 2026 ' }).values).toEqual({ number: 2026 });
        expect(buildEntryValues([number], { number: '-7' }).values).toEqual({ number: -7 });

        for (const draft of ['2.5', 'abc', '1e3', '9007199254740992']) {
            const result = buildEntryValues([number], { number: draft });
            expect(result.errors['number']).toBe('Enter a whole number.');
            expect(result.values).toEqual({});
        }
    });

    it('accepts decimals up to six places and rejects more, non-numeric, or exponent input', () => {
        const decimal = column('decimal', { id: 'decimal' });
        expect(buildEntryValues([decimal], { decimal: ' 9.99 ' }).values).toEqual({ decimal: 9.99 });
        expect(buildEntryValues([decimal], { decimal: '0.000001' }).values)
            .toEqual({ decimal: 0.000001 });

        for (const draft of ['1.2345678', 'abc', '1e3']) {
            const result = buildEntryValues([decimal], { decimal: draft });
            expect(result.errors['decimal']).toBe('Enter a number with up to 6 decimal places.');
            expect(result.values).toEqual({});
        }
    });

    it('keeps valid dates as YYYY-MM-DD strings and rejects invalid calendar dates', () => {
        const date = column('date', { id: 'date' });
        expect(buildEntryValues([date], { date: '2026-12-27' }).values)
            .toEqual({ date: '2026-12-27' });
        expect(buildEntryValues([date], { date: '2028-02-29' }).values)
            .toEqual({ date: '2028-02-29' });

        for (const draft of ['2026-02-30', '2026-13-01', '2026-2-3', '27-12-2026']) {
            const result = buildEntryValues([date], { date: draft });
            expect(result.errors['date']).toBe('Enter a valid date (YYYY-MM-DD).');
            expect(result.values).toEqual({});
        }
    });

    it('keeps valid fields and reports errors per field without writing invalid ones', () => {
        const columns = [
            column('number', { id: 'number' }),
            column('text', { id: 'text' }),
        ];
        const result = buildEntryValues(columns, { number: 'not-a-number', text: 'ok' });
        expect(result.errors['number']).toBeTruthy();
        expect(result.values).toEqual({ text: 'ok' });
        expect(result.isEmpty).toBe(false);
    });
});

describe('formatCellValue', () => {
    it('formats every type for display and renders empty as blank', () => {
        expect(formatCellValue(column('text'), 'Dark Side')).toBe('Dark Side');
        expect(formatCellValue(column('number'), 0)).toBe('0');
        expect(formatCellValue(column('decimal'), 2.5)).toBe('2.5');
        expect(formatCellValue(column('date'), '2026-12-27')).toBe('2026-12-27');
        expect(formatCellValue(column('enum'), 'nm')).toBe('NM');
        expect(formatCellValue(column('enum'), 'gone')).toBe('');
        expect(formatCellValue(column('bool'), true)).toBe('Yes');
        expect(formatCellValue(column('bool'), undefined)).toBe('');
        expect(formatCellValue(column('text'), undefined)).toBe('');
    });
});
