# Implementation Design: Start from presets: Vinyls

Source ticket: [Start from presets: Vinyls](./tickets.md#start-from-presets-vinyls)

## Context

Collection creation currently hardcodes a single `Name` text column inside `LibraryService.createCollection`, and `CreateCollectionFormComponent` only collects `name` and `description`. This ticket introduces a fixed, client-side **preset** definition (Empty, Vinyls) that only pre-fills starter columns, adds a "Start from" select to the create-collection form, and makes a pure preset module the single owner of starter columns so `createCollection` creates 1..n columns in one transaction. Nothing about a created preset column is special afterwards: they are ordinary `column` entities handled by the existing edit, reorder, delete, enum, and row-form paths.

## Module interface

### Pure preset module (`src/app/utils/presets.utils.ts`, new)

```ts
export type PresetId = 'empty' | 'vinyls';

export interface PresetColumn {
    label: string;
    dataType: ColumnCreateDataType;
    enumValues: ColumnEnumValue[] | null;   // non-null only for enum columns
}

export interface CollectionPreset {
    id: PresetId;
    label: string;                          // option text: 'Empty', 'Vinyls'
    columns: PresetColumn[];                // array order = position 1..n
}

export const COLLECTION_PRESETS: readonly CollectionPreset[];  // [Empty, Vinyls]
export const DEFAULT_PRESET_ID: PresetId;                      // 'empty'
export function getCollectionPreset(presetId: PresetId | undefined | string): CollectionPreset;
// undefined or an unrecognized runtime value resolves to Empty
```

Preset contents:

- **Empty** — `Name` (text).
- **Vinyls** — `Name` (text), `Artist` (text), `Condition` (enum), `Year` (number), `Notes` (text). Condition's `enumValues` are `M, NM, VG+, VG, G+, G, F, P` in that order, with fixed non-blank, unique ids (e.g. `vinyls-condition-m`, `vinyls-condition-nm`, `vinyls-condition-vg-plus`, …, `vinyls-condition-p`).

Non-enum preset columns carry `enumValues: null`.

### Domain input (`src/app/models/library.model.ts`)

```ts
export interface CreateCollectionInput {
    name: string;
    description?: string | null;
    preset?: PresetId;     // omitted → Empty preset
}
```

`CreateCollectionResult` is unchanged (`created | invalid-name`).

### `LibraryService.createCollection(input)`

- Same validation as today: trimmed non-blank name (`invalid-name` otherwise), trimmed description or `null`.
- Resolves the preset with `getCollectionPreset(input.preset)`; builds one `column` entity per preset column with a fresh `crypto.randomUUID()` id, `position = index + 1`, the shared `createdAt`, and `enumValues` copied from the preset (`null` for non-enum).
- Writes the collection plus all columns with `repository.create(...)` in one transaction.

### `CreateCollectionFormComponent`

- New signal `preset = signal<PresetId>(DEFAULT_PRESET_ID)`.
- Renders `<label for="create-collection-preset">Start from</label>` and `<select id="create-collection-preset">` with one option per `COLLECTION_PRESETS` entry (`value = id`, text `label`), Empty selected by default.
- `CreateCollectionValues` becomes `{ name: string; description: string | null; preset: PresetId }`; emitted on valid submit. `HomePageComponent` passes the values straight to `library.createCollection` (unchanged passthrough).

## Outcomes

| Situation | Result |
| --- | --- |
| Create form opens | "Start from" select shows Empty (selected) and Vinyls; Name, Description, Cancel, Create unchanged |
| Submit with Empty selected | `createCollection({ name, description, preset: 'empty' })`; `created`; collection + 1 `Name` text column (position 1, `enumValues: null`) + 2 create outbox ops in one transaction; navigates to collection view |
| Submit with Vinyls selected | `createCollection({ …, preset: 'vinyls' })`; `created`; collection + 5 columns at positions 1–5: Name/text, Artist/text, Condition/enum, Year/number, Notes/text; Condition `enumValues` labels `M, NM, VG+, VG, G+, G, F, P` in order with fixed unique ids; 6 create outbox ops in one transaction; navigates to collection view |
| `createCollection` called without `preset` | Empty preset behaviour (existing callers/tests unchanged) |
| Unrecognized preset value at runtime | Resolves to Empty preset; no new result status |
| Blank name (any preset) | `invalid-name` / quiet inline message; no collection, no columns, no outbox ops written |
| Storage failure mid-transaction | Promise rejects; neither collection nor any column/outbox op persists |
| Vinyls collection opened | Table/cards show the 5 columns; default sort is Name ascending; row form renders Condition as an enum select with blank choice + M…P |
| Preset columns edited afterwards | Ordinary columns: rename, reorder (positions 1..n), enum value rename/reorder/delete, and delete column all behave exactly as for manually added columns; last-column guard still applies |
| Vinyls collection sync payload | Every created column is a `column` create op with the same fields shape as `createColumn` produces; no preset marker is stored anywhere |

## Main path

```text
create-collection form:
    select change -> preset = selected value (default 'empty')
    submit -> validate non-blank name (quiet inline message, stop)
           -> emit { name, description, preset }

home page createCollection(values):
    result = library.createCollection(values)
    invalid-name -> quiet inline message on form; stop
    created      -> close form; navigate /collections/<id>

library.createCollection(input):
    ownerId = activeOwnerId()
    name = trim(input.name); if empty -> invalid-name
    description = trim(input.description) or null
    preset = getCollectionPreset(input.preset)          # pure, defaults to Empty
    createdAt = now; collectionId = UUID
    entities = [ collection entity { name, description, visibility: 'private',
                                      bundleId: null, bundlePosition: null, createdAt } ]
    for i, def in preset.columns with i starting at 1:
        entities += column entity {
            id: UUID, fields: { collectionId, label: def.label, dataType: def.dataType,
                                position: i, enumValues: def.enumValues ? copy(def.enumValues) : null,
                                createdAt }
        }
    repository.create(ownerId, entities)                # one transaction: entities + create ops
    return created { collection }
```

## Side-effect order and invariants

- Name validation and preset resolution are pure and run before any storage access; a refused call touches neither `entities` nor `outbox`.
- Collection, all preset columns, and one `create` outbox operation per entity commit in exactly one `SyncRepository.create` transaction; failure aborts everything. Outbox ops remain `submitted: false` as before.
- Each column gets a fresh UUID; all columns share the collection's `createdAt`; positions are 1..n in preset order, so existing column ordering (`position`, then `createdAt`, then `id`) is deterministic.
- Stored `enumValues` are copies of the preset arrays; entity records never alias the preset constant. Preset enum value ids are fixed but scoped to their column, so two Vinyls collections reusing the same ids in their own Condition columns cannot reference each other's values.
- No preset id or marker is written on the collection or its columns: the result is indistinguishable from manually created columns, so rename, reorder, delete, definition-modal, row-form, sort, and filter code paths stay untouched.
- `Empty` preserves today's exact stored fields, so existing `createCollection` behaviour and tests keep passing.

## Internal seams

- **`presets.utils.ts`** — pure preset catalogue and resolution helper; the single place starter columns and enum value ids are defined (including the Empty `Name` column `LibraryService` used to hardcode).
- **`LibraryService.createCollection`** — preset resolution, column entity construction (UUIDs, positions, copies), single-transaction write.
- **`CreateCollectionFormComponent`** — "Start from" select driven by `COLLECTION_PRESETS`, preset signal, emits `preset` with the other values.
- **`HomePageComponent`** — unchanged passthrough; only types compile against the widened input.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `presets.utils` (pure) | `presets.utils.spec.ts` (new) | Empty has the single `Name` text column with `enumValues: null`; Vinyls has the five columns with labels, types, and order; Condition enum values are `M, NM, VG+, VG, G+, G, F, P` in order with non-blank unique ids; every preset column has a non-blank label; `DEFAULT_PRESET_ID` is `'empty'`; `getCollectionPreset(undefined)` and an unrecognized id resolve to Empty; preset labels are `Empty` and `Vinyls` |
| `LibraryService` (real repository + `fake-indexeddb` + fake timers) | `library.service.spec.ts` (extend) | `preset: 'vinyls'` writes collection + 5 columns with expected fields/positions/enumValues and 6 create outbox ops in one transaction; explicit `preset: 'empty'` matches existing behaviour; omitted preset defaults to Empty; blank name with Vinyls writes nothing; after Vinyls creation, existing `updateColumn` (rename), `reorderColumn`, and `deleteColumn` work on preset columns |
| `HomePageComponent` rendered (existing create-form seam) | `home-page.spec.ts` (extend) | Create form shows the "Start from" select with Empty selected by default and Vinyls as the other option; submitting with Vinyls calls `createCollection` with `preset: 'vinyls'`; submitting with the default calls it with `preset: 'empty'`; existing create tests updated for the `preset` field |
| Project checks | `npm run typecheck`, `npx vitest run`, `npm test` | suite plus build-config verification pass |

## Resolved decisions

Confirmed 2026-12-28:

1. **Fixed preset enum value ids** (e.g. `vinyls-condition-m` … `vinyls-condition-p`, column-scoped) rather than generating fresh UUIDs at creation time — keeps the preset a pure constant and makes specs deterministic, safe because enum ids are scoped to their column.
2. **Unknown runtime preset falls back to Empty** rather than adding an `invalid-preset` result status — the select only offers the fixed options and TypeScript constrains callers.
3. **Empty preset owns the `Name` column** inside `presets.utils.ts`, removing the hardcoded column from `LibraryService.createCollection`.

`CONTEXT.md` already defines **Preset** as intended; no glossary change is needed.

No blocking decision remains.
