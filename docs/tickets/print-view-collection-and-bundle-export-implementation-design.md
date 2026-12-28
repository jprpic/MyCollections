# Implementation Design: Print view: collection and bundle export

Source ticket: [Print view: collection and bundle export](./tickets.md#print-view-collection-and-bundle-export)

## Context

The owner's [CollectionViewComponent](../../ClientApp/src/app/components/collection-view/collection-view.ts) (standalone and inside [BundlePageComponent](../../ClientApp/src/app/components/bundle-page/bundle-page.ts) tabs) holds ephemeral sort/filter state (`viewState`) and renders entries through the pure table-view helper in [table-view.utils.ts](../../ClientApp/src/app/utils/table-view.utils.ts). There is no export route or print CSS yet.

This ticket adds:

- an **Export** action on the owner's collection view and bundle view;
- a dedicated **print view** route for a collection (`/collections/:collectionId/print`) and a bundle (`/bundles/:bundleId/print`) that renders the print layout in chunks with visible progress, calls `window.print()` once every row is in the document, and offers a **Back** action;
- print CSS that hides the app chrome and keeps a table legible at up to ten columns (the column limit already caps columns at 10);
- export that includes every entry regardless of filters, applying the collection's active (or default) sort to the full data.

Guardrails from [ADR 0004](../adr/0004-print-based-pdf-export.md): no PDF library, no generated or downloaded file, no custom page numbers or running headers/footers; reader views offer no export; rows are never virtualised out of the print document.

Scope notes fixed by the ticket, spec, and resolved decisions:

- A collection's Export link carries the collection view's current explicit sort as query params (`sort`, `dir`); filters are never carried.
- A bundle's Export link carries no query params: every collection in the bundle prints under its **default sort** (first column by column order, ascending), because mixing one custom-sorted section with default-sorted sections would read inconsistently.
- A collection inside a bundle is still exportable on its own from its collection view header; that prints only that collection. The bundle header's Export prints the whole bundle.
- Bundle sections follow tab order (`orderBundleMembers`) and include every member regardless of visibility.
- Reader views (later tickets) offer no export.

## Module interface

### 1. Pure helper — new `ClientApp/src/app/utils/print-view.utils.ts`

No Angular, no I/O; reuses `TableSort`/`TableViewState` from `table-view.utils.ts`, `Column`/`EntryRow` from [library.model.ts](../../ClientApp/src/app/models/library.model.ts).

```ts
export const PRINT_CHUNK_SIZE = 200;

export type PrintTargetKind = 'collection' | 'bundle';

export function parsePrintSort(
    sort: string | null | undefined,
    dir: string | null | undefined,
): TableSort | null;
// non-blank `sort` and `dir` exactly 'asc' | 'desc' => { columnId: sort, direction: dir }; else null

export function printViewState(columns: Column[], requested: TableSort | null): TableViewState;
// { sort: requested when columns contains requested.columnId, else null; filters: {} always }

export interface PrintChunk {
    sectionIndex: number;
    rows: EntryRow[];
}

export function buildPrintChunks(
    sections: { rows: EntryRow[] }[],
    chunkSize?: number, // default PRINT_CHUNK_SIZE
): PrintChunk[];
// slices each section's rows in order; never mixes sections; empty sections add no chunks
```

### 2. New routed component — `components/print-view/print-view.ts|html|css`

`PrintViewComponent` serves both print routes and reads:

- static route data `printTarget: 'collection' | 'bundle'` (from `app.routes.ts`);
- route param `collectionId` or `bundleId`;
- query params `sort` and `dir` — parsed via `parsePrintSort` **only when `printTarget` is `'collection'`**; for a bundle the requested sort is always `null` (all sections default-sorted).

It subscribes to `combineLatest([route.paramMap, route.queryParamMap])` with `takeUntilDestroyed`; each emission increments a load generation, resets view signals, and starts preparing:

- **collection**: `Promise.all([getCollection(id), listEntries(id)])`; missing collection → `notFound`; otherwise one section (`collection`, ordered `columns` via `orderColumns`, rows = `applyTableView(columns, entries, printViewState(columns, requestedSort))`).
- **bundle**: `getBundle(id)`; missing bundle → `notFound`; then per member **in tab order** (all members, whatever their visibility) `Promise.all([getCollection(member.id), listEntries(member.id)])`, skipping a member whose details vanished mid-load; each section's rows = `applyTableView(columns, entries, printViewState(columns, null))` (default sort, no filters).

Signals exposed to the template:

- `notFound = signal(false)`, `loadError = signal('')`
- `document = signal<{ kind: PrintTargetKind; title: string; description: string | null } | null>(null)` — collection or bundle name/description
- `sections = signal<{ collection: Collection; columns: Column[]; rows: EntryRow[] }[]>([])` — `rows` grows chunk by chunk; bundled sections also render the collection name (and description when present) as a section heading
- `progress = signal<{ rendered: number; total: number } | null>(null)` — text `Preparing export… {rendered} of {total} rows`, or `Preparing export…` while `total === 0`
- `backRoute = computed<string[]>(() => kind === 'bundle' ? ['/bundles', id] : ['/collections', id])`

Template shape:

```html
@if (notFound()) {
  <app-not-found-page />
} @else {
  <div class="print-toolbar">
    <a class="print-back" [routerLink]="backRoute()"><span aria-hidden="true">&larr;</span> Back</a>
    @if (progress(); as p) {
      <p class="print-progress" role="status">
        {{ p.total > 0 ? 'Preparing export… ' + p.rendered + ' of ' + p.total + ' rows' : 'Preparing export…' }}
      </p>
    }
  </div>
  @if (loadError(); as message) {
    <p class="print-error" role="alert">{{ message }}</p>
  } @else if (document(); as doc) {
    <article class="print-document">
      <header class="print-heading">
        <h1 class="print-title">{{ doc.title }}</h1>
        @if (doc.description) { <p class="print-description">{{ doc.description }}</p> }
      </header>
      @for (section of sections(); track section.collection.id) {
        <section class="print-section">
          @if (doc.kind === 'bundle') {
            <h2 class="print-section-title">{{ section.collection.name }}</h2>
            @if (section.collection.description) {
              <p class="print-section-description">{{ section.collection.description }}</p>
            }
          }
          <table class="print-table">
            <thead>
              <tr>
                @for (column of section.columns; track column.id) {
                  <th scope="col">{{ column.label }}</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of section.rows; track row.entry.id) {
                <tr class="print-row">
                  @for (column of section.columns; track column.id) {
                    <td>{{ cellText(column, row) }}</td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </section>
      }
    </article>
  }
}
```

`cellText` reuses `formatCellValue` (empty cells blank; enum labels resolved; bool `Yes`/blank).

### 3. Export actions

**`CollectionViewComponent`** (owner view, standalone or inside a bundle):

- New computed `exportQueryParams = computed(() => { const sort = this.viewState().sort; return sort ? { sort: sort.columnId, dir: sort.direction } : {}; })`.
- Header action in `.collection-actions`: `<a class="collection-export-button" [routerLink]="['/collections', view.collection.id, 'print']" [queryParams]="exportQueryParams()">Export</a>`.
- Always visible — inside a bundle it exports just the active collection.

**`BundlePageComponent`**:

- Header action in `.bundle-actions`: `<a class="bundle-export-button" [routerLink]="['/bundles', view.bundle.id, 'print']">Export</a>` (no query params).

No `CollectionViewComponent` sort output and no bundle sort tracking are needed.

### 4. Routes (`src/app/app.routes.ts`)

Print routes before their prefix siblings:

```ts
{ path: 'collections/:collectionId/print', component: PrintViewComponent, data: { printTarget: 'collection' } },
{ path: 'collections/:collectionId', component: CollectionPageComponent },
{ path: 'bundles/:bundleId/print', component: PrintViewComponent, data: { printTarget: 'bundle' } },
{ path: 'bundles/:bundleId/collections/:collectionId', component: BundlePageComponent },
{ path: 'bundles/:bundleId', pathMatch: 'full', component: BundlePageComponent },
{ path: '**', component: NotFoundPageComponent },
```

### 5. Print CSS

- `app.css`: `@media print { .app-header { display: none; } .app-shell { max-width: none; padding: 0; } }` (chrome rule lives here so it overrides the component's own `display: flex`).
- `styles.css`: `@media print { html, body { background: #fff; } }`.
- `print-view.css`: readable screen styles for toolbar, document, and table; inside `@media print`: hide `.print-toolbar`; `.print-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 9pt; }`, cell `overflow-wrap: anywhere`, `thead { display: table-header-group; }`, `tr { break-inside: avoid; }`, and `.print-section + .print-section { break-before: page; page-break-before: always; }` for the forced bundle page break.

No `LibraryService`, repository, model, sync, or database changes.

## Outcomes

| Situation | Result |
| --- | --- |
| Collection view → Export, no explicit sort | Navigates to `/collections/:id/print`; all entries print; heading shows collection name and optional description; columns in order; default sort (first column ascending, blanks last, creation tiebreak) |
| Collection view with explicit sort → Export | Link carries `?sort=<columnId>&dir=<dir>`; rows ordered by that sort over the full entry list |
| Collection view with active filters (+ sort) → Export | Filters are not carried; every entry prints; active sort still applied |
| Collection's explicit sort column was deleted before export | `reconcileViewState` already cleared it, so the link has no sort params; default order |
| Print URL names a missing column or invalid direction | Falls back to the default sort |
| Collection export clicked from inside a bundle | Same as any collection: prints only that collection (`/collections/:id/print`) |
| Collection missing/deleted id on print route | Shared not-found page; no rows render, no print |
| Bundle view → Export | Navigates to `/bundles/:id/print` with no query params; heading shows bundle name (+ description if present); one `.print-section` per member in tab order, each with the collection name (+ description) and table; private and public members alike; every section default-sorted even when a tab had a custom sort |
| Bundle print URL carries stray `sort`/`dir` params | Ignored; every section default-sorted |
| Bundle with zero members | Bundle heading renders; no sections; print dialog still called once after load |
| Bundle member vanishes between bundle load and its details load | That section is omitted; remaining sections render normally |
| Bundle missing/deleted id on print route | Shared not-found page; no print |
| Collection/bundle larger than one chunk | First `PRINT_CHUNK_SIZE` rows render right after load; each next animation frame appends one chunk; progress shows `Preparing export… {rendered} of {total} rows`; `window.print()` is called exactly once, only after the final frame has committed the last chunk; progress clears |
| Zero entries | Headings/sections with headers-only tables; progress `Preparing export…`; print opens after one frame |
| Back clicked while chunks are still rendering | Navigates to the collection/bundle view; the pending loop stops; `window.print()` is **not** called |
| Back clicked after rendering | Navigates to `/collections/:id` (bundled collections redirect to their bundle tab) or `/bundles/:id` |
| Load rejects | Quiet alert `Could not prepare this export.`; no sections, no print; Back still usable |
| Print media | App header/menu hidden, toolbar (Back + progress) hidden, page background white; fixed-layout table legible up to 10 columns; rows don't split across pages; header row repeats per page; forced page break before each bundle section after the first |
| Reader views (later tickets) | No export action offered; nothing built here |

## Main path

```text
CollectionView export link:
    sort = viewState.sort
    params = sort ? { sort: sort.columnId, dir: sort.direction } : {}
    href = /collections/<collectionId>/print?params

BundlePage export link:
    href = /bundles/<bundleId>/print            # no query params

PrintView route change (paramMap + queryParamMap):
    generation += 1
    reset notFound, loadError, document, sections, progress
    kind = route data printTarget               # 'collection' | 'bundle'
    id = collectionId or bundleId
    requestedSort = kind == 'collection'
        ? parsePrintSort(query.sort, query.dir)
        : null                                  # bundles always use default sort per section
    await prepare(kind, id, requestedSort)

prepare(kind, id, requestedSort):
    if kind == 'collection':
        [details, entries] = await Promise.all(getCollection(id), listEntries(id))
        if details is null: notFound; return
        title/description = details.collection
        sections = [ section(details.collection, orderColumns(details.columns), entries) ]
    else:
        details = await getBundle(id)
        if details is null: notFound; return
        title/description = details.bundle
        sections = for each member in details.collections (tab order):
            [memberDetails, entries] = await Promise.all(getCollection(member.id), listEntries(member.id))
            skip when memberDetails is null
            section(memberDetails.collection, orderColumns(memberDetails.columns), entries)

    for each section:
        rows = applyTableView(columns, entries, printViewState(columns, requestedSort))
        # printViewState always sets filters: {} -> every entry, sorted

    if stale generation or destroyed: return
    document = { kind, title, description }
    await revealAndPrint(sections, generation)

revealAndPrint(sections, generation):
    chunks = buildPrintChunks(sections)             # per section, PRINT_CHUNK_SIZE slices
    total = sum of section.rows lengths
    sections.set(sections with rows = [])           # headings + empty tables render now
    progress.set({ rendered: 0, total })
    rendered = 0
    for (index, chunk) in chunks:
        if index > 0:
            await nextFrame()
            if stale generation or destroyed: return
        append chunk.rows to sections[chunk.sectionIndex].rows
        rendered += chunk.rows.length
        progress.set({ rendered, total })
    await nextFrame()                               # final DOM commit
    if stale generation or destroyed: return
    progress.set(null)
    window.print()

nextFrame():
    requestAnimationFrame when available, otherwise setTimeout(0)
```

## Side-effect order and invariants

- **Read-only.** The print view only calls `LibraryService` reads (`getCollection`, `listEntries`, `getBundle`) in the active owner scope; no writes, outbox operations, or repository mutations. No `LibraryService` changes.
- **Complete data.** Filters never reach the print view (`printViewState` always sets `filters: {}`); the full `listEntries` result is sorted once up front and chunks only slice that sorted list, so every entry is present, in order, with no virtualisation.
- **Bundle sort rule.** Bundle sections ignore any query params and always use `printViewState(columns, null)` — each collection's default sort. Collection export uses its `viewState.sort` passed on the link.
- **Print timing.** `window.print()` is invoked at most once per load generation and only after every chunk has been appended, an animation frame has elapsed for the DOM commit, and the component is still alive on the same generation. A generation bump (params/query change) or destroy (Back, navigation) aborts the loop, so leaving the print view never opens the print dialog.
- **Errors before rendering.** Missing target renders the shared not-found page; a rejected read shows the quiet error; neither starts chunking nor calls print.
- **Section ordering.** Bundle sections follow `getBundle`'s tab order (`orderBundleMembers`); rows never cross sections within a chunk; section columns come from `orderColumns`; row text from `formatCellValue` (empty cells blank).
- **Exact-once side effects.** No file generation, download attribute, PDF library, or custom page numbers/headers; `window.print()` is the sole browser side effect.

## Internal seams

- **`print-view.utils.ts`** — pure rules: chunk size, sort query parsing, print view-state with empty filters, section-aware chunk building.
- **`PrintViewComponent`** — three private phases: route subscription/parse, data loading + section preparation (per-kind loaders sharing `orderColumns`/`applyTableView`/`printViewState`), and progressive reveal + print (`revealAndPrint`, `appendChunk`, `nextFrame`) with generation/destroy guards.
- **`CollectionViewComponent`** — keeps its ephemeral `viewState`; adds the computed export link params and the Export link (no new state owner).
- **`BundlePageComponent`** — adds the bundle Export link only.
- **Print CSS split** — `app.css` (app chrome + shell), `styles.css` (page background), `print-view.css` (toolbar, table legibility, forced section page break).

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Pure `print-view.utils` | new `src/app/utils/print-view.utils.spec.ts` | `parsePrintSort`: valid asc/desc, missing sort, invalid direction, blank sort; `printViewState`: keeps explicit sort only when its column exists, always `filters: {}`; `buildPrintChunks`: section order preserved, remainder/empty/exact-multiple slices, no cross-section mixing, default chunk size |
| Rendered `PrintViewComponent` (real router harness, fake `LibraryService`, stubbed `requestAnimationFrame` queue, `window.print` spy) | new `src/app/components/print-view/print-view.spec.ts` | collection title/description/ordered headers; default-sorted full rows; explicit sort query applied; invalid sort falls back; chunked rendering — first chunk already rendered, progress text per chunk, `window.print` not called until final frame then called exactly once with all rows in DOM, progress cleared; zero-entry collection prints after a frame; bundle title, sections in tab order, private + public members included, one `.print-section` per collection (page-break structure), sections default-sorted even when `?sort`/`?dir` supplied; zero-member bundle; Back link targets for both kinds and navigating Back mid-render cancels print; not-found for missing collection/bundle with no print; load error alert with no print; no `download` attribute and no page-number markup |
| Rendered `CollectionPageComponent` | extend `collection-page.spec.ts` | Export link href `/collections/:id/print`; toggled sort appears as `sort`/`dir` query params; applied filter leaves no filter data in href; click-through with filter + sort active lands on print view showing every entry (including filtered-out) in sorted order and calls print after frames; deleting the sorted column via Edit table drops the sort params; print route added to the spec's routes |
| Rendered `BundlePageComponent` | extend `bundle-page.spec.ts` | bundle Export link href `/bundles/:id/print` with no query params; collection view inside the bundle still offers its own Export link to `/collections/:activeId/print` (with sort params when the tab has a sort); print route added to the spec's routes |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run`, `npm test` (includes build-config verification) |

Note: jsdom does not evaluate `@media print`, so the print CSS rules are verified by inspection/build; rendered specs assert the DOM structure and classes (`.app-header` outside the print view, `.print-toolbar`, `.print-table`, sibling `.print-section`s) that the print rules target.

## Resolved decisions

Confirmed 2026-12-28:

1. **Bundle export uses the default sort for every collection.** A bundle print renders one section per collection in tab order and every section is default-sorted (first column ascending), even if the active tab had a custom sort — mixing one custom-sorted section with default-sorted ones would read inconsistently. The bundle Export link carries no sort params.
2. **A collection inside a bundle remains exportable on its own.** The collection view header always offers Export, and inside a bundle it prints only that collection to `/collections/:collectionId/print`; the bundle header's Export prints the whole bundle.

`CONTEXT.md` **Print view** entry is updated with the bundle-default-sort rule.

No blocking decision remains.
