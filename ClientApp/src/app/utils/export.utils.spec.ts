import { describe, expect, it } from 'vitest';

import { Column, EntryRow } from '../models/library.model';
import {
    EXPORT_CHUNK_SIZE,
    ExportSourceSection,
    buildExportChunks,
    buildExportDocument,
    exportFilename,
    exportViewState,
    selectExportSections,
} from './export.utils';

const nameColumn: Column = {
    id: 'column-name',
    collectionId: 'collection-1',
    label: 'Name',
    dataType: 'text',
    position: 1,
    enumValues: null,
    createdAt: '2026-12-27T10:00:00.000Z',
};

const conditionColumn: Column = {
    id: 'column-condition',
    collectionId: 'collection-1',
    label: 'Condition',
    dataType: 'enum',
    position: 2,
    enumValues: [
        { id: 'value-m', label: 'M' },
        { id: 'value-nm', label: 'NM' },
    ],
    createdAt: '2026-12-27T10:00:00.000Z',
};

const yearColumn: Column = {
    id: 'column-year',
    collectionId: 'collection-1',
    label: 'Year',
    dataType: 'number',
    position: 3,
    enumValues: null,
    createdAt: '2026-12-27T10:00:00.000Z',
};

const ownedColumn: Column = {
    id: 'column-owned',
    collectionId: 'collection-1',
    label: 'Owned',
    dataType: 'bool',
    position: 4,
    enumValues: null,
    createdAt: '2026-12-27T10:00:00.000Z',
};

function entry(id: string, values: EntryRow['values'], createdAt: string): EntryRow {
    return {
        entry: { id, collectionId: 'collection-1', createdAt },
        values,
    };
}

function source(
    collectionId: string,
    title: string,
    columns: Column[],
    rows: EntryRow[] = [],
    description: string | null = null,
): ExportSourceSection {
    return { collectionId, title, description, columns, rows };
}

