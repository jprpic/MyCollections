# Implementation Design: Entries in the row form

Source ticket: [Entries in the row form](./tickets.md#entries-in-the-row-form)

## Context

The app shell ticket shipped the PWA shell, `OwnerScopeService` (guest scope), `SyncRepository` (outbox-first `create` in one transaction), `LayoutService.isWide`, and a collection page that renders an empty table (wide) or empty cards (phone) plus a not-found page. Only collections exist: every collection has a single `Name` text column, and there is no way to create entries.

This ticket adds entries and their cell values end to end: the library's entry reads/writes, minimal per-cell outbox operations, the row form (sheet on phones, modal on wide screens), entry rendering in both layouts, and entry deletion. Columns are still uneditable and unsortable here; typed-column editing, enum editing, sorting/filtering, export, bundles, and sync are later tickets.

Three implementation problems carry the ticket:

1. **Minimal, atomic entry writes.** Creating an entry writes one entry plus one cell record per non-empty cell; editing writes only changed cells (create a newly filled cell, patch a changed or cleared cell); deleting must cancel or tombstone correctly. All of it must commit entity state and outbox operations in one transaction.
2. **Outbox semantics for edit and delete.** `SyncRepository` only creates today. This ticket adds patches (per-field ops that coalesce) and deletes (cancelling an unsynced create vs tombstoning a synced entity with a queued delete op and locally purged children), matching OurLife's established rules.
3. **One row form, two presentations.** The same component renders every column in column order with the type's input, validates before writing, refuses a completely empty entry quietly, confirms deletion, and is a sheet on phones / modal on wide screens. It feeds both the table and the card layouts.

## Module interface

### Domain model (`src/app/models/library.model.ts`)

```ts
export type CellValue = string | number | boolean;   // non-empty domain values only
export type CellValues = Record<string, CellValue>;  // keyed by columnId; absent key = empty

export interface Entry { id: string; collectionId: string; createdAt: string; }
export interface EntryRow { entry: Entry; values: CellValues; }  // sparse: non-empty values only

export type CreateEntryResult =
    | { status: 'created'; row: EntryRow }
    | { status: 'empty' }
    | { status: 'collection-not-found' };

export type UpdateEntryResult =
    | { status: 'saved'; row: EntryRow }
    | { status: 'empty' }
    | { status: 'not-found' };

export type DeleteEntryResult = { status: 'deleted' } | { status: 'not-found' };
```

Domain emptiness is explicit: for text/number/decimal/date/enum a key is absent when there is no value; for bool only `true` is a value (unchecked and absent both read as `false`). Values are typed: text trimmed string, number/decimal finite numbers, date `YYYY-MM-DD` string, enum value id string, bool `true`.

### `LibraryService` (`src/app/services/library.service.ts`) — additions

- `listEntries(collectionId: string): Promise<EntryRow[]>` — live entries of the collection for the active owner, in creation order (`createdAt` ascending, then `id`), each with a sparse values map built from live cell records whose column is live and whose value is non-empty. Unknown/deleted collections yield `[]`.
- `createEntry(collectionId: string, values: CellValues): Promise<CreateEntryResult>` — collection must be live; values are filtered to the collection's live columns and normalized through the value helper (text trimmed, blank/orphan-enum/false-bool → empty). No non-empty value → `empty`, nothing written. Otherwise one transaction creates the entry plus one `entry_value` per non-empty cell with id `cellValueId(entryId, columnId)`.
- `updateEntry(entryId: string, values: CellValues): Promise<UpdateEntryResult>` — entry must be live; normalizes `values` the same way. No non-empty value → `empty`, nothing written. Otherwise diffs against the entry's existing live cells and writes only the changes in one transaction: newly filled cell → create cell record; changed existing cell → patch field `value`; cleared existing cell → patch `value` to `null` (or `false` for bool). Unchanged cells produce nothing.
- `deleteEntry(entryId: string): Promise<DeleteEntryResult>` — entry must be live. Queues a delete for the entry and passes its live cells as children to be purged locally (the server cascade owns cells).

Storage fields match the spec data model: `entry` → `{ collectionId, createdAt }`; `entry_value` → `{ collectionId, entryId, columnId, value }` (value may be `null` or `false` only while a cleared cell record is pending sync; reads normalize both to empty).

### `SyncRepository` (`src/app/services/sync-repository.ts`) — additions

```ts
export interface EntityPatch { entityType: SyncEntityType; id: string; field: string; value: unknown; }
export interface EntityChild { entityType: SyncEntityType; id: string; }
export interface EntityDelete { entityType: SyncEntityType; id: string; children?: EntityChild[]; }
export interface RepositoryChangeSet {
    creates?: NewEntity[];
    patches?: EntityPatch[];
    deletes?: EntityDelete[];
}
apply(ownerId: string, changeSet: RepositoryChangeSet): Promise<void>
```

- `apply` performs every create, patch, and delete for one owner in **one** `readwrite` transaction over `entities` and `outbox`, resolving only after commit; any failure aborts everything.
- `create(ownerId, entities)` keeps its existing behaviour.
- Patch: on an existing live entity, sets `fields[field]` and upserts the patch outbox op keyed by `(owner, type, id, 'patch', field)` — `version = previous + 1`, `createdAt` preserved, `submitted: false`, `failed: false`, `operationId: null`, `createFields: null`. Missing or locally deleted targets are skipped. The entity's create op and its `createFields` snapshot are never modified.
- Delete: if the entity's create op exists and is not yet `submitted`, remove the entity, its children, and all their outbox ops (no tombstone, no delete op). Otherwise put the entity with `deletedLocally: true`, remove all of its non-create outbox ops, put a `delete` outbox op for the entity, and remove each child entity record plus all of that child's outbox ops (children are covered by the server cascade and never get their own delete ops).

### Pure helpers

**`src/app/utils/entry-values.utils.ts`** (no Angular):

- `normalizeCellValue(column: Column, value: unknown): CellValue | undefined` — returns the typed domain value or `undefined` for empty/invalid. Used for both stored-record reads and write normalization (text trim + blank → empty; finite numbers only; non-empty date string; enum id present in the column's current values; bool `true` only).
- `toDraftValue(column: Column, value: CellValue | undefined): string | boolean` — initial form field value (`''`, `false` for bool, `String(number)`, enum id, date/text).
- `buildEntryValues(columns: Column[], drafts: Record<string, string | boolean>): { values: CellValues; errors: Record<string, string>; isEmpty: boolean }` — converts drafts to normalized values; blank → empty; enum draft not in the column's values → empty; non-finite number/decimal → inline error on that column. (The typed-columns ticket tightens the same helper with whole-number, decimal-places, and calendar-date rules.)
- `formatCellValue(column: Column, value: CellValue | undefined): string` — display for table and cards: text/date as-is; number/decimal `String(value)`; enum label (or `''` when the id no longer exists); bool `true` → `'Yes'`, otherwise `''`; empty → `''`.

**`src/app/utils/cell-id.utils.ts`**:

- `cellValueId(entryId: string, columnId: string): string` — deterministic UUIDv5 (fixed namespace UUID, SHA-1 over `${entryId}:${columnId}`, RFC 4122 version/variant bits), synchronous and dependency-free. Introduced now so existing cell records never need re-keying when the sync engine arrives; `test-setup.ts` stubs `crypto.subtle` with zero bytes, so a pure SHA-1 avoids a test-only trap.

### Row form (`src/app/components/row-form/`)

`RowFormComponent` (standalone, `app-row-form`):

- Inputs: `columns: Column[]`, `mode: 'create' | 'edit'`, `initialValues: CellValues` (read once on creation; the page mounts a fresh instance per open via `@if`), `busy: boolean`, `errorMessage: string`.
- Outputs: `saved: CellValues`, `deleted: void`, `cancelled: void`.
- Injects `LayoutService`; renders `.row-form-backdrop` + a dialog with `role="dialog"`, `aria-modal="true"`, `aria-labelledby="row-form-title"` (title "Add entry" / "Edit entry"), and container class `.row-form-sheet` on phones or `.row-form-modal` on wide screens.
- Fields in column order, each `<label for="row-form-field-{columnId}">{label}</label>` with the input for the type: text → text input; number → number input (`step="1"`); decimal → number input (`step="any"`); date → date input; bool → checkbox; enum → select with a blank option followed by the column's values in order. Focus moves to the first field on open. Escape cancels unless busy.
- Save runs `buildEntryValues`: field errors render inline (`aria-invalid`, described-by message) and emit nothing; an all-empty result shows a quiet `role="status"` message ("Add at least one value to save this entry.") and emits nothing; otherwise emits `saved` with the normalized values.
- Delete appears only in edit mode; first press shows an inline confirmation ("Delete this entry? Its values will be removed." with **Delete entry** / **Keep entry**), and only the confirmed button emits `deleted`.

### Collection page (`src/app/components/collection-page/`)

- On route id (and param change): load `getCollection` and `listEntries` together; `null` details still render the not-found page; a route change closes any open row form.
- Header gains an **Add entry** button (`.add-entry-button`). It opens the row form in create mode.
- Wide layout with entries: `.collection-table` with sticky header, one `.entry-row` per entry, formatted cells (blank when empty). Clicking a row opens the row form in edit mode prefilled from that `EntryRow`; the first cell also holds a focusable `.entry-open-button` (keyboard open, `stopPropagation`) for standard-key access.
- Phone layout with entries: `.collection-cards` renders one `<button class="entry-card">` per entry — headline is the first column's formatted value, then one `.entry-card-line` (label + value) for each remaining column with a non-empty value, in column order. Both layouts open the same row form.
- Empty collections keep the existing `.collection-empty` copy in the existing container.
- On `saved`: call `createEntry` or `updateEntry`; on success close the form and reload entries from the library; on `empty`/`not-found`, close and reload; on rejection keep the form open with a quiet error. On `deleted`: call `deleteEntry`, close, reload. On `cancelled`: close without writes.

## Outcomes

| Situation | Result |
| --- | --- |
| `createEntry` with at least one non-empty value | `created`; entry + one cell per non-empty value with deterministic ids, each with a create op, committed in one transaction; returned row renders immediately |
| `createEntry` with every value blank/empty | `empty`; no entry, no cells, no outbox ops |
| `createEntry` with values for unknown/other-collection columns | those keys ignored; remaining live-column values still create the entry |
| `createEntry` for a missing/deleted collection | `collection-not-found`; nothing written |
| `updateEntry` changing one cell | only that cell is written: patch `value` op (or create cell + create op if it was previously empty); unchanged cells untouched |
| `updateEntry` clearing a cell | patch `value` to `null` (non-bool) or `false` (bool); no delete op |
| `updateEntry` with no changed cells | `saved`; no entity writes and no outbox changes |
| `updateEntry` where every value is empty | `empty`; nothing written, entry unchanged |
| `updateEntry` for a missing/deleted entry | `not-found`; nothing written |
| `deleteEntry` for an entry whose create op is unsubmitted | entry, its cells, and all their outbox ops removed in one transaction; `deleted` |
| `deleteEntry` for an acknowledged entry | entry tombstoned locally + delete op queued, patch ops dropped, cells and their outbox ops removed; `deleted` |
| `deleteEntry` for a missing/deleted entry | `not-found`; nothing written |
| `listEntries` | live entries for the collection only, oldest first (`createdAt`, `id`), sparse non-empty values; deleted entries/cells, other owners, and orphan cells omitted |
| Collection view, wide, entries exist | table with sticky header and one row per entry; clicking a row or its open button opens the prefilled row form |
| Collection view, phone, entries exist | cards headed by the first column's value with label/value lines for remaining non-empty values; tapping a card opens the same form |
| Row form open (create) | sheet on phone / modal on wide; fields per column in order with the right input; blank values; focus on first field; no Delete |
| Row form open (edit) | same, prefilled from the entry; Delete present |
| Save with all fields blank | quiet message, stays open, nothing emitted, nothing written |
| Save with a non-empty value | emits normalized values; page creates/updates, closes, list refreshes |
| Save with a non-finite number/decimal | inline field message, nothing emitted |
| Delete → confirm | emits `deleted`; page deletes, closes, entry disappears |
| Delete → cancel confirmation / Escape / Cancel | confirmation dismissed or form closed, no writes |
| Storage rejects on save/delete | form stays open with a quiet error; no partial state |

## Main path

```text
listEntries(collectionId):
    owner = activeOwnerId()
    entries = live 'entry' records of owner where fields.collectionId == collectionId
    columns = live 'column' records of owner where fields.collectionId == collectionId
    cells   = live 'entry_value' records of owner where fields.collectionId == collectionId
    for each entry sorted by (createdAt asc, id asc):
        values = {}
        for each column:
            normalized = normalizeCellValue(column, cell(entry, column)?.value)
            if normalized exists: values[column.id] = normalized
        result += { entry, values }
    return result

createEntry(collectionId, values):
    owner = activeOwnerId()
    collection = repository.getLive(owner, 'collection', collectionId)
    if missing: return collection-not-found
    columns = live columns of collection
    normalized = values filtered to columns, passed through normalizeCellValue, empty dropped
    if normalized is empty: return empty                     # nothing written
    now = ISO timestamp; entryId = new UUID
    creates = [ entry { collectionId, createdAt: now } ]
    for (columnId, value) in normalized:
        creates += entry_value {
            id = cellValueId(entryId, columnId),
            fields = { collectionId, entryId, columnId, value }
        }
    repository.create(owner, creates)                        # one transaction
    return created { entry, values: normalized }

updateEntry(entryId, values):
    owner = activeOwnerId()
    entry = repository.getLive(owner, 'entry', entryId)
    if missing: return not-found
    columns = live columns of entry.collectionId
    existingCells = live 'entry_value' records of owner where entryId matches
    previous[column] = normalizeCellValue(column, existingCells[column]?.value)
    next = values filtered to columns, normalized, empty dropped
    if next is empty: return empty                           # nothing written
    changes = { creates: [], patches: [] }
    for each column:
        if previous[column] == next[column]: continue
        if next[column] exists and no cell record exists:
            changes.creates += entry_value { id: cellValueId(entryId, column.id),
                                             fields: { collectionId, entryId, columnId, value: next } }
        else if next[column] exists:
            changes.patches += { cell, field: 'value', value: next[column] }
        else if previous[column] exists:
            changes.patches += { cell, field: 'value',
                                 value: column.dataType == 'bool' ? false : null }
    if changes has no creates and no patches: return saved { entry, values: next }
    repository.apply(owner, changes)                         # one transaction
    return saved { entry, values: next }

deleteEntry(entryId):
    owner = activeOwnerId()
    entry = repository.getLive(owner, 'entry', entryId)
    if missing: return not-found
    cells = live 'entry_value' records of owner where entryId matches
    repository.apply(owner, { deletes: [ { entityType: 'entry', id: entryId,
        children: cells mapped to { entityType: 'entry_value', id } } ] })
    return deleted

row form save:
    result = buildEntryValues(columns, drafts)
    if result.errors not empty: show inline messages; stop
    if result.isEmpty: show quiet message; stop              # no emit, no library call
    emit saved(result.values)

collection page:
    openAddEntry:  mount row form (create, empty values)
    openEdit(row): mount row form (edit, row.values)
    rowForm saved(values):
        result = create ? library.createEntry(collectionId, values)
                        : library.updateEntry(row.entry.id, values)
        if result is empty or not-found: close form, reload entries; return
        if rejected: form shows quiet error; return
        close form; entries = library.listEntries(collectionId)
    rowForm deleted:
        result = library.deleteEntry(row.entry.id)
        if rejected: form shows quiet error; return
        close form; entries = library.listEntries(collectionId)
    rowForm cancelled: close form
```

## Side-effect order and invariants

- Validation, normalization, and the empty-entry refusal execute before any storage access; a refused save touches neither `entities` nor `outbox` and creates no operation. The library repeats the non-empty guard so a direct caller cannot create or empty an entry.
- Every entry write commits its entity changes and its outbox operations in **one** `readwrite` IndexedDB transaction over `entities` and `outbox`. A failure aborts everything; no partial state survives. Reads observe only committed records; there is no in-memory cache.
- Outbox-first: no local mutation exists without its queued operation. Creates get a fresh `operationId` and an immutable `createFields` snapshot; patches are per-field operations keyed by `(owner, type, entity, 'patch', field)` that coalesce (version increments, `createdAt` preserved) while the create op's snapshot stays untouched.
- One cell record per (entry, column): `cellValueId(entryId, columnId)` is deterministic. A cell record is created only when none exists for the pair; every later change — including clearing — is a `patch` to field `value`, never a delete. A new entry only stores non-empty cells. Clearing writes `null` for non-bool and `false` for bool.
- Delete order inside the transaction: if the entity's create op exists and is unsubmitted, the entry, its children, and all their outbox ops are removed outright; otherwise the entry is tombstoned, its patch ops removed, its delete op queued, and each child record and child outbox op removed. Children never get their own delete ops. Deleting an entry is idempotent at the local seam: a second call finds no live entry and writes nothing.
- `listEntries` sorts by `createdAt` then `id` and feeds both layouts from the same data, so table and cards always show the same entries and values. Entries are shown in creation order until Sort and filter arrives.
- One row form module serves both layouts; `LayoutService.isWide` changes only the container class (`row-form-sheet` vs `row-form-modal`). The form never calls the library; the page owns library calls, busy state, and errors.
- No network, Supabase client, or sync processing exists on any path; outbox operations remain `submitted: false`.

## Internal seams

- **`SyncRepository.apply`** — single-transaction create/patch/delete execution: key construction, patch-op coalescing and version bump, unsubmitted-create cancellation, tombstone + delete-op creation, child purge, transaction barrier for reads-before-writes.
- **`LibraryService`** — entry/entry_value mapping, column filtering via `normalizeCellValue`, previous-vs-next diff producing minimal creates/patches, deterministic cell ids, delete child collection, result mapping.
- **`entry-values.utils.ts`** — draft conversion, domain value normalization/emptiness, inline validation errors, display formatting (single place for the typed-columns and sort/filter rules).
- **`cell-id.utils.ts`** — deterministic UUIDv5 generation.
- **`RowFormComponent`** — draft state, input-per-type rendering, inline errors, quiet empty-entry message, delete confirmation state, sheet/modal container; emits intents only.
- **`CollectionPageComponent`** — load/reload orchestration, create/edit form state, save/delete library calls and error handling, table/card rendering.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `SyncRepository.apply` with `fake-indexeddb` | `sync-repository.spec.ts` (extend) | creates + patches in one transaction; patch updates the entity field and upserts/coalesces the per-field patch op (version incremented, `createdAt` kept, `submitted` false); patch on missing/deleted entity skipped; delete with unsubmitted create purges entity, children, and all outbox ops; delete of acknowledged entity tombstones, drops patch ops, queues one delete op, purges children and their ops; aborted transaction leaves nothing |
| `LibraryService` entries with real repository + `fake-indexeddb` + fake timers | `library.service.spec.ts` (extend) | create writes entry + non-empty cells with deterministic ids and create ops in one transaction; empty entry → `empty`, no writes; unknown collection → `collection-not-found`; `listEntries` is creation order, sparse, owner/collection scoped, excludes deleted records and orphan cells; update writes only changed cells (filled → create, changed/cleared → patch, cleared bool → `false`, cleared other → `null`), no-op save writes no ops, unchanged cells untouched; empty update refused; delete cancels an unsubmitted create vs tombstones an acknowledged entry and removes cells; `not-found` results |
| `entry-values.utils` | `entry-values.utils.spec.ts` | trim/blank rules per type; false/orphan-enum/null → empty; `buildEntryValues` error per invalid number; `formatCellValue` for every type incl. enum label, orphan enum id → blank, bool → `'Yes'`/blank, number 0 renders |
| `cell-id.utils` | `cell-id.utils.spec.ts` | same (entry, column) → same UUIDv5; different entry or column → different; version/variant bits and format; known UUIDv5 vector |
| `RowFormComponent` rendered | `row-form.spec.ts` | one labelled field per column in order with the right input per data type; sheet class on phone, modal class on wide; blank create with Save/Cancel and no Delete; prefilled edit with Delete; blank save shows quiet message and emits nothing; valid save emits normalized values; invalid number shows inline message and emits nothing; delete asks confirmation, confirm emits `deleted`, cancel keeps form; Escape/Cancel emits `cancelled`; busy disables actions; error message shown |
| `CollectionPageComponent` rendered with fake `LibraryService` + fake `LayoutService` | `collection-page.spec.ts` (extend) | loads entries after the collection; Add entry opens create form; wide table renders rows with formatted cells (empty blank) and opens the prefilled form from a row; phone cards show headline + remaining non-empty label/value lines and open the same form; empty state preserved; save calls `createEntry`/`updateEntry` and reloads entries; delete calls `deleteEntry`, closes, reloads; rejection keeps form open with quiet error; unknown id still not-found |
| Project checks | `npm run typecheck`, `npx vitest run`, `npm test` | suite plus build-config verification pass |

## Resolved decisions

Confirmed 2026-12-27:

1. **Inputs for all six data types now.** This ticket renders the type-appropriate input for every column type (text, number, decimal, date, checkbox, enum select) so "the right input per type" and "empty cells in every data type render blank" hold even though only text columns are creatable until the typed-columns ticket. Strict validation rules (whole numbers, ≤6 decimal places, real calendar dates) stay for that ticket in the same `entry-values` helper.
2. **Deterministic cell ids now.** `cellValueId(entryId, columnId)` (pure UUIDv5) is used from the first write so stored cell records and outbox ops never need re-keying when the sync engine ticket lands. A pure SHA-1 implementation avoids the test environment's zeroed `crypto.subtle` stub.
3. **Bool presentation.** A checked bool stores `true` and renders `Yes`; unchecked/absent renders blank in the table and is omitted from card lines, reading as unchecked in the form. An entry whose only values are unchecked bools is empty and refused. Clearing a checked bool patches `value: false`.
4. **Delete confirmation inside the row form.** The confirmation is an inline step in the form footer rather than a second stacked dialog.

No blocking decision remains.
