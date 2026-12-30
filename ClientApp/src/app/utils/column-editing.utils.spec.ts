import { describe, expect, it } from 'vitest';

import { Column, ColumnDataType, ColumnEnumValue, EntryRow } from '../models/library.model';
import {
    COLUMN_CREATE_TYPES,
    addEnumValue,
    canDeleteColumn,
    columnTypeLabel,
    compareColumnOrder,
    countEnumValueUsage,
    enumValuesEqual,
    hasBlankEnumValueLabel,
    moveEnumValue,
    nextColumnPosition,
    normalizeEnumValues,
    orderColumns,
    removeEnumValue,
    renameEnumValue,
    reorderColumns,
} from './column-editing.utils';

function column(
    id: string,
    position: number,
    createdAt = '2026-12-27T10:00:00.000Z',
    dataType: ColumnDataType = 'text',
): Column {
    return {
        id,
        collectionId: 'collection-1',
        label: id,
        dataType,
        position,
        enumValues: null,
        createdAt,
    };
}

describe('column-editing.utils', () => {
    it('orders columns by position, then creation time, then id without mutating the input', () => {
        const birthdayFirst = column('column-b', 1, '2026-12-27T09:00:00.000Z');
        const birthdaySecond = column('column-a', 1, '2026-12-27T09:00:00.000Z');
        const laterSamePosition = column('column-c', 1, '2026-12-27T10:00:00.000Z');
        const secondPosition = column('column-d', 2, '2026-12-27T08:00:00.000Z');
        const input = [secondPosition, laterSamePosition, birthdayFirst, birthdaySecond];

        expect(orderColumns(input).map((entry) => entry.id)).toEqual([
            'column-a',
            'column-b',
            'column-c',
            'column-d',
        ]);
        expect(input.map((entry) => entry.id)).toEqual([
            'column-d',
            'column-c',
            'column-b',
            'column-a',
        ]);
        expect(compareColumnOrder(birthdayFirst, birthdaySecond)).toBeGreaterThan(0);
        expect(compareColumnOrder(secondPosition, laterSamePosition)).toBeGreaterThan(0);
    });

    it('returns the last ordered position plus one for nextColumnPosition and one when empty', () => {
        expect(nextColumnPosition([])).toBe(1);
        expect(nextColumnPosition([column('a', 1), column('b', 2)])).toBe(3);
        expect(nextColumnPosition([column('b', 3), column('a', 1)])).toBe(4);
    });

    it('only allows deleting a column when more than one remains', () => {
        expect(canDeleteColumn([])).toBe(false);
        expect(canDeleteColumn([column('a', 1)])).toBe(false);
        expect(canDeleteColumn([column('a', 1), column('b', 2)])).toBe(true);
    });

    it('swaps a column up and reports only the positions that changed', () => {
        const columns = [column('a', 1), column('b', 2), column('c', 3)];

        const outcome = reorderColumns(columns, 'b', 'up');

        expect(outcome).not.toBeNull();
        expect(outcome!.columns.map((entry) => [entry.id, entry.position])).toEqual([
            ['b', 1],
            ['a', 2],
            ['c', 3],
        ]);
        expect(outcome!.changes).toEqual([
            { columnId: 'b', position: 1 },
            { columnId: 'a', position: 2 },
        ]);
        expect(columns.map((entry) => [entry.id, entry.position])).toEqual([
            ['a', 1],
            ['b', 2],
            ['c', 3],
        ]);
    });

    it('swaps a column down and rewrites positions as 1..n', () => {
        const columns = [column('a', 1), column('b', 5), column('c', 9)];

        const outcome = reorderColumns(columns, 'a', 'down')!;

        expect(outcome.columns.map((entry) => [entry.id, entry.position])).toEqual([
            ['b', 1],
            ['a', 2],
            ['c', 3],
        ]);
        expect(outcome.changes).toEqual([
            { columnId: 'b', position: 1 },
            { columnId: 'a', position: 2 },
            { columnId: 'c', position: 3 },
        ]);
    });

    it('reports no changes for a boundary move when positions are already normalized', () => {
        const columns = [column('a', 1), column('b', 2)];

        const outcome = reorderColumns(columns, 'a', 'up')!;

        expect(outcome.columns.map((entry) => entry.id)).toEqual(['a', 'b']);
        expect(outcome.changes).toEqual([]);
    });

    it('normalizes duplicate positions on the next reorder even at a boundary', () => {
        const first = column('a', 1, '2026-12-27T09:00:00.000Z');
        const second = column('b', 1, '2026-12-27T10:00:00.000Z');
        const columns = [second, first];

        const outcome = reorderColumns(columns, 'a', 'up')!;

        expect(outcome.columns.map((entry) => [entry.id, entry.position])).toEqual([
            ['a', 1],
            ['b', 2],
        ]);
        expect(outcome.changes).toEqual([{ columnId: 'b', position: 2 }]);
    });

    it('resolves duplicate positions by order before moving', () => {
        const first = column('a', 1, '2026-12-27T09:00:00.000Z');
        const second = column('b', 1, '2026-12-27T10:00:00.000Z');
        const third = column('c', 2, '2026-12-27T08:00:00.000Z');

        const outcome = reorderColumns([third, second, first], 'b', 'up')!;

        expect(outcome.columns.map((entry) => [entry.id, entry.position])).toEqual([
            ['b', 1],
            ['a', 2],
            ['c', 3],
        ]);
        expect(outcome.changes).toEqual([
            { columnId: 'a', position: 2 },
            { columnId: 'c', position: 3 },
        ]);
    });

    it('returns null when the column id is not present', () => {
        expect(reorderColumns([column('a', 1)], 'missing', 'up')).toBeNull();
    });

    it('maps every data type to a readable label and offers the six create types', () => {
        expect(columnTypeLabel('text')).toBe('Text');
        expect(columnTypeLabel('number')).toBe('Number');
        expect(columnTypeLabel('decimal')).toBe('Decimal');
        expect(columnTypeLabel('date')).toBe('Date');
        expect(columnTypeLabel('bool')).toBe('Yes/No');
        expect(columnTypeLabel('enum')).toBe('Choices');

        expect(COLUMN_CREATE_TYPES).toEqual([
            { dataType: 'text', label: 'Text' },
            { dataType: 'number', label: 'Number' },
            { dataType: 'decimal', label: 'Decimal' },
            { dataType: 'enum', label: 'Choices' },
            { dataType: 'date', label: 'Date' },
            { dataType: 'bool', label: 'Yes/No' },
        ]);
    });
});