describe('export utils', () => {
    describe('exportViewState', () => {
        it('keeps the requested sort when its column exists', () => {
            expect(
                exportViewState([nameColumn, conditionColumn], {
                    columnId: 'column-condition',
                    direction: 'desc',
                }),
            ).toEqual({
                sort: { columnId: 'column-condition', direction: 'desc' },
                filters: {},
            });
        });

        it('drops the requested sort when its column is gone and never filters', () => {
            expect(
                exportViewState([nameColumn], { columnId: 'column-gone', direction: 'asc' }),
            ).toEqual({ sort: null, filters: {} });
        });

        it('returns the default sort when no sort is requested', () => {
            expect(exportViewState([nameColumn, conditionColumn], null)).toEqual({
                sort: null,
                filters: {},
            });
        });
    });

    describe('selectExportSections', () => {
        it('keeps selected columns in column order regardless of selection order', () => {
            // Deliberately out of position order to confirm columns are ordered.
            const sections = selectExportSections(
                [source('collection-1', 'Vinyls', [yearColumn, nameColumn, conditionColumn])],
                { 'collection-1': ['column-year', 'column-name'] },
            );

            expect(sections).toHaveLength(1);
            expect(sections[0].columns.map((column) => column.label)).toEqual(['Name', 'Year']);
        });

        it('drops sections with no selected column and ignores unknown column ids', () => {
            const rows = [entry('entry-1', { 'column-name': 'Alpha' }, '2026-12-27T10:01:00.000Z')];
            const sections = selectExportSections(
                [
                    source('collection-1', 'Vinyls', [nameColumn], rows),
                    source('collection-2', 'Wishlist', [nameColumn], rows),
                ],
                { 'collection-1': ['column-missing'], 'collection-2': ['column-name'] },
            );

            expect(sections.map((section) => section.collectionId)).toEqual(['collection-2']);
            expect(sections[0].rows).toBe(rows);
        });

        it('keeps section order and treats a missing selection entry as none selected', () => {
            const sections = selectExportSections(
                [
                    source('collection-1', 'Vinyls', [nameColumn]),
                    source('collection-2', 'Wishlist', [nameColumn]),
                    source('collection-3', 'Favourites', [conditionColumn]),
                ],
                { 'collection-1': ['column-name'], 'collection-3': ['column-condition'] },
            );

            expect(sections.map((section) => section.collectionId))
                .toEqual(['collection-1', 'collection-3']);
        });
    });

    describe('buildExportChunks', () => {
        it('formats selected cells by their column types', () => {
            const rows: EntryRow[] = [
                entry(
                    'entry-1',
                    {
                        'column-name': 'Kind of Blue',
                        'column-condition': 'value-nm',
                        'column-year': 1959,
                        'column-owned': true,
                    },
                    '2026-12-27T10:01:00.000Z',
                ),
                entry('entry-2', {}, '2026-12-27T10:02:00.000Z'),
                entry(
                    'entry-3',
                    { 'column-condition': 'value-gone', 'column-owned': false },
                    '2026-12-27T10:03:00.000Z',
                ),
            ];
            const sections = selectExportSections(
                [source('collection-1', 'Vinyls', [
                    nameColumn,
                    conditionColumn,
                    yearColumn,
                    ownedColumn,
                ], rows)],
                {
                    'collection-1': [
                        'column-name',
                        'column-condition',
                        'column-year',
                        'column-owned',
                    ],
                },
            );

            const chunks = buildExportChunks(sections);

            expect(chunks).toHaveLength(1);
            expect(chunks[0].rows.map((row) => row.cells)).toEqual([
                ['Kind of Blue', 'NM', '1959', 'Yes'],
                ['', '', '', ''],
                ['', '', '', ''],
            ]);
        });

        it('slices rows per section without mixing sections', () => {
            const rows = (collectionId: string, count: number): EntryRow[] =>
                Array.from({ length: count }, (_, index) => ({
                    entry: {
                        id: `${collectionId}-entry-${index}`,
                        collectionId,
                        createdAt: `2026-12-27T10:0${index}:00.000Z`,
                    },
                    values: {
                        [collectionId === 'collection-2' ? 'column-other' : 'column-name']:
                            `${collectionId}-${index}`,
                    },
                }));
            const firstColumns = [nameColumn];
            const secondColumns = [{ ...nameColumn, id: 'column-other', collectionId: 'collection-2' }];
            const sections = selectExportSections(
                [
                    source('collection-1', 'Vinyls', firstColumns, rows('collection-1', 3)),
                    source('collection-2', 'Wishlist', secondColumns, rows('collection-2', 2)),
                ],
                {
                    'collection-1': ['column-name'],
                    'collection-2': ['column-other'],
                },
            );

            const chunks = buildExportChunks(sections, 2);

            expect(chunks.map((chunk) => chunk.sectionIndex)).toEqual([0, 0, 1]);
            expect(chunks.map((chunk) => chunk.rows.length)).toEqual([2, 1, 2]);
            expect(chunks[0].rows.map((row) => row.cells[0]))
                .toEqual(['collection-1-0', 'collection-1-1']);
            expect(chunks[1].rows.map((row) => row.cells[0])).toEqual(['collection-1-2']);
            expect(chunks[2].rows.map((row) => row.cells[0]))
                .toEqual(['collection-2-0', 'collection-2-1']);
        });

        it('adds no chunks for an empty section', () => {
            const sections = selectExportSections(
                [
                    source('collection-1', 'Vinyls', [nameColumn], []),
                    source('collection-2', 'Wishlist', [nameColumn], [
                        entry('entry-1', { 'column-name': 'Alpha' }, '2026-12-27T10:01:00.000Z'),
                    ]),
                ],
                { 'collection-1': ['column-name'], 'collection-2': ['column-name'] },
            );

            const chunks = buildExportChunks(sections);

            expect(chunks).toHaveLength(1);
            expect(chunks[0].sectionIndex).toBe(1);
        });

        it('defaults to EXPORT_CHUNK_SIZE rows per chunk and clamps invalid sizes', () => {
            const rows = Array.from({ length: EXPORT_CHUNK_SIZE + 1 }, (_, index) => ({
                entry: {
                    id: `entry-${index}`,
                    collectionId: 'collection-1',
                    createdAt: '2026-12-27T10:00:00.000Z',
                },
                values: { 'column-name': `Item ${index}` },
            }));
            const sections = selectExportSections(
                [source('collection-1', 'Vinyls', [nameColumn], rows)],
                { 'collection-1': ['column-name'] },
            );

            const defaultChunks = buildExportChunks(sections);
            expect(defaultChunks.map((chunk) => chunk.rows.length))
                .toEqual([EXPORT_CHUNK_SIZE, 1]);

            const clamped = buildExportChunks(sections, 0);
            expect(clamped.map((chunk) => chunk.rows.length))
                .toEqual([EXPORT_CHUNK_SIZE, 1]);
        });

        it('returns no chunks for no sections', () => {
            expect(buildExportChunks([])).toEqual([]);
        });
    });

    describe('buildExportDocument', () => {
        it('assembles the metadata with only the selected sections and their rows', () => {
            const rows = [entry('entry-1', { 'column-name': 'Alpha' }, '2026-12-27T10:01:00.000Z')];
            const sections = selectExportSections(
                [
                    source('collection-1', 'Vinyls', [nameColumn], rows, 'Records I own'),
                    source('collection-2', 'Wishlist', [nameColumn], rows),
                ],
                { 'collection-1': ['column-name'] },
            );
            const document = buildExportDocument(
                'bundle',
                'Records',
                'My vinyls',
                sections,
                [[{ cells: ['Alpha'] }]],
            );

            expect(document).toEqual({
                kind: 'bundle',
                title: 'Records',
                description: 'My vinyls',
                sections: [
                    {
                        collectionId: 'collection-1',
                        title: 'Vinyls',
                        description: 'Records I own',
                        columns: [{ id: 'column-name', label: 'Name' }],
                        rows: [{ cells: ['Alpha'] }],
                    },
                ],
            });
        });
    });

    describe('exportFilename', () => {
        it('appends the date as yyyy-mm-dd', () => {
            expect(exportFilename('Vinyls', new Date(2026, 11, 29)))
                .toBe('Vinyls_2026-12-29.pdf');
            expect(exportFilename('Wishlist', new Date(2026, 0, 5)))
                .toBe('Wishlist_2026-01-05.pdf');
        });

        it('removes file-system reserved characters and collapses whitespace', () => {
            expect(exportFilename('  My: "Records" / best?  ', new Date(2026, 11, 29)))
                .toBe('My Records best_2026-12-29.pdf');
        });

        it('trims trailing dots and spaces and falls back to export for a blank title', () => {
            expect(exportFilename('  ... ', new Date(2026, 11, 29)))
                .toBe('export_2026-12-29.pdf');
            expect(exportFilename('', new Date(2026, 11, 29)))
                .toBe('export_2026-12-29.pdf');
        });

        it('limits the name length', () => {
            const long = 'A'.repeat(120);
            expect(exportFilename(long, new Date(2026, 11, 29)))
                .toBe(`${'A'.repeat(80)}_2026-12-29.pdf`);
        });
    });
});
