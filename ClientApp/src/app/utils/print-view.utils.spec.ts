import { describe, expect, it } from 'vitest';

import { Column, EntryRow } from '../models/library.model';
import {
    PRINT_CHUNK_SIZE,
    buildPrintChunks,
    parsePrintSort,
    printViewState,
} from './print-view.utils';

function column(id: string, position: number): Column {
    return {
        id,
        collectionId: 'collection-1',
        label: id,
        dataType: 'text',
        position,
        enumValues: null,
        createdAt: '2026-12-27T10:00:00.000Z',
    };
}

function rows(count: number): EntryRow[] {
    return Array.from({ length: count }, (_, index) => ({
        entry: {
            id: `entry-${index + 1}`,
            collectionId: 'collection-1',
            createdAt: `2026-12-27T10:${String(index).padStart(2, '0')}:00.000Z`,
        },
        values: {},
    }));
}

describe('print-view.utils', () => {
    describe('parsePrintSort', () => {
        it('parses a non-blank column id and a valid direction', () => {
            expect(parsePrintSort('column-1', 'asc')).toEqual({
                columnId: 'column-1',
                direction: 'asc',
            });
            expect(parsePrintSort('column-1', 'desc')).toEqual({
                columnId: 'column-1',
                direction: 'desc',
            });
        });

        it('returns null when sort or direction is missing', () => {
            expect(parsePrintSort(null, 'asc')).toBeNull();
            expect(parsePrintSort('column-1', null)).toBeNull();
            expect(parsePrintSort(undefined, undefined)).toBeNull();
        });

        it('returns null for a blank sort', () => {
            expect(parsePrintSort('', 'asc')).toBeNull();
            expect(parsePrintSort('   ', 'asc')).toBeNull();
        });

        it('returns null for an unknown direction', () => {
            expect(parsePrintSort('column-1', 'up')).toBeNull();
            expect(parsePrintSort('column-1', 'ASC')).toBeNull();
        });
    });

    describe('printViewState', () => {
        const columns = [column('a', 1), column('b', 2)];

        it('keeps an explicit sort whose column exists and always clears filters', () => {
            expect(printViewState(columns, { columnId: 'b', direction: 'desc' })).toEqual({
                sort: { columnId: 'b', direction: 'desc' },
                filters: {},
            });
        });

        it('falls back to the default sort when the requested column is missing', () => {
            expect(printViewState(columns, { columnId: 'gone', direction: 'asc' })).toEqual({
                sort: null,
                filters: {},
            });
        });

        it('uses the default sort when no sort is requested', () => {
            expect(printViewState(columns, null)).toEqual({ sort: null, filters: {} });
        });
    });

    describe('buildPrintChunks', () => {
        it('slices each section in order without mixing sections', () => {
            const sections = [{ rows: rows(3) }, { rows: rows(2) }];

            const chunks = buildPrintChunks(sections, 2);

            expect(chunks.map((chunk) => ({
                sectionIndex: chunk.sectionIndex,
                ids: chunk.rows.map((row) => row.entry.id),
            }))).toEqual([
                { sectionIndex: 0, ids: ['entry-1', 'entry-2'] },
                { sectionIndex: 0, ids: ['entry-3'] },
                { sectionIndex: 1, ids: ['entry-1', 'entry-2'] },
            ]);
        });

        it('adds no chunks for empty sections and preserves section indices', () => {
            const sections = [{ rows: [] }, { rows: rows(1) }, { rows: [] }, { rows: rows(2) }];

            const chunks = buildPrintChunks(sections, 5);

            expect(chunks.map((chunk) => ({
                sectionIndex: chunk.sectionIndex,
                count: chunk.rows.length,
            }))).toEqual([
                { sectionIndex: 1, count: 1 },
                { sectionIndex: 3, count: 2 },
            ]);
        });

        it('splits an exact multiple into full-sized chunks', () => {
            const chunks = buildPrintChunks([{ rows: rows(4) }], 2);

            expect(chunks.map((chunk) => chunk.rows.length)).toEqual([2, 2]);
        });

        it('defaults to PRINT_CHUNK_SIZE rows per chunk', () => {
            const chunks = buildPrintChunks([{ rows: rows(PRINT_CHUNK_SIZE + 1) }]);

            expect(chunks).toHaveLength(2);
            expect(chunks[0].rows).toHaveLength(PRINT_CHUNK_SIZE);
            expect(chunks[1].rows).toHaveLength(1);
        });

        it('returns no chunks when there are no sections', () => {
            expect(buildPrintChunks([])).toEqual([]);
        });
    });
});
