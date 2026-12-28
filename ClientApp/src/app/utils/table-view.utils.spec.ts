import { describe, expect, it } from 'vitest';

import { Column, ColumnDataType, EntryRow } from '../models/library.model';
import {
    activeFilterChips,
    applyTableView,
    clearAllFilters,
    clearFilter,
    defaultViewState,
    reconcileViewState,
    resolveSort,
    setTextFilter,
    toggleEnumFilterValue,
    toggleSort,
} from './table-view.utils';

function column(
    id: string,
    position: number,
    dataType: ColumnDataType = 'text',
    label = id,
    enumValues: { id: string; label: string }[] | null = null,
): Column {
    return {
        id,
        collectionId: 'collection-1',
        label,
        dataType,
        position,
        enumValues,
        createdAt: '2026-12-27T10:00:00.000Z',
    };
}

function row(
    id: string,
    values: EntryRow['values'],
    createdAt = '2026-12-27T10:05:00.000Z',
): EntryRow {
    return {
        entry: { id, collectionId: 'collection-1', createdAt },
        values,
    };
}

const conditionValues = [
    { id: 'm', label: 'M' },
    { id: 'nm', label: 'NM' },
    { id: 'vg', label: 'VG' },
];

describe('table-view.utils', () => {
    describe('default sort and resolveSort', () => {
        it('resolves null sort to the first column by column order ascending', () => {
            const second = column('b', 2);
            const first = column('a', 1);

            expect(resolveSort([second, first], defaultViewState())).toEqual({
                columnId: 'a',
                direction: 'asc',
            });
        });

        it('returns null when there are no columns', () => {
            expect(resolveSort([], defaultViewState())).toBeNull();
        });

        it('applies the default sort to entries on the first column ascending', () => {
            const columns = [column('name', 1), column('artist', 2)];
            const entries = [
                row('e1', { name: 'wish' }),
                row('e2', { name: 'Dark Side' }),
                row('e3', {}),
                row('e4', { name: 'abbey' }),
            ];

            expect(applyTableView(columns, entries, defaultViewState()).map((r) => r.entry.id))
                .toEqual(['e4', 'e2', 'e1', 'e3']);
        });
    });

    describe('toggleSort', () => {
        const columns = [column('a', 1), column('b', 2)];

        it('flips the first column default sort to descending', () => {
            const state = toggleSort(columns, defaultViewState(), 'a');

            expect(state.sort).toEqual({ columnId: 'a', direction: 'desc' });
        });

        it('toggles ascending and descending on the same column', () => {
            const ascending = toggleSort(columns, defaultViewState(), 'b');
            expect(ascending.sort).toEqual({ columnId: 'b', direction: 'asc' });

            const descending = toggleSort(columns, ascending, 'b');
            expect(descending.sort).toEqual({ columnId: 'b', direction: 'desc' });

            const back = toggleSort(columns, descending, 'b');
            expect(back.sort).toEqual({ columnId: 'b', direction: 'asc' });
        });

        it('starts ascending when switching to another column', () => {
            const state = { ...defaultViewState(), sort: { columnId: 'a', direction: 'desc' as const } };

            expect(toggleSort(columns, state, 'b').sort).toEqual({
                columnId: 'b',
                direction: 'asc',
            });
        });

        it('leaves the state unchanged for an absent column', () => {
            const state = { ...defaultViewState(), sort: { columnId: 'a', direction: 'desc' as const } };

            expect(toggleSort(columns, state, 'missing')).toBe(state);
        });
    });

    describe('comparators', () => {
        it('sorts text alphabetically and case-insensitively with creation-time tiebreak', () => {
            const columns = [column('name', 1)];
            const entries = [
                row('e1', { name: 'banana' }, '2026-12-27T10:01:00.000Z'),
                row('e2', { name: 'Apple' }, '2026-12-27T10:03:00.000Z'),
                row('e3', { name: 'apple' }, '2026-12-27T10:02:00.000Z'),
            ];

            expect(applyTableView(columns, entries, defaultViewState()).map((r) => r.entry.id))
                .toEqual(['e3', 'e2', 'e1']);
        });

        it('sorts number and decimal columns numerically', () => {
            const numberColumns = [column('n', 1, 'number')];
            const numberEntries = [
                row('e1', { n: 10 }),
                row('e2', { n: 2 }),
                row('e3', { n: -3 }),
            ];
            expect(applyTableView(numberColumns, numberEntries, defaultViewState())
                .map((r) => r.entry.id)).toEqual(['e3', 'e2', 'e1']);

            const decimalColumns = [column('d', 1, 'decimal')];
            const decimalEntries = [
                row('e1', { d: 1.5 }),
                row('e2', { d: 1.25 }),
                row('e3', { d: 1.125 }),
            ];
            expect(applyTableView(decimalColumns, decimalEntries, defaultViewState())
                .map((r) => r.entry.id)).toEqual(['e3', 'e2', 'e1']);
        });

        it('sorts enum columns by enum value order and treats stale ids as missing', () => {
            const columns = [column('c', 1, 'enum', 'Condition', conditionValues)];
            const entries = [
                row('e1', { c: 'vg' }),
                row('e2', { c: 'm' }),
                row('e3', { c: 'stale-id' }),
                row('e4', { c: 'nm' }),
            ];

            expect(applyTableView(columns, entries, defaultViewState()).map((r) => r.entry.id))
                .toEqual(['e2', 'e4', 'e1', 'e3']);
        });

        it('sorts date columns oldest first', () => {
            const columns = [column('d', 1, 'date')];
            const entries = [
                row('e1', { d: '2026-05-01' }),
                row('e2', { d: '2025-12-31' }),
                row('e3', { d: '2026-01-01' }),
            ];

            expect(applyTableView(columns, entries, defaultViewState()).map((r) => r.entry.id))
                .toEqual(['e2', 'e3', 'e1']);
        });

        it('sorts bool false before true, with absent cells last', () => {
            const columns = [column('b', 1, 'bool')];
            const entries = [
                row('e1', { b: true }),
                row('e2', {}),
                row('e3', { b: false }),
            ];

            expect(applyTableView(columns, entries, defaultViewState()).map((r) => r.entry.id))
                .toEqual(['e3', 'e1', 'e2']);
        });
    });

    describe('descending, blanks, and tiebreaks', () => {
        const columns = [column('name', 1)];
        const entries = [
            row('e1', { name: 'alpha' }, '2026-12-27T10:02:00.000Z'),
            row('e2', { name: 'beta' }, '2026-12-27T10:01:00.000Z'),
            row('e3', {}, '2026-12-27T10:00:00.000Z'),
            row('e4', {}, '2026-12-27T10:03:00.000Z'),
        ];

        it('places blanks last and keeps ties oldest first', () => {
            const state = { ...defaultViewState(), sort: { columnId: 'name', direction: 'desc' as const } };

            // Ascending values reversed, ties (including blanks) still oldest first.
            expect(applyTableView(columns, entries, state).map((r) => r.entry.id))
                .toEqual(['e2', 'e1', 'e3', 'e4']);
        });

        it('keeps creation-time tiebreak oldest first in descending on equal values', () => {
            const equalEntries = [
                row('e1', { name: 'same' }, '2026-12-27T10:02:00.000Z'),
                row('e2', { name: 'same' }, '2026-12-27T10:01:00.000Z'),
            ];
            const state = { ...defaultViewState(), sort: { columnId: 'name', direction: 'desc' as const } };

            expect(applyTableView(columns, equalEntries, state).map((r) => r.entry.id))
                .toEqual(['e2', 'e1']);
        });

        it('tiebreaks by id when creation times match', () => {
            const sameTime = '2026-12-27T10:00:00.000Z';
            const sameEntries = [
                row('b', { name: 'same' }, sameTime),
                row('a', { name: 'same' }, sameTime),
            ];

            expect(applyTableView(columns, sameEntries, defaultViewState()).map((r) => r.entry.id))
                .toEqual(['a', 'b']);
        });
    });

    describe('filters', () => {
        const nameColumn = column('name', 1, 'text', 'Name');
        const conditionColumn = column('condition', 2, 'enum', 'Condition', conditionValues);
        const columns = [nameColumn, conditionColumn];
        const entries = [
            row('e1', { name: 'Dark Side', condition: 'm' }),
            row('e2', { name: 'dark side of the moon', condition: 'vg' }),
            row('e3', { name: 'Wish You Were Here', condition: 'nm' }),
            row('e4', { name: 'Darker', condition: 'm' }),
            row('e5', { name: 'No condition' }),
        ];

        it('filters text case-insensitively by starts-with and ignores blanks', () => {
            const state = setTextFilter(defaultViewState(), 'name', '  DaRk  ');

            expect(state.filters['name']).toEqual({ kind: 'text', startsWith: 'DaRk' });
            expect(applyTableView(columns, entries, state).map((r) => r.entry.id))
                .toEqual(['e1', 'e2', 'e4']);
        });

        it('removes the text filter when the input is blank', () => {
            const filtered = setTextFilter(defaultViewState(), 'name', 'dark');
            const cleared = setTextFilter(filtered, 'name', '   ');

            expect(cleared.filters).toEqual({});
        });

        it('filters enum columns by multi-select value ids and removes the filter when empty', () => {
            const one = toggleEnumFilterValue(defaultViewState(), 'condition', 'm');
            expect(one.filters['condition']).toEqual({ kind: 'enum', valueIds: ['m'] });
            expect(applyTableView(columns, entries, one).map((r) => r.entry.id))
                .toEqual(['e1', 'e4']);

            const two = toggleEnumFilterValue(one, 'condition', 'vg');
            expect(applyTableView(columns, entries, two).map((r) => r.entry.id))
                .toEqual(['e1', 'e2', 'e4']);

            const backToOne = toggleEnumFilterValue(two, 'condition', 'm');
            expect(backToOne.filters['condition']).toEqual({ kind: 'enum', valueIds: ['vg'] });

            const none = toggleEnumFilterValue(backToOne, 'condition', 'vg');
            expect(none.filters).toEqual({});
        });

        it('combines filters on different columns with AND', () => {
            const textState = setTextFilter(defaultViewState(), 'name', 'dark');
            const state = toggleEnumFilterValue(textState, 'condition', 'vg');

            expect(applyTableView(columns, entries, state).map((r) => r.entry.id)).toEqual(['e2']);
        });

        it('ignores filters for absent columns or wrong column kinds', () => {
            const state = {
                sort: null,
                filters: {
                    missing: { kind: 'text' as const, startsWith: 'x' },
                    condition: { kind: 'text' as const, startsWith: 'M' },
                    name: { kind: 'enum' as const, valueIds: ['m'] },
                    unknownId: { kind: 'enum' as const, valueIds: [] },
                },
            };

            expect(applyTableView(columns, entries, state)).toHaveLength(entries.length);
        });
    });

    describe('clearing and chips', () => {
        const nameColumn = column('name', 1, 'text', 'Name');
        const conditionColumn = column('condition', 2, 'enum', 'Condition', conditionValues);

        it('clears one filter and all filters while preserving sort', () => {
            const sorted = toggleSort([nameColumn, conditionColumn], defaultViewState(), 'condition');
            const filteredText = setTextFilter(sorted, 'name', 'dark');
            const filteredEnum = toggleEnumFilterValue(filteredText, 'condition', 'vg');

            const clearedOne = clearFilter(filteredEnum, 'name');
            expect(clearedOne.sort).toEqual({ columnId: 'condition', direction: 'asc' });
            expect(clearedOne.filters).toEqual({
                condition: { kind: 'enum', valueIds: ['vg'] },
            });

            const clearedAll = clearAllFilters(filteredEnum);
            expect(clearedAll.sort).toEqual({ columnId: 'condition', direction: 'asc' });
            expect(clearedAll.filters).toEqual({});
        });

        it('builds chips in column order with readable labels', () => {
            const columns = [conditionColumn, nameColumn];
            const textState = setTextFilter(defaultViewState(), 'name', 'dark');
            const state = toggleEnumFilterValue(
                toggleEnumFilterValue(textState, 'condition', 'vg'),
                'condition',
                'm',
            );

            expect(activeFilterChips(columns, state)).toEqual([
                { columnId: 'name', columnLabel: 'Name', label: 'Name: starts with "dark"' },
                { columnId: 'condition', columnLabel: 'Condition', label: 'Condition: M, VG' },
            ]);
        });
    });

    describe('reconcileViewState', () => {
        const nameColumn = column('name', 1, 'text', 'Name');
        const conditionColumn = column('condition', 2, 'enum', 'Condition', conditionValues);

        it('resets an explicit sort on a deleted column to default', () => {
            const state = { ...defaultViewState(), sort: { columnId: 'gone', direction: 'desc' as const } };

            expect(reconcileViewState([nameColumn], state).sort).toBeNull();
        });

        it('keeps a valid explicit sort', () => {
            const state = { ...defaultViewState(), sort: { columnId: 'name', direction: 'desc' as const } };

            expect(reconcileViewState([nameColumn], state).sort)
                .toEqual({ columnId: 'name', direction: 'desc' });
        });

        it('drops filters for deleted or wrong-type columns and stale enum ids', () => {
            const state = {
                sort: null,
                filters: {
                    gone: { kind: 'text' as const, startsWith: 'x' },
                    name: { kind: 'text' as const, startsWith: 'dark' },
                    condition: { kind: 'enum' as const, valueIds: ['vg', 'removed'] },
                },
            };
            const renamed = {
                ...conditionColumn,
                enumValues: [{ id: 'vg', label: 'Very Good' }, { id: 'm', label: 'M' }],
            };

            expect(reconcileViewState([nameColumn, renamed], state)).toEqual({
                sort: null,
                filters: {
                    name: { kind: 'text', startsWith: 'dark' },
                    condition: { kind: 'enum', valueIds: ['vg'] },
                },
            });
        });

        it('drops an enum filter whose values were all removed', () => {
            const state = {
                sort: null,
                filters: {
                    condition: { kind: 'enum' as const, valueIds: ['removed'] },
                },
            };

            expect(reconcileViewState([nameColumn, conditionColumn], state).filters).toEqual({});
        });

        it('reflects renamed column and enum labels in chips', () => {
            const state = {
                sort: null,
                filters: {
                    condition: { kind: 'enum' as const, valueIds: ['vg'] },
                },
            };
            const renamed = {
                ...conditionColumn,
                label: 'Grade',
                enumValues: [{ id: 'vg', label: 'Very Good' }],
            };

            expect(activeFilterChips([nameColumn, renamed], state)).toEqual([
                { columnId: 'condition', columnLabel: 'Grade', label: 'Grade: Very Good' },
            ]);
        });
    });

    it('returns a new sorted array for export with no filters and does not mutate input', () => {
        const columns = [column('name', 1)];
        const entries = [row('e1', { name: 'beta' }), row('e2', { name: 'alpha' })];
        const state = { ...defaultViewState(), sort: { columnId: 'name', direction: 'desc' as const } };

        const result = applyTableView(columns, entries, state);

        expect(result.map((r) => r.entry.id)).toEqual(['e1', 'e2']);
        expect(entries.map((r) => r.entry.id)).toEqual(['e1', 'e2']);
    });
});
