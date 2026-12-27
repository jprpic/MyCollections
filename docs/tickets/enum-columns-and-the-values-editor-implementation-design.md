# Implementation Design: Enum columns and the values editor

Source ticket: [Enum columns and the values editor](./tickets.md#enum-columns-and-the-values-editor)

## Context

The enum model pieces already exist: `Column.dataType` includes `'enum'`, `Column.enumValues: { id, label }[] | null`, `normalizeCellValue`/`formatCellValue` handle enum ids and labels, and `RowFormComponent` already renders an enum `<select>` with a blank choice and the values in array order. What is missing is the whole editing path:

- `createColumn` rejects `enum` as `invalid-type` and the column form does not offer Enum.
- The column form has no values editor (add, rename in place, reorder, delete with affected-entry confirmation).
- `updateColumn` only patches `label`; there is no way to persist `enumValues`, and removing a value does not clear the cells that point at it.
- The definition modal has no entries data, so it cannot show how many entries use a value before deleting it.
- The row form only renders a stale enum id as empty by accident of the browser select; the draft value itself still holds the stale id.

The ticket adds the enum data type end to end: the values editor in `ColumnFormComponent`, whole-array `enumValues` persistence through `LibraryService.updateColumn` (with atomic clearing of cells whose value id disappeared), affected-count confirmation, and explicit stale-id handling.

## Module interface

### Domain model additions (`src/app/models/library.model.ts`)

```ts
export type ColumnCreateDataType = 'text' | 'number' | 'decimal' | 'enum' | 'date' | 'bool';

export interface CreateColumnInput {
    label: string;
    dataType: ColumnCreateDataType;
    enumValues?: ColumnEnumValue[]; // used only when dataType === 'enum'
}
export type CreateColumnResult =
    | { status: 'created'; column: Column }
    | { status: 'invalid-label' }
    | { status: 'invalid-type' }
    | { status: 'invalid-enum-values' }
    | { status: 'collection-not-found' };

export interface UpdateColumnInput {
    label: string;
    enumValues?: ColumnEnumValue[]; // when provided on an enum column, replaces the whole array
}
export type UpdateColumnResult =
    | { status: 'saved'; column: Column }
    | { status: 'invalid-label' }
    | { status: 'invalid-enum-values' }
    | { status: 'not-found' };
```

`ColumnEnumValue` stays `{ id: string; label: string }`; array order is the user-visible order (index + 1). Non-enum columns keep `enumValues: null`; enum columns always have an array (possibly empty).

### Pure enum editing helpers (`src/app/utils/column-editing.utils.ts`)

```ts
export function addEnumValue(values: ColumnEnumValue[], id: string): ColumnEnumValue[]; // appends { id, label: '' }
export function renameEnumValue(values: ColumnEnumValue[], id: string, label: string): ColumnEnumValue[]; // keeps ids
export function moveEnumValue(values: ColumnEnumValue[], id: string, direction: 'up' | 'down'): ColumnEnumValue[];
export function removeEnumValue(values: ColumnEnumValue[], id: string): ColumnEnumValue[];
export function hasBlankEnumValueLabel(values: ColumnEnumValue[]): boolean;
export function normalizeEnumValues(values: ColumnEnumValue[]): ColumnEnumValue[] | null; // trim labels/ids; null on blank label/id or duplicate id; [] valid
export function enumValuesEqual(
    left: ColumnEnumValue[] | null | undefined,
    right: ColumnEnumValue[] | null | undefined,
): boolean; // null/undefined ≡ [] for comparison
export function countEnumValueUsage(entries: EntryRow[], columnId: string, valueId: string): number;
```

`COLUMN_CREATE_TYPES` gains `{ dataType: 'enum', label: 'Enum' }` in spec order: Text, Number, Decimal, Enum, Date, Yes/No.

### `entry-values.utils.ts` change

`toDraftValue` returns `''` for an enum value whose id is not present in `column.enumValues`. `normalizeCellValue`, `buildEntryValues`, and `formatCellValue` already treat a missing enum id as empty.

### `LibraryService`

- `createColumn(collectionId, input)` — accepts `enum`; for enum, normalizes `input.enumValues ?? []` (trim labels, require non-blank labels and unique non-blank ids), otherwise `invalid-enum-values`. Stores the array on the one column create entity; non-enum stores `null`.
- `updateColumn(columnId, input)` — label trimmed and non-blank. For enum columns: labels from `input.enumValues` (when provided) are normalized; `label` and `enumValues` are diffed independently; removed ids (stored ids absent from the next array) clear every live `entry_value` of that column whose stored `value` is one of those ids by patching `value: null`. Column patches and cell patches are applied in one transaction. For non-enum columns `enumValues` is ignored and only `label` can be patched.
- `dataType` and `position` are never patched.

### Components

**`ColumnFormComponent`** (`app-column-form`):

- Inputs: `column: Column | null`, `entries: EntryRow[] = []`, `busy`, `errorMessage`.
- Output: `saved: ColumnFormValue` where
  ```ts
  export interface ColumnFormValue {
      label: string;
      dataType: ColumnDataType;
      enumValues: ColumnEnumValue[] | null; // null unless the saved column is enum
  }
  ```
  plus `back: void`.
- Create type select offers the six types. When the effective type is `enum` (create select or editing an enum column), renders the **Values** editor below the type field:
  - Ordered list, one row per draft value: order number (1..n), label `<input>` (named for its position, e.g. `aria-label="Value 1 label"`), up/down buttons (disabled at ends), Delete button.
  - **Add value** below the list appends `{ id: crypto.randomUUID(), label: '' }` using the pure `addEnumValue`.
  - Typing renames in place through `renameEnumValue` (id unchanged); arrows call `moveEnumValue`.
  - Delete opens an inline confirmation on that row: `Keep value` / `Delete value`. Text uses `countEnumValueUsage(entries, column.id, value.id)` when editing (0 when creating):
    - 0: `Delete value "VG"? No entries use it.` (or `Delete this value? No entries use it.` when the draft label is blank)
    - 1: `Delete value "VG"? 1 entry uses it. Its cell will be cleared when you save.`
    - n: `Delete value "VG"? 3 entries use it. Their cells will be cleared when you save.`
  - Confirming removes the value from the draft via `removeEnumValue`; nothing is written until Save.
  - On submit, blank value labels are rejected inline (`Give each value a label.`, inputs marked `aria-invalid`), emitting nothing; otherwise labels are trimmed and emitted in draft order with their ids. Edit non-enum / create non-enum emits `enumValues: null`.
  - Exposes `dismissConfirmation(): boolean` so the modal can let Escape dismiss an open value confirmation before leaving the form.

**`CollectionDefinitionModalComponent`**:

- New input `entries: EntryRow[] = []`, passed straight to `app-column-form`.
- `saveColumn(values: ColumnFormValue)`:
  - edit enum → `updateColumn(id, { label, enumValues: values.enumValues ?? [] })`
  - edit non-enum → `updateColumn(id, { label })`
  - create enum → `createColumn(collection.id, { label, dataType: 'enum', enumValues: values.enumValues ?? [] })`
  - create non-enum → `createColumn(collection.id, { label, dataType })`
- Escape order gains one step: dismiss a value confirmation (via the column form) before backing out to the column list.
- Existing `changed` / quiet error handling unchanged.

**`CollectionPageComponent`**: passes `[entries]="entries()"` to the definition modal. On `changed`, the existing reload of `getCollection` + `listEntries` refreshes the modal's `entries` input along with the table/cards, so renamed labels and cleared cells appear in place.

## Outcomes

| Situation | Result |
| --- | --- |
| Create column form | Type select offers Text, Number, Decimal, Enum, Date, Yes/No; choosing any non-enum type shows no values editor |
| Create enum column with non-blank labels | `created`; `enumValues` stored trimmed in editor order with generated ids; one column create op; `enumValues` array is part of the create fields |
| Create enum column with no values | `created`; `enumValues: []`; select in row form offers only the blank choice |
| Create enum column with a blank value label, blank id, or duplicate id | `invalid-enum-values`; nothing written |
| Create non-enum column with `enumValues` supplied | `enumValues` ignored; stored as `null` |
| Create column with blank label / unknown type / missing collection | `invalid-label` / `invalid-type` / `collection-not-found`; nothing written |
| Values editor: Add value | Appends a blank-labeled draft row with a new id at the end |
| Values editor: rename a value in place | Draft label changes, id and position stay unchanged |
| Values editor: move up/down | Draft rows swap; arrows disabled at boundaries; ids travel with rows; ids unchanged |
| Values editor: delete pressed | Inline confirmation opens showing affected-entry count from the current `entries` input (0 when creating); nothing written yet |
| Values editor: Keep value / confirmation dismissed | Draft unchanged |
| Values editor: Delete value confirmed | Value removed from the draft only; saved later |
| Values editor: Save with any blank value label | Inline `Give each value a label.`; nothing emitted or written |
| Values editor: Save valid | Emits trimmed label, type, and the draft array in order with stable ids |
| Row form with enum column | Select offers blank choice first, then values in `enumValues` array order; chosen option's `value` is the enum value id |
| Entry with an enum id no longer in the column | Table/cards render blank (`formatCellValue`); row form selects the blank choice (`toDraftValue` → `''`); saving does not emit the stale id |
| Save enum column: rename a value only | One `column` patch for field `enumValues` with the whole array (ids unchanged); no cell writes; entries show the new label |
| Save enum column: reorder values only | One `column` patch for `enumValues` in the new order; no cell writes; row form choices and future enum sort follow the new order |
| Save enum column: add values only | One `column` patch for `enumValues`; no cell writes |
| Save enum column: remove an unused value | One `column` patch for `enumValues`; no cell writes |
| Save enum column: remove a value used by N entries | Confirmation showed N; on save one `column` patch for `enumValues` plus one `entry_value` patch (`value: null`) for each live cell holding that id, all in one transaction; n is not required to match a stale count (every matching live cell is cleared) |
| Save enum column: remove values and rename/reorder together | One `column` patch for `enumValues` (full next array) plus cell clears for all removed ids in one transaction |
| Save enum column: label changed as well | Label patch plus one `enumValues` patch (if values changed) plus any cell clears, all in one transaction |
| Save enum column: nothing changed | `saved`; no entity or outbox writes |
| Save enum column: blank column label | `invalid-label`; nothing written |
| Save enum column: invalid `enumValues` (blank label/id, duplicate id) | `invalid-enum-values`; nothing written |
| Update non-enum column with `enumValues` supplied | Ignored; label-only behavior unchanged |
| Update missing or deleted column | `not-found`; nothing written |
| Definition modal: enum column row | Shows type label Enum; opening it shows the values editor prefilled in stored order with read-only type |
| Definition modal: save enum edit | Calls `updateColumn(id, { label, enumValues })`; on success returns to list and emits `changed`; rejection keeps the form open with quiet error |
| Definition modal: Save pressed on non-enum edit | Calls `updateColumn(id, { label })` with no `enumValues` |
| Definition modal: create enum and Save | Calls `createColumn(collectionId, { label, dataType: 'enum', enumValues })` |
| Escape while a value delete confirmation is open in the column form | Confirmation is dismissed; next Escape backs out to the column list; no writes |
| Collection page after enum save | Reloads columns and entries; renamed labels show on entries; cleared cells render blank in table and cards |
| Back arrow / modal close mid-edit | Draft enum edits discarded; nothing written; cells untouched |
| Row form saving an entry with an unchanged stale enum id | Stale id is omitted from emitted values; other changed values save normally |

## Main path

```text
add value pressed:
    enumValues = addEnumValue(enumValues, crypto.randomUUID())
    confirmingDeleteId = null

label input in row(id):
    enumValues = renameEnumValue(enumValues, id, text)
    clear value-label inline error

move pressed(id, direction):
    enumValues = moveEnumValue(enumValues, id, direction)

delete pressed(id):
    confirmingDeleteId = id

keep value / Escape:
    confirmingDeleteId = null

confirm delete value(id):
    enumValues = removeEnumValue(enumValues, id)
    confirmingDeleteId = null

column form submit:
    label = trim(draft label); if empty: inline 'Give the column a label.'; stop
    if effective type is enum and hasBlankEnumValueLabel(enumValues):
        show inline 'Give each value a label.'; stop
    trimmedValues = enumValues.map(v => { id: v.id, label: trim(v.label) })
    emit saved {
        label,
        dataType: edit ? column.dataType : selected type,
        enumValues: effectiveType === 'enum' ? trimmedValues : null,
    }

delete confirmation count:
    if column is null: 0
    else countEnumValueUsage(entries, column.id, valueId)

definition modal saveColumn(values):
    busy = true; error = ''
    try:
        if editing is null:
            result = library.createColumn(collection.id, {
                label: values.label,
                dataType: values.dataType,
                enumValues: values.dataType === 'enum' ? values.enumValues ?? [] : undefined,
            })
        else if editing.dataType === 'enum':
            result = library.updateColumn(editing.id, {
                label: values.label,
                enumValues: values.enumValues ?? [],
            })
        else:
            result = library.updateColumn(editing.id, { label: values.label })
    catch: error = quiet message; busy = false; stop
    busy = false
    if result not created/saved: error = message; stop
    view = list; editingColumn = null; changed.emit()

library.createColumn(collectionId, input):
    owner = activeOwnerId()
    if getLive(owner, 'collection', collectionId) is null: return collection-not-found
    label = trim(input.label); if empty: return invalid-label
    if input.dataType not in COLUMN_CREATE_TYPES: return invalid-type
    enumValues = null
    if input.dataType === 'enum':
        enumValues = normalizeEnumValues(input.enumValues ?? [])
        if enumValues is null: return invalid-enum-values
    siblings = live columns of collection; position = nextColumnPosition(siblings)
    column = { id: UUID, collectionId, label, dataType: input.dataType, position,
               enumValues, createdAt: now }
    repository.create(owner, [ column entity with fields incl. enumValues ])   # one transaction
    return created { column }

library.updateColumn(columnId, input):
    owner = activeOwnerId()
    record = getLive(owner, 'column', columnId)
    if record is null: return not-found
    label = trim(input.label); if empty: return invalid-label
    current = mapColumn(record)
    if current.dataType !== 'enum':
        if label === current.label: return saved { column: current }
        repository.apply(owner, { patches: [ column.label = label ] })
        return saved { column: { ...current, label } }
    currentValues = current.enumValues ?? []
    nextValues = currentValues
    if input.enumValues is provided:
        normalized = normalizeEnumValues(input.enumValues)
        if normalized is null: return invalid-enum-values
        nextValues = normalized
    patches = []
    if label !== current.label:
        patches += { entityType: 'column', id: columnId, field: 'label', value: label }
    valuesChanged = not enumValuesEqual(currentValues, nextValues)
    if valuesChanged:
        patches += { entityType: 'column', id: columnId, field: 'enumValues', value: nextValues }
    removedIds = ids in currentValues not present in nextValues
    if valuesChanged and removedIds not empty:
        cells = readLive(owner, 'entry_value')
                where cell.columnId === columnId
                  and typeof cell.value === 'string'
                  and cell.value in removedIds
        for cell in cells:
            patches += { entityType: 'entry_value', id: cell.id, field: 'value', value: null }
    if patches not empty:
        repository.apply(owner, { patches })                                   # one transaction
    return saved { column: { ...current, label, enumValues: nextValues } }

entry row form init for enum column:
    draft = toDraftValue(column, initialValues[column.id])
      -> '' when value undefined or its id is not in column.enumValues
```

## Side-effect order and invariants

- All validation (non-blank column label, allowed type, enum value labels non-blank with unique non-blank ids, column liveness) runs before any write. Refused calls touch neither `entities` nor `outbox`.
- Enum value edits in the column form are drafts until Save. Add, rename, reorder, and confirmed delete change only component state; Back, modal close, or page navigation discards them. Nothing is written until the user saves the column.
- Enum values persist as exactly one column field write per save: a single `column` patch for `enumValues` carrying the whole array (coalesced by `SyncRepository` per field, last write wins), in the same transaction as any `label` patch.
- Renaming or reordering a value never touches cell records; ids are stable, so entries stay connected and display the new label after reload.
- Removing values clears cells by patching `entry_value.value = null` (the existing "clear a cell" representation, never a cell delete and never a bool `false`), for every live cell of the column whose stored value is one of the removed ids. Clearing does not depend on the displayed count being fresh.
- The `enumValues` patch and every cell-clear patch are submitted in one `SyncRepository.apply` transaction: either the array and all clears commit together or none do. No local mutation precedes its outbox operation.
- `dataType` and `position` are never patched; non-enum columns never get an `enumValues` write and keep `enumValues: null`.
- Read-side consistency: `normalizeCellValue`, `formatCellValue`, and `toDraftValue` all agree that an enum id absent from the column's current values reads as empty; `buildEntryValues` drops stale ids.
- The affected-entry count is a pure function of committed `entries` passed from the page; it is display-only and never writes.
- No network, Supabase client, or sync processing exists on any path; outbox operations remain `submitted: false`.

## Internal seams

- **`column-editing.utils.ts`** — pure enum value list operations (add, rename, move, remove), label validation/normalization, equality, affected-entry count, plus the existing column ordering helpers.
- **`entry-values.utils.ts`** — `toDraftValue` stale-id check; existing normalization/formatting stay the single typed-value rules.
- **`SyncRepository.apply`** — reused unchanged: one transaction for label patch, `enumValues` patch, and `entry_value` `value: null` patches.
- **`LibraryService.createColumn` / `updateColumn`** — type validation, enum value normalization, minimal diffs, removed-id detection, cell collection, single transaction.
- **`ColumnFormComponent`** — enum values draft state, editor rows, reorder/delete confirmation, entries-based count, `dismissConfirmation()`, emit intents only.
- **`CollectionDefinitionModalComponent`** — accepts `entries`, wires them to the column form, maps `ColumnFormValue` to the right library call, Escape order.
- **`CollectionPageComponent`** — supplies `entries()` to the modal and reloads after `changed`.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `column-editing.utils` (pure) | `column-editing.utils.spec.ts` (extend) | add appends blank value with id; rename keeps ids and order; move up/down swaps and preserves ids, boundary unchanged; remove drops only target; `countEnumValueUsage` counts matching entries only; `hasBlankEnumValueLabel`; `normalizeEnumValues` trims and rejects blank label, blank id, duplicate id, accepts `[]`; `enumValuesEqual` null/undefined/empty equivalence and detects label/id/order changes; `COLUMN_CREATE_TYPES` has six types in order including Enum |
| `entry-values.utils` (pure) | `entry-values.utils.spec.ts` (extend) | `toDraftValue` keeps a valid enum id and returns `''` for a stale id or null enumValues |
| `LibraryService` with real repository + `fake-indexeddb` + fake timers | `library.service.spec.ts` (extend; update the old test that expected enum create to be `invalid-type`) | `createColumn` enum: trimmed values in order stored and in the one create op; empty enum → `[]`; invalid enum values → `invalid-enum-values` with nothing written; non-enum ignores `enumValues` → `null`; `updateColumn` enum: rename patches only `enumValues` (same ids) with no cell ops; reorder patches `enumValues` only; remove unused value patches only `enumValues`; remove used value patches `enumValues` + `value: null` for exactly the affected cells in one transaction with other cells untouched; label + enum values together; unchanged no-op; invalid enum values, blank label, not-found; non-enum ignores `enumValues`; `dataType` never patched; one `column`/`enumValues` outbox patch carrying the whole array |
| `ColumnFormComponent` rendered | `column-form.spec.ts` (extend) | six type options incl. Enum; selecting Enum shows values editor; Add value appends blank row; rename in place keeps emitted id; up/down reorder and boundary disable; delete confirmation shows count from `entries` (0 on create, N on edit), Keep keeps, Delete removes draft; blank value label inline error and nothing emitted; valid save emits `{ label, dataType, enumValues }` with ids and trimmed labels in order; edit enum prefilled with read-only type; edit non-enum has no editor; `dismissConfirmation` |
| `CollectionDefinitionModalComponent` rendered with fake `LibraryService` | `collection-definition-modal.spec.ts` (extend) | Enum type label in column list; opening enum column shows prefilled values editor with entries passed through; delete confirmation count from entries; save edit calls `updateColumn` with `{ label, enumValues }` preserving ids; save non-enum calls `updateColumn` with `{ label }` only; create enum calls `createColumn` with `enumValues`; Escape dismisses value confirmation before backing out; failure keeps the form open with a quiet error |
| `RowFormComponent` rendered | `row-form.spec.ts` (extend) | enum select blank choice first and values in stored order; reordered `enumValues` changes option order; stale initial enum id selects the blank choice and is not emitted when saving with another changed field |
| `CollectionPageComponent` rendered with fake `LibraryService` | `collection-page.spec.ts` (extend) | modal receives current entries; after an enum save's `changed`, table/cards show renamed label and cleared cell renders blank; existing tests unchanged |
| `ColumnFormComponent`/`CollectionDefinitionModalComponent` existing specs | update type option expectations to six and `ColumnFormValue` shape | — |
| Project checks | `npm run typecheck`, `npx vitest run`, `npm test` | suite plus build-config verification pass |

## Resolved decisions

Confirmed 2026-12-27:

1. **Draft-then-save for enum values.** Add/rename/reorder/delete all edit the form draft; Save persists the whole `enumValues` array and clears cells of removed ids atomically. A confirmed delete removes the draft value, and the confirmation says the cells clear when you save. Back/close discards everything.
2. **Empty enums allowed; blank value labels rejected.** Creating an enum with zero values is allowed (the row form shows only the blank choice). Blank value labels are rejected inline with "Give each value a label." so a typo can never silently turn into a value removal.
3. **Always confirm value deletion.** Every Delete press shows the inline confirmation, including newly added values and zero usage ("No entries use it.").
4. **Create form includes the editor and fresh ids.** Choosing Enum on create shows the values editor and lets values be entered at creation; the form generates client UUID ids that are sent to `createColumn`. Type order in the create select is Text, Number, Decimal, Enum, Date, Yes/No.
5. **Affected count source and cell clearing.** The modal/form computes affected counts from the page's current `entries` input (no new library read). `LibraryService.updateColumn` always clears every live cell matching a removed id using `value: null` patches in the same transaction as the `enumValues` patch.

No blocking decision remains.
