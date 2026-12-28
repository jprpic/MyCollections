import { Column, EntryRow } from '../models/library.model';
import {
    SortDirection,
    TableSort,
    TableViewState,
    reconcileViewState,
} from './table-view.utils';

export const PRINT_CHUNK_SIZE = 200;

export type PrintTargetKind = 'collection' | 'bundle';

const sortDirections: SortDirection[] = ['asc', 'desc'];

/** Parses the export link's sort query params; missing or invalid input means default sort. */
export function parsePrintSort(
    sort: string | null | undefined,
    dir: string | null | undefined,
): TableSort | null {
    if (!sort || sort.trim() === '') return null;
    if (!dir || !(sortDirections as string[]).includes(dir)) return null;
    return { columnId: sort, direction: dir as SortDirection };
}

/**
 * Print views never filter: every entry prints, ordered by the requested sort when its
 * column still exists, otherwise by the default sort.
 */
export function printViewState(columns: Column[], requested: TableSort | null): TableViewState {
    return reconcileViewState(columns, { sort: requested, filters: {} });
}

export interface PrintChunk {
    sectionIndex: number;
    rows: EntryRow[];
}

/** Slices each section's rows in order; never mixes sections; empty sections add no chunks. */
export function buildPrintChunks(
    sections: { rows: EntryRow[] }[],
    chunkSize: number = PRINT_CHUNK_SIZE,
): PrintChunk[] {
    const size = Number.isFinite(chunkSize) && chunkSize >= 1
        ? Math.floor(chunkSize)
        : PRINT_CHUNK_SIZE;
    const chunks: PrintChunk[] = [];
    sections.forEach((section, sectionIndex) => {
        for (let start = 0; start < section.rows.length; start += size) {
            chunks.push({
                sectionIndex,
                rows: section.rows.slice(start, start + size),
            });
        }
    });
    return chunks;
}