function enumValues(...entries: [string, string][]): ColumnEnumValue[] {
    return entries.map(([id, label]) => ({ id, label }));
}

function entryRow(id: string, values: EntryRow['values']): EntryRow {
    return {
        entry: { id, collectionId: 'collection-1', createdAt: '2026-12-27T10:00:00.000Z' },
        values,
    };
}

describe('enum editing helpers', () => {
    it('appends a blank value with the supplied id without mutating the input', () => {
        const input = enumValues(['m', 'M']);

        const result = addEnumValue(input, 'vg');

        expect(result).toEqual([{ id: 'm', label: 'M' }, { id: 'vg', label: '' }]);
        expect(input).toEqual([{ id: 'm', label: 'M' }]);
    });

    it('renames a value in place keeping its id and order', () => {
        const input = enumValues(['m', 'M'], ['vg', 'VG'], ['g', 'G']);

        const result = renameEnumValue(input, 'vg', 'Very Good');

        expect(result).toEqual([
            { id: 'm', label: 'M' },
            { id: 'vg', label: 'Very Good' },
            { id: 'g', label: 'G' },
        ]);
        expect(input[1].label).toBe('VG');
    });

    it('moves a value up and down while preserving ids', () => {
        const input = enumValues(['m', 'M'], ['nm', 'NM'], ['vg', 'VG']);

        expect(moveEnumValue(input, 'nm', 'up')).toEqual([
            { id: 'nm', label: 'NM' },
            { id: 'm', label: 'M' },
            { id: 'vg', label: 'VG' },
        ]);
        expect(moveEnumValue(input, 'nm', 'down')).toEqual([
            { id: 'm', label: 'M' },
            { id: 'vg', label: 'VG' },
            { id: 'nm', label: 'NM' },
        ]);
        expect(moveEnumValue(input, 'm', 'up').map((value) => value.id))
            .toEqual(['m', 'nm', 'vg']);
        expect(moveEnumValue(input, 'vg', 'down').map((value) => value.id))
            .toEqual(['m', 'nm', 'vg']);
    });

    it('removes only the target value', () => {
        const input = enumValues(['m', 'M'], ['nm', 'NM']);

        expect(removeEnumValue(input, 'm')).toEqual([{ id: 'nm', label: 'NM' }]);
        expect(removeEnumValue(input, 'missing')).toEqual(input);
    });

    it('detects blank enum labels', () => {
        expect(hasBlankEnumValueLabel([])).toBe(false);
        expect(hasBlankEnumValueLabel(enumValues(['m', 'M']))).toBe(false);
        expect(hasBlankEnumValueLabel(enumValues(['m', '  ']))).toBe(true);
    });

    it('normalizes enum values and rejects blank labels, blank ids, or duplicate ids', () => {
        expect(normalizeEnumValues([])).toEqual([]);
        expect(normalizeEnumValues([{ id: ' m ', label: ' M ' }, { id: 'vg', label: ' VG ' }]))
            .toEqual([{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }]);
        expect(normalizeEnumValues([{ id: 'm', label: 'M' }, { id: 'vg', label: '   ' }]))
            .toBeNull();
        expect(normalizeEnumValues([{ id: '  ', label: 'M' }])).toBeNull();
        expect(normalizeEnumValues([{ id: 'm', label: 'M' }, { id: ' m ', label: 'Other' }]))
            .toBeNull();
    });

    it('compares enum arrays with null and empty equivalent', () => {
        expect(enumValuesEqual(null, [])).toBe(true);
        expect(enumValuesEqual(undefined, [])).toBe(true);
        expect(enumValuesEqual(null, null)).toBe(true);
        expect(enumValuesEqual(enumValues(['m', 'M']), enumValues(['m', 'M']))).toBe(true);
        expect(enumValuesEqual(enumValues(['m', 'M']), enumValues(['m', 'Other']))).toBe(false);
        expect(enumValuesEqual(enumValues(['m', 'M'], ['vg', 'VG']), enumValues(['vg', 'VG'], ['m', 'M'])))
            .toBe(false);
    });

    it('counts only entries using the given value in the given column', () => {
        const entries = [
            entryRow('entry-1', { condition: 'm' }),
            entryRow('entry-2', { condition: 'vg' }),
            entryRow('entry-3', { condition: 'm', other: 'm' }),
            entryRow('entry-4', {}),
        ];

        expect(countEnumValueUsage(entries, 'condition', 'm')).toBe(2);
        expect(countEnumValueUsage(entries, 'condition', 'vg')).toBe(1);
        expect(countEnumValueUsage(entries, 'condition', 'gone')).toBe(0);
        expect(countEnumValueUsage(entries, 'other', 'm')).toBe(1);
    });
});
