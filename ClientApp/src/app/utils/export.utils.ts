import { Column, EntryRow } from '../models/library.model';
import { orderColumns } from './column-editing.utils';
import { formatCellValue } from './entry-values.utils';
import { TableSort, TableViewState, reconcileViewState } from './table-view.utils';

export const EXPORT_CHUNK_SIZE = 200;

export type ExportTarget =
    | { kind: 'collection'; collectionId: string; sort: TableSort | null }
    | { kind: 'bundle'; bundleId: string };

export type ExportTargetKind = ExportTarget['kind'];

/** The full ordered data plus columns for one exported collection. */
export interface ExportSourceSection {
    collectionId: string;
    title: string;
    description: string | null;
    columns: Column[];
    rows: EntryRow[];
}

/** One column kept from a selected section, in column order. */
export interface ExportSelectedSection {
    collectionId: string;
    title: string;
    description: string | null;
    columns: Column[];
    rows: EntryRow[];
}

export interface ExportColumn {
    id: string;
    label: string;
}

/** Formatted cell text aligned with the section's exported columns. */
export interface ExportRow {
    cells: string[];
}

export interface ExportSection {
    collectionId: string;
    title: string;
    description: string | null;
    columns: ExportColumn[];
    rows: ExportRow[];
}

export interface ExportDocument {
    kind: ExportTargetKind;
    title: string;
    description: string | null;
    sections: ExportSection[];
}

export interface ExportChunk {
    sectionIndex: number;
    rows: ExportRow[];
}

/**
 * Export views never filter: every entry exports, ordered by the requested sort when its
 * column still exists, otherwise by the default sort.
 */
export function exportViewState(columns: Column[], requested: TableSort | null): TableViewState {
    return reconcileViewState(columns, { sort: requested, filters: {} });
}

/**
 * Keeps selected columns in column order and drops sections with no selected column.
 * Column ids that are not in the section are ignored.
 */
export function selectExportSections(
    sources: ExportSourceSection[],
    selected: Record<string, string[]>,
): ExportSelectedSection[] {
    const result: ExportSelectedSection[] = [];
    for (const source of sources) {
        const selectedIds = selected[source.collectionId] ?? [];
        const columns = orderColumns(source.columns).filter((column) =>
            selectedIds.includes(column.id),
        );
        if (columns.length === 0) continue;
        result.push({
            collectionId: source.collectionId,
            title: source.title,
            description: source.description,
            columns,
            rows: source.rows,
        });
    }
    return result;
}

/**
 * Formats each row's selected cells and slices each section's rows in order; never mixes
 * sections; empty sections add no chunks.
 */
export function buildExportChunks(
    sections: ExportSelectedSection[],
    chunkSize: number = EXPORT_CHUNK_SIZE,
): ExportChunk[] {
    const size = Number.isFinite(chunkSize) && chunkSize >= 1
        ? Math.floor(chunkSize)
        : EXPORT_CHUNK_SIZE;
    const chunks: ExportChunk[] = [];
    sections.forEach((section, sectionIndex) => {
        for (let start = 0; start < section.rows.length; start += size) {
            const rows = section.rows
                .slice(start, start + size)
                .map((row): ExportRow => ({
                    cells: section.columns.map((column) =>
                        formatCellValue(column, row.values[column.id]),
                    ),
                }));
            chunks.push({ sectionIndex, rows });
        }
    });
    return chunks;
}

/** Assembles the final document from the selected sections and their formatted rows. */
export function buildExportDocument(
    kind: ExportTargetKind,
    title: string,
    description: string | null,
    sections: ExportSelectedSection[],
    rowsBySection: ExportRow[][],
): ExportDocument {
    return {
        kind,
        title,
        description,
        sections: sections.map((section, index): ExportSection => ({
            collectionId: section.collectionId,
            title: section.title,
            description: section.description,
            columns: section.columns.map((column): ExportColumn => ({
                id: column.id,
                label: column.label,
            })),
            rows: [...(rowsBySection[index] ?? [])],
        })),
    };
}

function pad2(value: number): string {
    return value < 10 ? `0${value}` : String(value);
}

function sanitizeExportName(title: string): string {
    return title
        .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[. ]+$/g, '')
        .slice(0, 80)
        .trim()
        .replace(/[. ]+$/g, '');
}

/** `<sanitized title>_<yyyy-mm-dd>.pdf`, falling back to `export_<yyyy-mm-dd>.pdf`. */
export function exportFilename(title: string, date: Date = new Date()): string {
    const stamp = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    const base = sanitizeExportName(title) || 'export';
    return `${base}_${stamp}.pdf`;
}
