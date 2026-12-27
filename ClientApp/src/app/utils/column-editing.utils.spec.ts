import { describe, expect, it } from 'vitest';

import { Column, ColumnDataType } from '../models/library.model';
import {
    COLUMN_CREATE_TYPES,
    canDeleteColumn,
    columnTypeLabel,
    compareColumnOrder,
    nextColumnPosition,
    orderColumns,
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

    it('maps every data type to a readable label and offers the five create types', () => {
        expect(columnTypeLabel('text')).toBe('Text');
        expect(columnTypeLabel('number')).toBe('Number');
        expect(columnTypeLabel('decimal')).toBe('Decimal');
        expect(columnTypeLabel('date')).toBe('Date');
        expect(columnTypeLabel('bool')).toBe('Yes/No');
        expect(columnTypeLabel('enum')).toBe('Enum');

        expect(COLUMN_CREATE_TYPES).toEqual([
            { dataType: 'text', label: 'Text' },
            { dataType: 'number', label: 'Number' },
            { dataType: 'decimal', label: 'Decimal' },
            { dataType: 'date', label: 'Date' },
            { dataType: 'bool', label: 'Yes/No' },
        ]);
    });
});
