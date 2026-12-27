# Implementation Design: Edit table with typed columns

Source ticket: [Edit table with typed columns](./tickets.md#edit-table-with-typed-columns)

## Context

Collections currently have a single fixed `Name` text column. `LibraryService` owns collection/entry reads and writes through `SyncRepository` (outbox-first, one transaction per write; `apply` already supports creates, per-field coalescing patches, and deletes with locally purged children). `RowFormComponent` already renders inputs for every data type, but number/decimal/date validation is loose (any finite number, any non-empty date string).

This ticket adds the collection definition editor and tightens typed values:

1. **Collection definition editing.** An **Edit table** action on the collection page opens a modal that edits the collection's name/description, lists columns in order, and navigates between the list and a column form. The library gains update/delete for collections and columns plus column create/update/reorder/delete. Collection and column deletes must cascade to children (columns, entries, cell values; cells) using the existing `SyncRepository.apply` delete-with-children rule, in one transaction.
2. **Column order normalization.** A pure helper owns ordering (`position`, `createdAt`, `id`), moving a column up/down, rewriting positions as 1..n, and reporting only the positions that changed so the library patches minimally. Duplicate positions (concurrent reorders) are resolved by the same order and normalized on the next reorder.
3. **Typed value rules.** Number (whole, safe integer), decimal (finite, ≤ 6 decimal places), date (real `YYYY-MM-DD` calendar date, no timezone conversion), and bool (absent = unchecked) live once in `entry-values.utils.ts`, shared by form validation (`buildEntryValues`, inline errors before any library call) and read/write normalization (`normalizeCellValue`).

Out of scope here (later tickets): enum column creation and the values editor (the model value exists and the row form already renders an enum select; the create type list offers the other five types), column/entry limits, sorting/filtering, presets, bundles, export, sync.

## Module interface

### Domain model additions (`src/app/models/library.model.ts`)

```ts
export type ColumnCreateDataType = 'text' | 'number' | 'decimal' | 'date' | 'bool';

export interface UpdateCollectionInput { name: string; description?: string | null; }
export type UpdateCollectionResult =
    | { status: 'saved'; collection: Collection }
    | { status: 'invalid-name' }
    | { status: 'not-found' };

export type DeleteCollectionResult = { status: 'deleted' } | { status: 'not-found' };

export interface CreateColumnInput { label: string; dataType: ColumnCreateDataType; }
export type CreateColumnResult =
    | { status: 'created'; column: Column }
    | { status: 'invalid-label' }
    | { status: 'invalid-type' }
    | { status: 'collection-not-found' };

export type UpdateColumnResult =
    | { status: 'saved'; column: Column }
    | { status: 'invalid-label' }
    | { status: 'not-found' };

export type DeleteColumnResult =
    | { status: 'deleted' }
    | { status: 'last-column' }
    | { status: 'not-found' };

export type ReorderColumnResult =
    | { status: 'reordered'; columns: Column[] }
    | { status: 'unchanged'; columns: Column[] }
    | { status: 'not-found' };
```

### `LibraryService` additions

- `updateCollection(collectionId, input): Promise<UpdateCollectionResult>` — name trimmed (blank → `invalid-name`), description trimmed → `null` when blank, collection must be live; patches only changed fields (`name`, `description`).
- `deleteCollection(collectionId): Promise<DeleteCollectionResult>` — live collection delete with its live columns, entries, and cell values as children.
- `createColumn(collectionId, input): Promise<CreateColumnResult>` — label trimmed (non-blank), type must be one of text/number/decimal/date/bool; appends the column last.
- `updateColumn(columnId, input): Promise<UpdateColumnResult>` — label trimmed (non-blank); patches `label` only (type is never editable).
- `deleteColumn(columnId): Promise<DeleteColumnResult>` — refuses the last remaining column (`last-column`), otherwise deletes the column with its live cell values as children.
- `reorderColumn(columnId, direction: 'up' | 'down'): Promise<ReorderColumnResult>` — swaps with the neighbour, rewrites positions 1..n, patches only changed positions.
- `getCollection`/column ordering reuse the helper's comparator (position, createdAt, id).

### Pure helpers (`src/app/utils/column-editing.utils.ts`)

```ts
export function compareColumnOrder(left: Column, right: Column): number;  // position, createdAt, id
export function orderColumns(columns: Column[]): Column[];                // sorted copy
export function nextColumnPosition(columns: Column[]): number;            // last ordered position + 1 (1 when none)
export function canDeleteColumn(columns: Column[]): boolean;              // length > 1
export interface ColumnPositionChange { columnId: string; position: number; }
export interface ColumnReorderOutcome {
    columns: Column[];               // ordered, positions set to 1..n
    changes: ColumnPositionChange[]; // only columns whose stored position differs
}
export function reorderColumns(columns: Column[], columnId: string, direction: 'up' | 'down'): ColumnReorderOutcome | null; // null when id absent
export function columnTypeLabel(dataType: ColumnDataType): string;        // Text, Number, Decimal, Date, Yes/No, Enum
export const COLUMN_CREATE_TYPES: { dataType: ColumnCreateDataType; label: string }[];
```

### `entry-values.utils.ts` changes

- `isValidCalendarDate(text: string): boolean` — strict `YYYY-MM-DD` with real month/day and leap-year rules, pure arithmetic (no `Date` UTC conversion).
- `decimalPlaces(value: number): number` — finite decimal places of a number (handles exponent notation).
- `buildEntryValues` tightens validation with per-type inline messages:
  - number: whole, safe integer — trimmed text matches `/^-?\d+$/` and `Number.isSafeInteger`.
  - decimal: `/^-?\d+(\.\d{1,6})?$/` and finite.
  - date: `isValidCalendarDate`.
  - text, enum, bool unchanged.
- `normalizeCellValue` applies the same rules on reads/writes (number safe integer only; decimal finite with ≤ 6 places; date valid calendar date).

### Components

**`ColumnFormComponent`** (`app-column-form`, `components/column-form/`) — presentational:

- Inputs: `column: Column | null` (null = create), `busy`, `errorMessage`.
- Outputs: `saved: { label: string; dataType: ColumnDataType }`, `back: void`.
- Renders a back arrow button (`aria-label="Back to columns"`), title "Add column" / "Edit column", **Label** text input (focused on open), and either a **Data type** `<select>` (Text, Number, Decimal, Date, Yes/No) on create or a read-only type value with the hint "The data type can't be changed. Delete this column and add a new one to change its type." on edit. Save validates the non-blank label inline ("Give the column a label.") and emits nothing when blank.

**`CollectionDefinitionModalComponent`** (`app-collection-definition-modal`, `components/collection-definition-modal/`) — injects `LibraryService`; owns its write/busy/error orchestration:

- Inputs: `collection: Collection`, `columns: Column[]`.
- Outputs: `changed: void`, `deleted: void`, `closed: void`.
- Dialog (`role="dialog"`, `aria-modal="true"`, title "Edit table", Close button). Two internal views:
  - **List view:** collection details form (Name, Description, **Save details**); ordered column list — one row per column showing order number (ordered index + 1), label, type label, up/down arrows (disabled at ends), and Delete (not rendered when only one column remains); tapping the row's label button opens the column form; **Add column** below the last row; **Delete collection** action with an inline confirmation ("Delete this collection? Its entries and columns will be deleted too." / Delete collection / Keep collection).
  - **Column form view:** renders `app-column-form` (create blank or prefilled edit); back arrow returns to the list; successful save returns to the list and emits `changed`; rejection stays on the form with a quiet error.
- Column delete confirmation is inline on the row: `Delete column "<label>"? Its values will be removed.` / Delete column / Keep column.
- Escape: dismisses an open confirmation → otherwise returns from the column form to the list → otherwise closes the modal (emits `closed`). All actions disabled while busy.

**`CollectionPageComponent`** changes:

- Header gains an **Edit table** button (`.edit-table-button`); opening the modal closes any open row form.
- `changed` → reload `getCollection` + `listEntries` and update signals in place (table headers/cards refresh, modal stays open).
- `deleted` → close the modal and navigate to `/`.
- `closed` → close the modal. Route change closes the modal.

## Outcomes

| Situation | Result |
| --- | --- |
| `updateCollection` with changed name and/or description | `saved`; only changed fields patched (entity + one coalescing patch op per field) in one transaction; returned collection reflects new values |
| `updateCollection` with nothing changed | `saved`; no entity writes, no outbox changes |
| `updateCollection` with blank/whitespace name | `invalid-name`; nothing written |
| `updateCollection` for missing/deleted collection | `not-found`; nothing written |
| `deleteCollection` with unsubmitted create op | collection, its columns, entries, cells, and all their outbox ops removed in one transaction; `deleted` |
| `deleteCollection` on an acknowledged collection | collection tombstoned + delete op queued, its patch ops dropped, columns/entries/cells and their outbox ops removed in one transaction; `deleted` |
| `deleteCollection` for missing/deleted collection | `not-found`; nothing written |
| `createColumn` with non-blank label and allowed type | `created`; column appended last (position = last ordered position + 1), enumValues `null`, one create op, one transaction |
| `createColumn` with blank label | `invalid-label`; nothing written |
| `createColumn` with `enum` or unknown type | `invalid-type`; nothing written |
| `createColumn` for missing/deleted collection | `collection-not-found`; nothing written |
| `updateColumn` with changed label | `saved`; only field `label` patched (type/enumValues/position untouched); returned column has new label |
| `updateColumn` with unchanged label | `saved`; nothing written |
| `updateColumn` with blank label | `invalid-label`; nothing written |
| `updateColumn` for missing/deleted column | `not-found`; nothing written |
| `deleteColumn` when other columns exist | `deleted`; column deleted with its live cell values as children in one transaction; remaining columns keep stored positions |
| `deleteColumn` for the last remaining column | `last-column`; nothing written |
| `deleteColumn` for missing/deleted column | `not-found`; nothing written |
| `reorderColumn` up/down away from a boundary | `reordered`; neighbour swapped, positions rewritten 1..n, only columns whose position changed patched in one transaction; returns new ordered columns |
| `reorderColumn` at a boundary with normalized positions | `unchanged`; nothing written |
| `reorderColumn` with duplicate positions | ordered by position, createdAt, id before moving; positions written 1..n; `reordered` when any position changes (even at a boundary), `unchanged` otherwise |
| `reorderColumn` for missing/deleted column | `not-found`; nothing written |
| Edit table opened | modal shows prefilled name/description and ordered column rows with order numbers 1..n, type labels, up/down, and delete (absent with one column) |
| Column row tapped / Add column pressed | column form prefilled (edit: read-only type + delete-and-re-add hint, no type select) or blank (create: type select with five types) |
| Back arrow / Escape in column form | returns to list, drafts discarded, nothing written |
| Column form saved with blank label | inline message, nothing emitted, nothing written |
| Column form saved valid (create or edit) | library called; on success returns to list and emits `changed`; on rejection stays on form with quiet error |
| Up/down pressed | `reorderColumn`; on `reordered` emits `changed`; on `unchanged` nothing reloads; on rejection quiet error in the modal |
| Column Delete pressed → confirm | `deleteColumn`; on `deleted` emits `changed`; cancel/Escape dismisses confirmation; storage failure shows quiet error |
| Save details with blank name | inline message, nothing emitted, nothing written |
| Save details valid | `updateCollection`; on `saved` emits `changed`; on rejection quiet error |
| Delete collection pressed → confirm | confirmation states entries and columns are deleted too; confirm calls `deleteCollection`; on `deleted` emits `deleted` (page closes modal and navigates to `/`); cancel dismisses |
| Close button / Escape in list view | emits `closed`; page unmounts the modal; nothing written |
| Collection page | Edit table opens the modal; `changed` reloads details and entries in place; `deleted` navigates home; route change closes the modal |
| Row form number draft "2026" | value `2026` |
| Row form number draft "2.5", "abc", or unsafe integer | inline "Enter a whole number." on that field; nothing emitted or written |
| Row form decimal draft "9.99" or "0.000001" | value `9.99` / `0.000001` |
| Row form decimal draft "1.2345678", "abc", or "1e3" | inline "Enter a number with up to 6 decimal places."; nothing emitted or written |
| Row form date draft "2026-12-27" or leap day "2028-02-29" | value kept as `YYYY-MM-DD` string (no timezone conversion) |
| Row form date draft "2026-02-30", "2026-13-01", "2026-2-3", "27-12-2026" | inline "Enter a valid date (YYYY-MM-DD)."; nothing emitted or written |
| Row form bool unchecked/absent | empty (not a value); checked → `true` |
| Row form save with any field error or every field empty | nothing emitted, no library call, nothing in the outbox |

## Main path

```text
updateCollection(collectionId, input):
    owner = activeOwnerId(); name = trim(input.name)
    if name is empty: return invalid-name
    record = repository.getLive(owner, 'collection', collectionId)
    if record is null: return not-found
    description = trim(input.description ?? '') or null
    patches = []
    if name != record.fields.name:
        patches += { collection, collectionId, field: 'name', value: name }
    if description != (record.fields.description ?? null):
        patches += { collection, collectionId, field: 'description', value: description }
    if patches not empty: repository.apply(owner, { patches })       # one transaction
    return saved { collection: mapped record with updated fields }

deleteCollection(collectionId):
    owner = activeOwnerId()
    record = repository.getLive(owner, 'collection', collectionId)
    if record is null: return not-found
    columns = live 'column' where collectionId
    entries = live 'entry' where collectionId
    cells   = live 'entry_value' where collectionId or entryId in entries
    children = columns + entries + cells as { entityType, id }
    repository.apply(owner, { deletes: [ { collection, collectionId, children } ] })
    return deleted

createColumn(collectionId, input):
    owner = activeOwnerId()
    if repository.getLive(owner, 'collection', collectionId) is null:
        return collection-not-found
    label = trim(input.label); if label is empty: return invalid-label
    if input.dataType not in [text, number, decimal, date, bool]: return invalid-type
    siblings = live 'column' where collectionId
    position = last ordered sibling position + 1 (1 when none)
    column = { id: new UUID, collectionId, label, dataType: input.dataType,
               position, enumValues: null, createdAt: now }
    repository.create(owner, [ column entity ])                      # one transaction
    return created { column }

updateColumn(columnId, input):
    owner = activeOwnerId()
    record = repository.getLive(owner, 'column', columnId)
    if record is null: return not-found
    label = trim(input.label); if label is empty: return invalid-label
    if label == record.fields.label: return saved { mapped record }
    repository.apply(owner, { patches: [ { column, columnId, field: 'label', value: label } ] })
    return saved { mapped record with label }

deleteColumn(columnId):
    owner = activeOwnerId()
    record = repository.getLive(owner, 'column', columnId)
    if record is null: return not-found
    siblings = live 'column' where collectionId == record.fields.collectionId
    if siblings.length <= 1: return last-column
    children = live 'entry_value' where columnId == columnId mapped to { entityType, id }
    repository.apply(owner, { deletes: [ { column, columnId, children } ] })
    return deleted

reorderColumn(columnId, direction):
    owner = activeOwnerId()
    record = repository.getLive(owner, 'column', columnId)
    if record is null: return not-found
    siblings = live 'column' where collectionId == record.fields.collectionId
    outcome = reorderColumns(siblings, columnId, direction)
    if outcome is null: return not-found
    if outcome.changes is empty: return unchanged { columns: outcome.columns }
    patches = outcome.changes -> { column, columnId, field: 'position', value: position }
    repository.apply(owner, { patches })                             # one transaction
    return reordered { columns: outcome.columns }

reorderColumns(columns, columnId, direction):                        # pure helper
    ordered = columns sorted by (position asc, createdAt asc, id asc)
    index = index of columnId in ordered; if none: return null
    target = index - 1 when up, index + 1 when down
    if target is within bounds: swap ordered[index] and ordered[target]
    changes = []
    for (i, column) in ordered:
        if column.position != i + 1: changes += { columnId: column.id, position: i + 1 }
    return { columns: ordered with position = i + 1, changes }

column form save:
    label = trim(draft label)
    if label is empty: show inline 'Give the column a label.'; stop
    emit saved { label, dataType: create ? selected type : existing column type }

definition modal column save(editingColumn, values):
    busy = true; error = ''
    try:
        result = editingColumn is null
            ? library.createColumn(collection.id, values)
            : library.updateColumn(editingColumn.id, { label: values.label })
    catch: error = quiet message; busy = false; stop
    busy = false
    if result is not created/saved: error = message; stop
    view = list; editingColumn = null; changed.emit()

definition modal details save(drafts):
    name = trim(draft name)
    if name is empty: show inline 'Give the collection a name.'; stop
    busy = true
    try result = library.updateCollection(collection.id,
                    { name, description: trim(draft description) or null })
    catch: error = quiet message; busy = false; stop
    busy = false
    if result is not saved: error = message; stop
    changed.emit()

collection page:
    Edit table pressed -> close row form if open; definitionOpen = true
    modal changed -> details = library.getCollection(id); entries = library.listEntries(id)
    modal deleted -> definitionOpen = false; router.navigate(['/'])
    modal closed  -> definitionOpen = false
    route changes -> definitionOpen = false (alongside existing row-form close)
```

## Side-effect order and invariants

- All validation (non-blank label/name, allowed type, last-column guard, liveness) runs before any storage access; refused calls touch neither `entities` nor `outbox`.
- Every write commits entity changes and their outbox operations in one `readwrite` transaction; a failure aborts everything and leaves no partial state. Reads observe committed records only.
- Outbox-first: no local mutation without a queued op. Collection/column patches are per-field ops coalesced by `(owner, type, id, 'patch', field)` (version bumps, `createdAt` preserved, create op snapshot untouched). Creates keep a stable `operationId` and `createFields` snapshot. Deletes reuse the existing rule: unsubmitted create → purge the entity, children, and all their ops; acknowledged entity → tombstone + one delete op, drop patch ops, purge each child's record and outbox ops (children never get their own delete ops; the server cascade owns them).
- Column delete removes the column's live `entry_value` records as children in the same transaction; collection delete removes its columns, entries, and cell values as children. No cell value outlives its column locally.
- A column's `dataType` and `enumValues` are never patched after creation; the only column field patches are `label` and `position`.
- Reorder is the only operation that rewrites positions, always as 1..n ordered by (position, createdAt, id); only differing positions are patched; a boundary move with normalized positions writes nothing; duplicate positions normalize on the next reorder.
- The last column cannot be deleted (UI control absent, library returns `last-column`), so every collection keeps at least one column. Deleting a column does not renumber the remaining positions.
- The modal only mutates through the library; the page re-reads details and entries from committed records after `changed`; the modal returns to the list view only after the library confirms success; on failure it stays open with a quiet error and nothing partial is written.
- Row form validation runs before emitting `saved`; any field error or an all-empty entry emits nothing, so nothing reaches the library, repository, or outbox.
- `buildEntryValues` and `normalizeCellValue` share the same typed rules (whole safe integer number, finite decimal ≤ 6 places, real `YYYY-MM-DD` calendar date with no timezone conversion, bool `true` only), so form values and stored reads never disagree.
- No network, Supabase client, or sync processing exists on any path; all outbox operations remain `submitted: false`.

## Internal seams

- **`column-editing.utils.ts`** — ordering comparator, 1..n normalization, move/swap, changed-position diff, next position, last-column guard, type labels/options.
- **`entry-values.utils.ts`** — typed draft validation, calendar-date and decimal-place rules, draft↔value conversion, display formatting (single place for these rules).
- **`SyncRepository.apply`** — reused unchanged: single-transaction create/patch/delete-with-children, patch coalescing, unsubmitted-create cancellation, tombstone + delete op, child purge.
- **`LibraryService`** — liveness checks, trimming/validation, minimal field/position diffs, child collection for cascades, domain mapping, reuse of the column comparator.
- **`ColumnFormComponent`** — label/type inputs, create select vs edit read-only hint, inline blank-label error, emits intents only.
- **`CollectionDefinitionModalComponent`** — list ↔ column view state, details draft/save, column rows and reorder/delete confirmations, collection delete confirmation, busy/error handling, library calls, emits `changed`/`deleted`/`closed`.
- **`CollectionPageComponent`** — Edit table entry point, modal open state, reload after changes, navigation after deletion.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `column-editing.utils` (pure) | `column-editing.utils.spec.ts` | order by position then createdAt then id; move up/down swaps neighbours; positions rewritten 1..n and only changed positions reported; boundary move reports no changes when normalized; duplicate positions normalize on next reorder (including a boundary press); `nextColumnPosition`; `canDeleteColumn`; `reorderColumns` returns null for an absent id; type labels and `COLUMN_CREATE_TYPES` |
| `entry-values.utils` (pure) | `entry-values.utils.spec.ts` (extend; update tightened expectations) | whole number accepted; non-integer, non-numeric, unsafe integer errors; decimal ≤ 6 places accepted, 7 places and non-numeric errors; valid dates incl. leap day, invalid `2026-02-30`, `2026-13-01`, unpadded, wrong order; `isValidCalendarDate`; `decimalPlaces`; tightened `normalizeCellValue` per type |
| `LibraryService` with real repository + `fake-indexeddb` + fake timers | `library.service.spec.ts` (extend) | `updateCollection`: minimal patches, unchanged no-op, blank name, not-found; `deleteCollection`: children collected, unsubmitted create purges all, acknowledged tombstones + delete op + purges children, not-found; `createColumn`: appended last position, entity + create op, blank label, enum/unknown type, collection-not-found; `updateColumn`: label-only patch, unchanged no-op, blank label, not-found; `deleteColumn`: cell children removed, last-column refused with nothing written, not-found; `reorderColumn`: changed-position patches only, boundary unchanged writes nothing, duplicate-position normalization, not-found |
| `CollectionDefinitionModalComponent` + `ColumnFormComponent` rendered with fake `LibraryService` | `collection-definition-modal.spec.ts` | details prefilled; save details calls `updateCollection` and emits `changed`; blank name inline error; column rows show order 1..n, label, type; row button opens prefilled column form with read-only type + hint and no type select; back arrow returns to list; Add column opens blank form with five type options; blank label inline error and no call; create/edit calls the right library method, returns to list, emits `changed`; up/down calls `reorderColumn`, boundary arrows disabled; delete column shows confirmation, confirm calls `deleteColumn`, cancel does nothing; last column has no delete control; delete collection confirmation mentions entries and calls `deleteCollection`, emits `deleted`; Escape backs out/closes; library rejection keeps the modal open with a quiet error |
| `CollectionPageComponent` rendered with fake `LibraryService` + fake `LayoutService` | `collection-page.spec.ts` (extend) | Edit table opens the modal with current collection/columns; `changed` reloads details and entries and updates table headers in place; `deleted` closes the modal and navigates to `/`; `closed` hides the modal; route change closes the modal; opening the modal closes an open row form |
| `RowFormComponent` rendered | `row-form.spec.ts` (extend) | number input "2.5" rejected inline, nothing emitted; decimal input "1.2345678" rejected inline, nothing emitted; valid whole/decimal/date/bool values emit; editing a field clears its inline error; date input invalid value rejected inline where jsdom retains it (helper spec covers the rest) |
| Project checks | `npm run typecheck`, `npx vitest run`, `npm test` | suite plus build-config verification pass |

## Resolved decisions

Confirmed 2026-12-27:

1. **Details saving:** explicit **Save details** button (no auto-save on blur); blank name rejected inline.
2. **Modal owns its writes:** the definition modal injects `LibraryService` and handles busy/error/return-to-list itself, emitting `changed`/`deleted`/`closed`; the page reloads details/entries and navigates on delete. (Row form and create-collection form stay presentational.)
3. **Order number:** shown as the ordered index + 1 (ordered by position, createdAt, id), so duplicates still display 1..n; stored positions normalize only on reorder.
4. **Type labels and options:** Text, Number, Decimal, Date, Yes/No (bool), Enum (existing model value). The create select offers the five types; the library rejects `enum` as `invalid-type` until the enum ticket.
5. **Last-column guard:** the delete control is not rendered on the only remaining column; the library also refuses with `last-column`.
6. **Inline messages:** "Give the column a label.", "Give the collection a name.", "Enter a whole number.", "Enter a number with up to 6 decimal places.", "Enter a valid date (YYYY-MM-DD)."
7. **Confirmations:** column delete is inline on the row — `Delete column "<label>"? Its values will be removed.` with Delete column / Keep column; collection delete is inline in the modal — "Delete this collection? Its entries and columns will be deleted too." with Delete collection / Keep collection.
8. **No renumber on delete:** deleting a column leaves remaining stored positions unchanged; only reorder rewrites 1..n.

No blocking decision remains.
