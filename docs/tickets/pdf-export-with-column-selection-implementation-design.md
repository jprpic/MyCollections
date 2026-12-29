# PDF export with column selection: implementation design

## Context

Export currently navigates to `/collections/:collectionId/print` or `/bundles/:bundleId/print` and calls `window.print()`. The browser print dialog never tells the app where the saved file went, so the user has to hunt for it in storage. This replaces print-to-PDF with a browser-generated PDF **file download** (ADR 0005 supersedes ADR 0004) and adds a **column-selection modal** opened by the existing Export buttons.

**Library:** `pdfmake` 0.3.x (MIT), loaded with a dynamic `import()` only when a PDF is generated. It provides declarative tables, star-width columns, repeated header rows on page breaks, explicit page breaks, and an embedded Roboto font, with promise-based `getBlob()`. The lazy chunk is cached by the service worker so export keeps working offline.

## Module interface

```ts
// utils/export.utils.ts — pure, no Angular, no pdfmake
type ExportTarget =
  | { kind: 'collection'; collectionId: string; sort: TableSort | null }
  | { kind: 'bundle'; bundleId: string };

interface ExportSourceSection { collectionId: string; title: string; description: string | null; columns: Column[]; rows: EntryRow[] }
interface ExportColumn { id: string; label: string }
interface ExportRow { cells: string[] }                 // formatted cell text, aligned with ExportColumn[]
interface ExportSelectedSection { collectionId; title; description; columns: Column[]; rows: EntryRow[] }
interface ExportSection { collectionId; title; description; columns: ExportColumn[]; rows: ExportRow[] }
interface ExportDocument { kind: 'collection' | 'bundle'; title: string; description: string | null; sections: ExportSection[] }
interface ExportChunk { sectionIndex: number; rows: ExportRow[] }

exportViewState(columns, requestedSort): TableViewState            // sort only, never filters
selectExportSections(sources, selectedIds): ExportSelectedSection[] // column order kept; sections with 0 selected columns dropped
buildExportChunks(sections, chunkSize = 200): ExportChunk[]         // formats cells via formatCellValue; slices rows; never mixes sections
buildExportDocument(kind, title, description, sections, rowsBySection): ExportDocument
exportFilename(title, date = new Date()): string                   // `<sanitized title>_<yyyy-mm-dd>.pdf`, fallback `export_<yyyy-mm-dd>.pdf`
```

```ts
// utils/pdf-definition.utils.ts — pure
buildPdfDefinition(document: ExportDocument): PdfDocumentDefinition
// A4 portrait; title + optional description; bundle section headings with pageBreak before sections 2..n; headerRows: 1; equal `*` widths; no header/footer/page numbers

// services/pdf-exporter.ts — the one seam
interface PdfExporter { generate(document: ExportDocument): Promise<Blob> }
export const PDF_EXPORTER = new InjectionToken<PdfExporter>('PDF_EXPORTER', { providedIn: 'root', factory: () => inject(PdfmakePdfExporter) })

// utils/download.utils.ts
downloadBlob(blob: Blob, filename: string): void
```

`ExportModalComponent` (`components/export-modal/`) takes `[target]="ExportTarget"` and emits `(closed)`. Host components gain only an `exportOpen` signal plus a computed target (`collection-view` passes `viewState().sort`; `bundle-page` passes `kind: 'bundle'`).

## Outcomes

| Situation | Modal / result |
|---|---|
| Export on a collection / bundle | modal opens, loads data, **all columns checked** |
| Collection or bundle no longer exists | "This collection no longer exists." / "This bundle no longer exists." + Close; no file |
| Local read fails | "Could not prepare this export." + Close; no file |
| Bundle has no collections | "This bundle has no collections to export."; Export disabled |
| Some columns unchecked (collection) | unchecked columns omitted; Export enabled while at least one is checked |
| Every column in a bundle section unchecked | section marked "Not included" and left out of the PDF |
| No column selected anywhere | hint "Select at least one column to export."; Export disabled |
| Export PDF clicked | progress "Preparing export… N of M rows" → "Creating PDF…"; Close, Cancel, Escape, backdrop inert; `<title>_<yyyy-mm-dd>.pdf` downloads; modal closes |
| PDF creation fails | alert "Could not create the PDF. Please try again."; back to selection with selection kept; no file |
| Cancel / Escape / Close / backdrop while selecting | modal closes; no file |
| Navigated away mid-generation | chunk loop stops, no download |
| Active filters on the collection | ignored — every entry is exported |
| Active sort on a collection | applied to the full entry set |
| Bundle | tab order, default sort per section, all members whatever their visibility |
| Collection with zero entries | export allowed; PDF has title + table header only |
| Reader views | no Export action (unchanged) |

