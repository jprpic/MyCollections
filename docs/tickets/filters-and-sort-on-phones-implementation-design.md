# Implementation Design: Filters and sort on phones

Source ticket: [Filters and sort on phones](./tickets.md#filters-and-sort-on-phones)

## Context

Sort and filter controls live only inside the wide-screen table header in [collection-grid.html](../../ClientApp/src/app/components/collection-grid/collection-grid.html) (`layout.isWide()`). Phones render cards and the shared filter-chips row, but there is no control to create a filter and no way to change sort, because both are column-header actions. The same shared grid backs the owner collection view, the reader collection page, and the reader bundle page.

Resolved decision: on phones a "Filter & sort" button above the cards opens a bottom sheet containing a sort-by select, an ascending/descending toggle, and the same per-column filters the desktop headers offer (text starts-with input, enum multi-select). Changes apply live and the parent-owned ephemeral view state stays the single source of truth.

The sheet can reuse the grid's existing outputs without touching any parent. `sortRequested` already means "advance the sort for this column" (`toggleSort` flips the same column and starts ascending on a different column), so the sort-by select emits the chosen column id and the direction button emits the current sort column id.

## Module interface

No changes to `CollectionGridComponent`'s public inputs/outputs, parents, or `table-view.utils.ts`:

- Inputs stay: `columns`, `entries`, `viewState`, `interactive`, `emptyMessage`, `tableLabel`.
- Existing outputs stay: `sortRequested`, `textFilterChanged`, `enumFilterToggled`, `filterCleared`, `allFiltersCleared`.
- The grid already computes `effectiveSort`, `filterChips`, `filteredEmpty`, `textFilterValue`, `isEnumValueSelected`, and `sortDirection`; the sheet reuses them.

New private grid state and helpers:

```ts
protected readonly mobileSheetOpen = signal(false);
protected readonly filterableColumns = computed(() =>
    columns().filter((column) =>
        column.dataType === 'text'
        || (column.dataType === 'enum' && (column.enumValues?.length ?? 0) > 0),
    ),
);
protected readonly mobileToolbarLabel = computed(() => {
    const base = this.filterableColumns().length > 0 ? 'Filter & sort' : 'Sort';
    const active = this.filterChips().length;
    return active > 0 ? `${base} (${active})` : base;
});
```

Behavior contracts:

- The phone toolbar renders only when `!layout.isWide()` and `entries().length > 0`. Wide screens are unchanged.
- The toolbar button opens the sheet. Sheet content, in order:
  - Header with title `Filter & sort` and a close button.
  - **Sort** section when columns exist: a `Sort by` select listing every column in column order, bound to `effectiveSort()?.columnId`; changing it emits `sortRequested` for the chosen column when it differs from the resolved sort column. Beside/below it, a direction button showing `Ascending ↑` or `Descending ↓`; activating it emits `sortRequested` for the resolved sort column, which flips direction.
  - **Filters** section when `filterableColumns().length > 0`: for each filterable column in order, a text input for text columns (`type="search"`, bound to `textFilterValue`, emitting `textFilterChanged`) or a labelled checkbox group for enum columns (values in order, checked from `isEnumValueSelected`, emitting `enumFilterToggled`).
  - Footer: `Clear filters` when `filterChips().length > 0` (emits `allFiltersCleared`, keeps sort) and `Done` (closes the sheet).
- The sheet applies changes immediately; there is no draft state.
- Closing: Done, close button, backdrop click, Escape, `layout.isWide()` becoming true, `entries()` becoming empty, or component destruction. Escape/Done/backdrop return focus to the toolbar trigger; opening moves focus into the sheet (close button).
- Sheet markup classes are distinct from the wide-screen controls (`.mobile-filter-button`, `.mobile-sheet-backdrop`, `.mobile-sheet`, `.mobile-sort-select`, `.mobile-sort-direction`, `.mobile-text-filter-input`, `.mobile-enum-filter-option`), so existing wide/phone specs that query `.text-filter-input` or `.enum-filter-trigger` keep passing.

## Outcomes

| Situation | Result |
| --- | --- |
| Wide screen (≥720px) | No phone toolbar or sheet; table header sort/filter controls unchanged |
| Phone with entries | Toolbar above the cards labelled `Filter & sort` (or `Sort` when no column is filterable); `(n)` appended while n filters are active; chips row still shown above |
| Phone with no entries | Toolbar hidden; existing no-entries empty state shown |
| Tap the toolbar button | Bottom sheet opens with Sort by select, direction button, filter controls for each text/enum-with-values column, Clear filters when active, and Done |
| Choose another column in Sort by | Collection sorts by that column ascending; direction reads `Ascending ↑`; cards reorder; sheet remains open |
| Activate the direction button | Current sort column flips ascending ↔ descending; cards reorder; button text updates |
| Type in a text filter | Case-insensitive starts-with applies live to cards; chip appears; value stays in the sheet input |
| Toggle enum values | Multi-select filter applies live; unchecking the last value removes that filter; chip updates |
| Filters on two columns | Both apply with AND; each has a chip; `Clear filters` in the sheet clears all filters and keeps the current sort |
| Done / close / Escape / backdrop | Sheet closes; sort and filters remain; focus returns to the trigger |
| Resize to wide while open | Sheet closes; table shows the same view state |
| Leave collection, switch bundle tab, or reopen app | Existing ephemeral reset returns to default sort/filters; sheet closed |
| Reader collection or reader bundle on a phone | Same toolbar and sheet work with the reader's own ephemeral state; rows remain non-interactive |
| Collection filtered to zero matches | Filtered-empty message shown as today; toolbar, chips, and sheet remain available |

## Main path

```text
render grid on phone:
    showToolbar = !layout.isWide() && entries.length > 0
    if showToolbar:
        button labelled mobileToolbarLabel
    cards = visibleEntries (already sorted and filtered by parent viewState)

open sheet(trigger):
    remember trigger
    mobileSheetOpen = true
    move focus to sheet close button
    attach document Escape listener

sort by select change(columnId):
    if columnId != effectiveSort?.columnId:
        sortRequested.emit(columnId)        # parent toggleSort -> ascending on new column

direction button:
    if effectiveSort:
        sortRequested.emit(effectiveSort.columnId)   # parent toggleSort -> flips direction

text filter input(columnId, text):
    textFilterChanged.emit({ columnId, text })

enum checkbox(columnId, valueId):
    enumFilterToggled.emit({ columnId, valueId })

clear filters:
    allFiltersCleared.emit()                # sort preserved by parent clearAllFilters

close(restoreFocus):
    mobileSheetOpen = false
    detach listener
    if restoreFocus: trigger.focus()
    trigger = null

effect on [layout.isWide(), entries().length, mobileSheetOpen]:
    if mobileSheetOpen and (isWide or entries empty):
        close(false)
```

## Side-effect order and invariants

- The grid remains presentational: it owns only `mobileSheetOpen`, reads the controlled view state, and emits the existing outputs. No `LibraryService`, persistence, or `table-view.utils.ts` changes.
- `sortRequested` keeps its toggle contract; the sheet must never assume it sets a direction directly. Because the select only fires on a column change and the direction button always targets the resolved sort column, both work with `toggleSort` unchanged.
- The sheet is rendered only in the phone branch, so `layout.isWide()` flips, entries emptying, and destruction close it and reset local state; parents' ephemeral view state is untouched by closing the sheet.
- Live changes emit immediately; there is no apply step. Filter chips are the single visible summary of active filters; the button shows their count.
- Wide-screen markup, classes, and handlers are unchanged, so existing owner and reader specs stay green.
- Accessibility: the sheet is a labelled modal dialog, opens by moving focus inside, closes on Escape and backdrop, restores focus to the trigger, and all controls are native labelled inputs/buttons/checkboxes.
- `CollectionGridComponent` uses `.app-select` on the sort select if available (from Form and dropdown UX polish); if that ticket lands later, the native select still functions, so there is no blocking dependency.

## Internal seams

- `CollectionGridComponent` — new local signals/computeds (`mobileSheetOpen`, `filterableColumns`, `mobileToolbarLabel`), sheet open/close hooks with one document Escape listener, and outputs emitted to the parent unchanged.
- `collection-grid.html` — phone toolbar and bottom-sheet template in the `!layout.isWide()` branch; wide branch untouched.
- `collection-grid.css` — toolbar and bottom-sheet styling (fixed backdrop aligned to the bottom, full-width sheet with rounded top corners, internal scroll, safe-area bottom padding).
- Existing `table-view.utils.ts` transitions and parent handlers are consumed as-is.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Rendered owner `CollectionPageComponent` with phone layout | extend `src/app/components/collection-page/collection-page.spec.ts` | Phone toolbar appears with entries, hidden on wide and when empty; button label switches to `Sort` for a collection with no filterable columns and shows active filter count; opening the sheet renders sort select, direction, text/enum filters; sort select sorts cards ascending; direction flips to descending; text filter filters cards case-insensitively and shows a chip; enum checkboxes multi-select filter and show a chip; two filters combine with AND; Clear filters clears filters and keeps sort; Done, Escape, and backdrop close and restore focus; resizing wide closes the sheet and shows the same state in the table; existing wide-screen filter/sort and phone-card tests (no `.text-filter-input` on phone) stay green |
| Rendered reader `ReaderCollectionPageComponent` and `ReaderBundlePageComponent` | extend `src/app/components/reader-collection-page/reader-collection-page.spec.ts`, `src/app/components/reader-bundle-page/reader-bundle-page.spec.ts` | Phone toolbar and sheet apply the reader's own sort/filter to cards without making entries interactive; leaving/switching tabs resets state as today |
| Rendered owner bundle tab | extend `src/app/components/bundle-page/bundle-page.spec.ts` if needed | Phone toolbar follows the active tab's collection; switching tabs resets sort/filter and closes any open sheet |
| Browser check | local dev app at 384px | Sheet fits the phone viewport, scrolls internally, controls are tappable, cards update live behind it |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run`, `npm test` |

## Open decisions

None.
