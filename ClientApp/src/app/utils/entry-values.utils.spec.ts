import { describe, expect, it } from 'vitest';

import { Column, ColumnDataType } from '../models/library.model';
import {
    buildEntryValues,
    formatCellValue,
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

    it('accepts only finite numbers for number and decimal columns', () => {
        for (const dataType of ['number', 'decimal'] as const) {
            const numeric = column(dataType);
            expect(normalizeCellValue(numeric, 0)).toBe(0);
            expect(normalizeCellValue(numeric, 12.5)).toBe(12.5);
            expect(normalizeCellValue(numeric, Number.NaN)).toBeUndefined();
            expect(normalizeCellValue(numeric, Number.POSITIVE_INFINITY)).toBeUndefined();
            expect(normalizeCellValue(numeric, '12')).toBeUndefined();
            expect(normalizeCellValue(numeric, null)).toBeUndefined();
        }
    });

    it('keeps a non-empty date string', () => {
        const date = column('date');
        expect(normalizeCellValue(date, '2026-12-27')).toBe('2026-12-27');
        expect(normalizeCellValue(date, '  ')).toBeUndefined();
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

    it('reports an inline error for a non-finite number or decimal', () => {
        const columns = [column('number', { id: 'number' }), column('text', { id: 'text' })];
        const result = buildEntryValues(columns, { number: 'not-a-number', text: 'ok' });
        expect(result.errors['number']).toBeTruthy();
        expect(result.values).toEqual({ text: 'ok' });
        expect(result.isEmpty).toBe(false);

        const decimal = buildEntryValues([column('decimal', { id: 'decimal' })], { decimal: '1e999' });
        expect(decimal.errors['decimal']).toBeTruthy();
        expect(decimal.values).toEqual({});
        expect(decimal.isEmpty).toBe(true);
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