## Main path

```
open(target) → load source snapshot (collection, or bundle members in tab order)
  → show selection with all columns checked
on Export PDF:
  selected = selectExportSections(sources, selectedIds)   // drops sections with no columns
  chunks = buildExportChunks(selected)
  for each chunk: append formatted rows    (yield a frame between chunks; update progress)
  wait a frame so "Creating PDF…" paints
  blob = await PDF_EXPORTER.generate(buildExportDocument(meta, selected, rowsBySection))
  downloadBlob(blob, exportFilename(title))
  emit closed
```

## Side-effect order and invariants

- The modal only **reads** local data: no writes, no outbox operations, no sync, nothing persisted. Column selection always starts as all columns and is never remembered.
- Data is loaded once at modal open and that snapshot is what exports; nothing is re-read at Export time.
- No download happens until a complete blob exists; a failure produces no file and keeps the modal open with the selection intact.
- The modal closes only after the download is triggered. A generation/destroy guard stops chunking and suppresses the download if the component is destroyed mid-run.
- While generating, every dismissal path is inert, so `closed` is never emitted mid-run.
- The PDF has no custom page numbers, running headers, or footers; no server-side generation; no non-PDF formats.

## Internal seams

- `ExportModalComponent` owns phases: load snapshot (collection / bundle), selection state, chunked document assembly, generate + download, error mapping.
- Pure helpers carry the rules: `export.utils.ts` and `pdf-definition.utils.ts`.
- `services/pdf-exporter.ts` owns the lazy pdfmake import and font registration — the only place that knows the library.
- `utils/download.utils.ts` owns the anchor/object-URL dance.
- No new routes. One new DI token (`PDF_EXPORTER`), same pattern as `APP_LIMITS_SOURCE` / `SYNC_RPC`.
- Removed: `components/print-view/`, `utils/print-view.utils.ts` (+ specs), both `/print` routes, `@media print` blocks in `app.css` and `styles.css`, `collection-view`'s export-query link logic.

## Test seam and matrix

- `export.utils.spec.ts`: sort resolution with/without the sort column; columns kept in order, unselected dropped, zero-column section dropped, section order kept; chunks format cells (enum label, bool, date, number, blank), never mix sections, empty sections add no chunks, chunk size clamping; filename sanitization + `_yyyy-mm-dd` suffix + fallback.
- `pdf-definition.utils.spec.ts`: collection document (title, description, table, header row, `headerRows: 1`, star widths = selected column count); bundle (title, section headings, page break before sections 2..n, only selected sections, no break before the first); zero-row table; no header/footer callbacks.
- `download.utils.spec.ts`: anchor gets object URL + `download` filename, clicks, removes, revokes URL.
- `export-modal.spec.ts` (rendered, fake library + fake `PDF_EXPORTER`): collection defaults, toggles, All/None, disabled-with-none, bundle sections in tab order, "Not included" + skipped section absent, empty bundle message, missing target, read failure, sort applied and all entries included, chunked progress with stubbed rAF, Close/Escape inert while generating, filename `<title>_yyyy-mm-dd.pdf` passed to download, `closed` emitted after download, exporter rejection keeps selection, destroy mid-run suppresses download.
- Page specs: `collection-page` and `bundle-page` assert Export opens the modal with the right target (and sort); reader specs still assert no export button.
- Deleted: `print-view.spec.ts`, `print-view.utils.spec.ts`; print routes removed from route mocks.
- Checks: `npm run typecheck`, `npx vitest run`, `npm test` (build-config both configs), plus a manual check that the production build emits the pdfmake chunk and a file actually downloads.
