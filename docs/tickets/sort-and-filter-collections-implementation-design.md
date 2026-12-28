# Implementation Design: Sort and filter collections

Source ticket: [Sort and filter collections](./tickets.md#sort-and-filter-collections)

## Context

[collection-page.ts](../../ClientApp/src/app/components/collection-page/collection-page.ts) currently loads the collection's columns and all entries (`listEntries` returns them in creation order) and renders them directly in the wide table or phone cards. There is no view state and no sorting or filtering anywhere.

This ticket adds one pure table-view module that owns default sort, comparators, tiebreaks, filtering, state transitions, and reconciliation, plus the collection view UI: sortable header buttons, text starts-with inputs and enum multi-select popovers on headers, active-filter chips, and the filtered-empty state. The rules are fixed by the feature spec sections [Table and Sorting and filtering](../features/my-collections.md) and the ticket; no blocking decision remains.

Scope notes taken directly from the spec:

- Sort/filter controls live on the wide-screen table headers. The phone cards render the same resulting entries (default/active sort and active filters); there is no phone toolbar.
- Unchecked bool cells are stored absent by the existing model, so they are empty values and sort last like any other blank. The bool comparator still orders an explicitly present `false` before `true`.
- Print/export (later ticket) can apply the active/default sort to full data with filters empty; reader views (later ticket) can reuse the same pure helper.

## Module interface

### Pure table-view module — new `ClientApp/src/app/utils/table-view.utils.ts`

No Angular, no I/O, no mutation. Inputs are `Column[]` and `EntryRow[]` from [library.model.ts](../../ClientApp/src/app/models/library.model.ts), with `EntryRow.values` using the existing "absent key = empty cell" representation. Column order is derived through the existing `orderColumns` helper in [column-editing.utils.ts](../../ClientApp/src/app/utils/column-editing.utils.ts).

```ts
export type SortDirection = 'asc' | 'desc';

export interface TableSort {
    columnId: string;
    direction: SortDirection;
}

export type ColumnFilter =
    | { kind: 'text'; startsWith: string }   // trimmed, non-blank
    | { kind: 'enum'; valueIds: string[] };  // non-empty subset of column.enumValues ids

export interface TableViewState {
    /** null means default sort: first column by column order, ascending. */
    sort: TableSort | null;
    /** Only active, non-blank filters keyed by column id; absent key = no filter. */
    filters: Record<string, ColumnFilter>;
}

export interface ActiveFilterChip {
    columnId: string;
    columnLabel: string;
    label: string; // e.g. `Name: starts with "dark"` or `Condition: M, VG`
}

export function defaultViewState(): TableViewState; // fresh { sort: null, filters: {} }

export function resolveSort(columns: Column[], state: TableViewState): TableSort | null;
// state.sort when its column exists; else first column by orderColumns(columns), ascending; else null

export function toggleSort(columns: Column[], state: TableViewState, columnId: string): TableViewState;
// resolved sort on the same column -> flip asc/desc; different column -> ascending; absent column -> unchanged

export function setTextFilter(state: TableViewState, columnId: string, text: string): TableViewState;
// trims; blank removes filters[columnId]; otherwise { kind: 'text', startsWith: trimmed }

export function toggleEnumFilterValue(state: TableViewState, columnId: string, valueId: string): TableViewState;
// toggles valueId in valueIds; empty selection removes filters[columnId]

export function clearFilter(state: TableViewState, columnId: string): TableViewState;
export function clearAllFilters(state: TableViewState): TableViewState; // sort preserved

export function reconcileViewState(columns: Column[], state: TableViewState): TableViewState;
// explicit sort column gone -> sort null (default); filters for missing/wrong-type columns dropped;
// enum value ids no longer in column.enumValues dropped; filters that become blank dropped

export function applyTableView(columns: Column[], entries: EntryRow[], state: TableViewState): EntryRow[];
// filters entries with AND across active filters, then orders by resolved sort; returns a new array

export function activeFilterChips(columns: Column[], state: TableViewState): ActiveFilterChip[];
```

Rules:

- **Default sort:** `sort: null` resolves to the first column by column order, ascending. Keeping `null` means the default follows the first column if columns are reordered in Edit table.
- **Missing value in the sort column:** absent/non-matching cells — text/date not a non-empty string; number/decimal not a finite number; enum not a string present in `column.enumValues` (stale ids read blank); bool absent only (`false` counts as a present value). Missing entries come after entries with a value in both directions; two missing entries tiebreak by creation time.
- **Present-value comparators (ascending):**
  - text: lowercased lexicographic comparison, case-insensitive
  - number, decimal: numeric
  - enum: index in `column.enumValues` (array order, not label/id)
  - date: lexicographic `YYYY-MM-DD` (chronological, oldest first)
  - bool: `false` before `true`
- **Descending** reverses only the present-value comparison. Blank placement and tiebreaks do not reverse.
- **Tiebreak for every comparison:** entry `createdAt` ascending (oldest first), then entry `id` ascending. This applies in descending too.
- **Text filter:** stored input is trimmed; blank removes the filter. Match is lowercased `startsWith` against the cell's lowercased string; empty cells do not match an active filter.
- **Enum filter:** entry matches when its cell value is one of `valueIds`; empty or stale cells do not match. Empty selection removes the filter.
- **Filter combination:** every active filter must match (AND). `applyTableView` ignores filter entries for absent columns or a kind that does not match the column type defensively; `reconcileViewState` removes them.
- **Chips:** one per active filter, in column order. Text: `Name: starts with "dark"`. Enum: selected value labels joined with `, ` in enum value order, e.g. `Condition: M, VG`.
- **Sort toggle detail:** since the default first-column sort is already ascending, tapping the first column's header flips to descending; tapping another column starts ascending; tapping the current column again flips back.

### CollectionPageComponent

- Keeps a new `viewState = signal<TableViewState>(defaultViewState())`.
- Derived computeds:
  - `columns` = ordered `details().columns` via `orderColumns`
  - `effectiveSort` = `resolveSort(columns(), viewState())`
  - `visibleEntries` = `applyTableView(columns(), entries(), viewState())`
  - `filterChips` = `activeFilterChips(columns(), viewState())`
  - `filteredEmpty` = `entries().length > 0 && visibleEntries().length === 0 && filterChips().length > 0`
- Ephemeral reset: in the existing route `paramMap` subscription (before loading), set `viewState.set(defaultViewState())`. Leaving the collection destroys the component; reopening the app creates a fresh component; future bundle tab switching must also land on a different collection id or a fresh instance.
- After `onDefinitionChanged` reloads columns/entries, reconcile: `viewState.set(reconcileViewState(details.columns, viewState()))`. Keep `entries()` as the full list; the definition modal continues to receive full `entries()` so affected-entry counts include entries hidden by filters.
- Event handlers delegate to the helper and set `viewState`: toggle sort, text filter input, enum checkbox toggle, clear one filter, clear all filters. Checkbox `checked` is derived from the state; `change` calls `toggleEnumFilterValue`.
- Template:
  - Render `visibleEntries()` in both the wide table and phone cards; keep row-form/edit/delete flows and reload behaviour unchanged.
  - Filter chips row above the table/cards when `filterChips().length > 0`: chip label, per-chip remove button with accessible name `Clear {columnLabel} filter`, and a `Clear filters` button.
  - Wide table headers: `<th scope="col" [attr.aria-sort]="ariaSort(column)">` where active column is `ascending`/`descending` and others are `none`. Contains a `button.sort-header-button` whose accessible name includes the column label and a visually hidden "sorted ascending/descending" when active, plus an `aria-hidden` indicator.
  - Text column headers add an input (`type="search"`, accessible label `Filter {column.label}`) bound to the current text filter and wired to `setTextFilter`.
  - Enum column headers with at least one value add a `<details>` popover: summary labelled `Filter {column.label}` (optionally showing selected count), with a checkbox per enum value in order; toggling calls `toggleEnumFilterValue`.
  - Empty states: if `entries().length === 0`, show the existing `No entries yet…` message; else if `filteredEmpty()`, show a calm filtered-empty message (e.g. `No entries match these filters.`) instead of rows/cards. Chips and header controls stay visible so filters can be changed or cleared.
  - Chips row and filtered-empty message also render in phone layout (e.g. state carried across a resize).

No `LibraryService`, repository, sync, database, or model changes are needed.

## Outcomes

| Situation | Result |
| --- | --- |
| Collection opens (wide or phone) with entries | Entries ordered by the first column by column order, ascending; entries with no value in that column after valued ones; ties creation time oldest first; no filters or chips |
| Tap another column's header | That column becomes the single sort column, ascending; previous header no longer indicates sort; new header exposes `aria-sort="ascending"` |
| Tap the current sort column's header | Direction toggles ascending ↔ descending; header exposes the new `aria-sort`; blanks remain last; ties stay oldest first |
| Tap the first column's header while default ascending is in effect | Toggles to descending (resolved current sort is the first column ascending) |
| Text values differ only by case | Treated as equal; order falls through to creation-time tiebreak |
| Enum sort | Follows enum value array order; an entry whose enum id is no longer in the column sorts as a blank (last) |
| Bool sort | Present `false` before `true` ascending, reversed descending; unchecked/absent cells are empty values and sort last in both directions |
| Descending sort | Present values reversed; blanks last; creation-time tiebreak still oldest first |
| Explicit sort column deleted in Edit table | Reconciled to `sort: null`; falls back to the current first column ascending |
| Columns reordered while default sort (`sort: null`) is active | Default sort follows the new first column ascending |
| Text filter typed | Case-insensitive starts-with match on that column; whitespace-only input removes the filter; non-matching and empty cells hidden |
| Enum filter values selected | Only entries whose cell holds one of the selected value ids remain; empty cells hidden; unchecking the last value removes the filter |
| Filters on different columns | Entry remains only if it matches every active filter (AND); one chip per filtered column |
| Active filters | Each chip shows a readable summary and has a clear action; `Clear filters` clears all filters while keeping sort; clearing a filter resets its control |
| Entries exist but filters match none | Calm filtered-empty message shown instead of rows/cards and instead of the collection's "No entries yet" state; chips and controls remain usable |
| Collection has no entries | Existing "No entries yet" empty state shown, whether or not a filter is active |
| Add, edit, or delete an entry with view state active | View state unchanged; entries reload and re-filter/re-sort; matching entries appear, non-matching hidden; Edit table still receives the full entries list |
| Edit table changes columns with active state | Filters for deleted columns removed; removed enum ids dropped from filters (filter removed if empty); stale sort falls back to default; renamed column/value labels appear in chips; valid state preserved |
| Leave collection (Back, another collection, future bundle tab switch) and return | Default view: first column ascending, no filters, no chips |
| Reopen app | Default view |
| Phone layout | Cards render the same sorted/filtered entries as the table; no header/filter controls on phone; chips and filtered-empty message render when active (e.g. after resize) |
| Future print export | Helper applies the current/default sort to full entries with no filters, so export stays filter-independent |

## Main path

```text
route param for collectionId changes:
    viewState = defaultViewState()          # reset ephemeral state
    load details + entries

render collection:
    columns = orderColumns(details.columns)
    effectiveSort = resolveSort(columns, viewState)
    visible = applyTableView(columns, entries, viewState)
    chips = activeFilterChips(columns, viewState)
    if entries is empty: show "No entries yet"
    else if visible is empty and chips nonempty: show calm filtered-empty message

header sort button clicked(columnId):
    viewState = toggleSort(columns, viewState, columnId):
        current = resolveSort(columns, viewState)
        if current?.columnId == columnId:
            next = { columnId, direction: current.direction == 'asc' ? 'desc' : 'asc' }
        else if column exists:
            next = { columnId, direction: 'asc' }
        else: return state
        return { ...state, sort: next }

text filter input(columnId, text):
    viewState = setTextFilter(viewState, columnId, text):
        value = trim(text)
        if value == '': remove viewState.filters[columnId]
        else filters[columnId] = { kind: 'text', startsWith: value }

enum filter checkbox(columnId, valueId):
    viewState = toggleEnumFilterValue(viewState, columnId, valueId):
        selected = current enum valueIds for columnId, or []
        next = toggle valueId in selected
        if next is empty: remove filters[columnId]
        else filters[columnId] = { kind: 'enum', valueIds: next }

chip clear(columnId): viewState = clearFilter(viewState, columnId)
clear filters: viewState = clearAllFilters(viewState)   # sort untouched

applyTableView(columns, entries, state):
    result = entries filtered by every active filter:
        text: cell is string and lowercase(cell) startsWith lowercase(filter.startsWith)
        enum: cell is string and cell in filter.valueIds
      (filters for absent/wrong-kind columns are ignored)
    sort = resolveSort(columns, state)
    if sort is null: return result
    column = columns.find(id == sort.columnId)
    return copy(result).sort((a, b) => compareEntries(column, sort.direction, a, b))

compareEntries(column, direction, a, b):
    left = a.values[column.id]; right = b.values[column.id]
    leftMissing = !hasSortValue(column, left); rightMissing = !hasSortValue(column, right)
    if leftMissing and rightMissing: return tiebreak(a, b)
    if leftMissing: return 1
    if rightMissing: return -1
    cmp = comparePresent(column, left, right)   # ascending order for the type
    if direction == 'desc': cmp = -cmp
    if cmp != 0: return cmp
    return tiebreak(a, b)                       # always oldest first

tiebreak(a, b):
    compare a.entry.createdAt ascending, then a.entry.id ascending

definition changed:
    reload details + entries
    viewState = reconcileViewState(newColumns, viewState)
```

## Side-effect order and invariants

- Purely client-side view state: no writes, no outbox operations, no `LibraryService` or repository calls, no async. Sort/filter handlers change one signal; nothing is persisted.
- `viewState` lives only in `CollectionPageComponent` and resets on collection id change/component destruction; it survives entry reloads after add/edit/delete and survives layout switches.
- `entries()` remains the full collection entries and is the only source for the definition modal's usage counts and future print export. `visibleEntries()` feeds only table/card rows.
- `applyTableView` is deterministic: every comparison resolves by value, then creation time, then id; blanks stay last in both directions.
- State invariant: `filters` contains only non-blank filters for columns of matching type; transitions enforce it, and `reconcileViewState` re-establishes it after column edits.
- No stale column id can break rendering: `resolveSort` falls back to the default and `applyTableView` ignores invalid filters.
- Existing edit/row-form flows are untouched; the modal still opens with full entries and row-form saves reload entries into the same view state.
- Related pure rules remain in one place: `orderColumns`/`compareColumnOrder` from `column-editing.utils.ts` for first-column default resolution; `EntryRow`/`Column` from `library.model.ts`.

## Internal seams

- **`table-view.utils.ts`** — pure module owning view rules: state types, state transitions, sort resolution, comparators, missing handling, filtering, tiebreak, reconciliation, chip descriptions.
- **`CollectionPageComponent`** — owns ephemeral `viewState`, derived computeds, reset/reconcile hooks, and template markup (chips row, table headers with controls, filtered-empty message, cards using `visibleEntries`).
- Existing `LibraryService` and `SyncRepository` are unchanged and not given new seams. No new services, DI registrations, or components are needed.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Pure `table-view.utils` | new `src/app/utils/table-view.utils.spec.ts` | default sort is first column by column order ascending (including unordered input); `toggleSort` same column asc↔desc, other column asc, first column default → desc, absent column unchanged; every comparator (text case-insensitive, number, decimal, enum value order, stale enum id as missing, date, bool false before true); blanks last asc and desc; creation-time tiebreak oldest first in both directions; AND filters across columns; text filter case-insensitive starts-with and blank removal; enum multi-select and last-value removal; clear one/clear all filters preserve sort; state transitions preserve unrelated state; reconcile deleted sort column, deleted filter column, removed enum filter value, renamed labels via chips; `activeFilterChips` labels and column order; export-style call with `filters: {}` returns all entries sorted |
| Rendered `CollectionPageComponent` with fake `LibraryService` + fake `LayoutService` | extend `src/app/components/collection-page/collection-page.spec.ts` | wide table default sort applies to out-of-order entries (blanks last); header click sorts another column ascending; same header toggles descending; headers expose `aria-sort` ascending/descending/none; text filter input filters case-insensitively starts-with and shows chip; enum filter popover multi-select filters and shows chip; two filters combine with AND; chip clear removes only that filter; Clear filters removes all chips/filters and keeps sort; filtered-empty shows calm message and hides rows/cards when entries exist but none match; no-entries collection keeps existing empty state; add/edit entry reload keeps active sort/filter; definition modal still receives full entries while view is filtered; route collection id change resets to default; leave and return resets to default; phone cards render the sorted/filtered entries and show chips/filtered-empty when state is active across layout switch; existing row-form/definition tests remain green |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run`, `npm test` (includes build-config verification) |

## Open decisions

None — the ticket and feature spec fix the behavior.
