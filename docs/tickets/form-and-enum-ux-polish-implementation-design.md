# Implementation Design: Form and enum UX polish

Source ticket: [Form and enum UX polish](./tickets.md#form-and-enum-ux-polish)

## Context

Four small form issues from the [usability feedback](../features/feedback.md) share no persistence or sync changes; they are presentation and focus behavior:

- [row-form.ts](../../ClientApp/src/app/components/row-form/row-form.ts) (`RowFormComponent.ngAfterViewInit`) focuses the first `[data-row-form-input]` for both create and edit, so opening an entry to change a later column requires dismissing focus and the phone keyboard first.
- [column-form.ts](../../ClientApp/src/app/components/column-form/column-form.ts) (`ColumnFormComponent.ngAfterViewInit`) focuses the label input for both add and edit of a column for the same reason.
- The enum data type is shown to users as `Enum` through `COLUMN_CREATE_TYPES` and `columnTypeLabels` in [column-editing.utils.ts](../../ClientApp/src/app/utils/column-editing.utils.ts).
- Editing an enum column on a narrow phone (~360–384px) breaks the definition modal width: `.definition-dialog` is a flex child with automatic minimum width, and each enum value row packs the order pill, a text input, and three action buttons into one non-wrapping flex row. Their min-content width exceeds the usable dialog width, so the dialog overflows or the label input collapses to a few characters.

The dropdown restyle from the same feedback item (custom chevron, content-sized selects) is **dropped for now** and is not part of this ticket; selects stay as they are.

Resolved decisions: auto-focus applies only on create ("Add entry", "Add column") and never on edit; the user-facing enum label is `Allowed values`, with `Choices` as the fallback if the longer label visibly squeezes the column list at 360px in the browser check; the mobile modal gets a contained responsive layout with enum actions under the input.

No domain meaning changes: the internal `enum` type, ids, sync payloads, and sort/filter rules are untouched.

## Module interface

No new services or models.

**Focus contract**

- `RowFormComponent` focuses the first field only when `mode() === 'create'`. In edit mode it leaves focus where the user tapped.
- `ColumnFormComponent` focuses `#column-form-label` only when `column() === null` (Add column). In edit mode it leaves focus where the user tapped.
- Validation that focuses the label on a blank submit stays as it is.

**Type label contract**

- `COLUMN_CREATE_TYPES` keeps the order and data types `text`, `number`, `decimal`, `enum`, `date`, `bool`; the `enum` option label becomes `Allowed values`.
- `columnTypeLabels.enum` becomes `Allowed values`. This flows through `columnTypeLabel` to the column list badge, the read-only type display in Edit column, and any other type label.

**Responsive layout contract**

- `.definition-dialog` gets `min-width: 0; max-width: 100%`, and the wrappers around the values editor (`.column-form`, `.column-form-body`, `.values-editor`, `.value-list`, `.value-row`, `.value-row-main`) get `min-width: 0` so no min-content width can push the dialog past the viewport.
- At `@media (max-width: 719px)` (the complement of `LayoutService`'s wide query) the definition modal uses tighter padding and `.value-row-main` places the order pill and label input on the first row and the up/down/delete actions full-width beneath them.
- Wide-screen layout is unchanged.

## Outcomes

| Situation | Result |
| --- | --- |
| Open Add entry | First input is focused, as today |
| Open Edit entry | No input receives focus; the user can tap any column directly; no keyboard pops on phones |
| Add column | Label input is focused, as today |
| Edit column | Label input is not focused; existing label is visible and tappable |
| Submit a blank label | Inline message and focus moves to the label input, as today |
| Add/Edit column type display | Shows `Allowed values` instead of `Enum`; type order and stored value unchanged |
| Definition column list with an enum column | Column list badge and read-only Edit column type both read `Allowed values` |
| Edit enum column on a 360–384px phone | Dialog stays within the viewport with no horizontal overflow; label inputs have usable width; per-value up/down/delete actions sit beneath each input; Add value and Save remain reachable |
| Resize between wide and phone | The CSS media query adapts the enum rows without JavaScript state |
| Wide screen | Dialog and enum editor look as they do today |
| `Allowed values` squeezes the column list at 360px in the browser check | Swap the label to `Choices` in `COLUMN_CREATE_TYPES` and `columnTypeLabels` only; nothing else changes |

## Main path

```text
RowFormComponent.ngAfterViewInit:
    if mode == 'create':
        focus first [data-row-form-input]

ColumnFormComponent.ngAfterViewInit:
    if column == null:
        focus #column-form-label

type labels:
    COLUMN_CREATE_TYPES = [Text, Number, Decimal, Allowed values (enum), Date, Yes/No]
    columnTypeLabels.enum = 'Allowed values'

edit enum column modal (phone):
    dialog min-width:0, max-width:100%
    wrappers min-width:0
    @media (max-width: 719px):
        dialog padding tightens
        value row main becomes a 2-column grid:
            row 1: order pill | label input
            row 2: actions spanning both columns, aligned right
```

## Side-effect order and invariants

- No writes, outbox operations, sync payloads, or stored data change. The enum data type value remains `enum`; only display labels change.
- Focus is removed only for edit flows; create flows and blank-label validation keep focusing the relevant field.
- Selects are untouched: same elements, bindings, handlers, and styling.
- The definition dialog and enum rows must not widen the modal: `min-width: 0` on the flex/grid chain and the mobile row layout are the invariants; no horizontal scrolling at 360px.
- Wide-screen appearance and the existing column form/definition modal behavior stay unchanged.

## Internal seams

- `RowFormComponent.ngAfterViewInit` and `ColumnFormComponent.ngAfterViewInit` — the two focus decisions.
- `column-editing.utils.ts` — the single source of user-facing type labels (`COLUMN_CREATE_TYPES`, `columnTypeLabels`).
- `collection-definition-modal.css` and `column-form.css` — the dialog min-width chain and the phone enum-value row layout.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Rendered `RowFormComponent` | extend `src/app/components/row-form/row-form.spec.ts` | Create still focuses the first field; edit form renders prefilled fields with no field focused |
| Rendered `ColumnFormComponent` | extend `src/app/components/column-form/column-form.spec.ts` | Add form still focuses the label; edit form does not focus any input; type option labels are `Text`, `Number`, `Decimal`, `Allowed values`, `Date`, `Yes/No` with the same data types and order |
| Rendered `CollectionDefinitionModalComponent` | extend `src/app/components/collection-definition-modal/collection-definition-modal.spec.ts` | Column list badge for an enum column reads `Allowed values`; read-only Edit column type reads `Allowed values`; existing enum editor tests stay green |
| Pure labels | extend `src/app/utils/column-editing.utils.spec.ts` | `columnTypeLabel('enum')` is `Allowed values`; create type list keeps six entries in order with the enum label changed |
| Browser layout check (jsdom has no layout) | local dev app at 360–384px and 1280px | Edit enum column fits the phone viewport without horizontal scroll, inputs usable, actions below input; the `Allowed values` badge does not squeeze or truncate the column name (fallback `Choices` if it does); wide modal unchanged |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run`, `npm test` |

## Open decisions

None.
