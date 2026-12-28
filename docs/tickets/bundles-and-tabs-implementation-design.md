# Implementation Design: Bundles and tabs

Source ticket: [Bundles and tabs](./tickets.md#bundles-and-tabs)

## Context

The app currently has standalone collections (`Collection`, `Column`, `Entry`, cell values) stored through `SyncRepository` with outbox-first writes, and screens for home, collection view, row form, collection definition modal, sort/filter, and presets. `Collection` already carries `bundleId` and `bundlePosition`, and `SyncEntityType` already includes `'bundle'`, but there are no bundle entities, library methods, routes, or UI.

This ticket adds: bundle creation from the home screen, bundles listed alongside standalone collections on home with member counts, a bundle view with tab navigation whose active tab lives in the URL, redirecting bundled collections to their bundle route, and bundle settings for editing details, adding/removing members, and deleting a bundle while leaving its collections standalone.

Scope notes fixed by the ticket and spec:

- Bundle fields carry `visibility: 'private'` until the sharing ticket; there is no visibility editor here.
- A collection belongs to at most one bundle by construction (`bundleId` is a single field); deleting a collection removes its tab because tabs are derived from live collections.
- Removing a member requires no confirmation; bundle deletion does, stating that its collections stay as standalone collections.
- Sort/filter state is ephemeral and resets whenever the active collection changes, including switching bundle tabs.

## Module interface

### Domain model additions (`src/app/models/library.model.ts`)

```ts
export interface Bundle {
    id: string;
    name: string;
    description: string | null;
    visibility: CollectionVisibility; // always 'private' until the sharing ticket
    createdAt: string;
}

export interface BundleSummary { bundle: Bundle; memberCount: number; }
export interface BundleDetails { bundle: Bundle; collections: Collection[]; } // tab order

export type HomeItem =
    | { kind: 'collection'; collection: Collection }
    | { kind: 'bundle'; bundle: BundleSummary };

export interface CreateBundleInput { name: string; description?: string | null; }
export type CreateBundleResult =
    | { status: 'created'; bundle: Bundle }
    | { status: 'invalid-name' };

export interface UpdateBundleInput { name: string; description?: string | null; }
export type UpdateBundleResult =
    | { status: 'saved'; bundle: Bundle }
    | { status: 'invalid-name' }
    | { status: 'not-found' };

export type DeleteBundleResult = { status: 'deleted' } | { status: 'not-found' };

export type AddCollectionToBundleResult =
    | { status: 'added'; collection: Collection }
    | { status: 'bundle-not-found' }
    | { status: 'collection-not-found' }
    | { status: 'already-in-bundle' };

export type RemoveCollectionFromBundleResult =
    | { status: 'removed'; collection: Collection }
    | { status: 'bundle-not-found' }
    | { status: 'not-a-member' };
```

Extend collection creation:

```ts
export interface CreateCollectionInput {
    name: string;
    description?: string | null;
    preset?: PresetId;
    bundleId?: string | null; // when set, created as the bundle's last tab
}
export type CreateCollectionResult =
    | { status: 'created'; collection: Collection }
    | { status: 'invalid-name' }
    | { status: 'bundle-not-found' };
```

### Pure bundle module — new `src/app/utils/bundle.utils.ts`

```ts
export function compareBundleMembers(left: Collection, right: Collection): number;
// bundlePosition (null last), then createdAt asc, then id asc
export function orderBundleMembers(collections: Collection[]): Collection[];
export function nextBundlePosition(members: Collection[]): number;
// max finite bundlePosition + 1, or 1 when no member has a position
export function mergeHomeItems(collections: Collection[], bundles: BundleSummary[]): HomeItem[];
// createdAt desc, then id asc, then kind ('bundle' before 'collection')
export function memberCountLabel(count: number): string; // "1 collection", "2 collections"
```

`compareBundleMembers` treats a missing `bundlePosition` as last (both directions of the member list are fixed: addition order, oldest addition first). `mergeHomeItems` interleaves the two item kinds newest first by `createdAt` descending, tiebroken by `id` ascending, then kind.

### `LibraryService` additions (`src/app/services/library.service.ts`)

- `listBundles(): Promise<BundleSummary[]>` — live bundles for the active owner, newest first (`createdAt` desc, `id` asc), each with the count of live collections whose `bundleId` matches.
- `listStandaloneCollections(): Promise<Collection[]>` — live collections with `bundleId === null`, newest first (same ordering as `listCollections`).
- `getBundle(bundleId): Promise<BundleDetails | null>` — live bundle plus its live member collections ordered by `compareBundleMembers`; `null` when missing/deleted.
- `createBundle(input): Promise<CreateBundleResult>` — trimmed non-blank name, trimmed description or `null`; one `bundle` entity `{ name, description, visibility: 'private', createdAt }` with one create op.
- `updateBundle(bundleId, input): Promise<UpdateBundleResult>` — patches only changed `name`/`description`.
- `deleteBundle(bundleId): Promise<DeleteBundleResult>` — detaches member collections (patches `bundleId: null`, and `bundlePosition: null` when it was non-null) and deletes the bundle, all in one transaction; members stay live and standalone.
- `addCollectionToBundle(bundleId, collectionId): Promise<AddCollectionToBundleResult>` — requires a live bundle and live standalone collection (`bundleId === null`, else `already-in-bundle`); patches `bundleId` and `bundlePosition = nextBundlePosition(members)` in one transaction.
- `removeCollectionFromBundle(bundleId, collectionId): Promise<RemoveCollectionFromBundleResult>` — requires live bundle and membership (`collection.bundleId === bundleId`, else `not-a-member`); patches `bundleId: null` and `bundlePosition: null`.
- `createCollection(input)` — bundle name validation first; if `bundleId` is set, the bundle must be live (else `bundle-not-found`, nothing written); stores `bundleId` and `bundlePosition = nextBundlePosition(members)` directly in the collection create payload (same transaction as preset columns). Standalone behaviour unchanged.

`listCollections()` and `getCollection()` keep their current behaviour and shape.

### Routes (`src/app/app.routes.ts`)

```ts
{ path: '', component: HomePageComponent },
{ path: 'collections/:collectionId', component: CollectionPageComponent },
{ path: 'bundles/:bundleId/collections/:collectionId', component: BundlePageComponent },
{ path: 'bundles/:bundleId', pathMatch: 'full', component: BundlePageComponent },
{ path: '**', component: NotFoundPageComponent },
```

### Components

**`CreateBundleFormComponent`** (new, `components/create-bundle-form/`) — presentational dialog mirroring the create-collection dialog: **Name** (required, focused on open) and **Description** (optional), Cancel/Create, Escape cancels, blank name shows a quiet inline message and emits nothing. Outputs `submitted: { name: string; description: string | null }` and `cancelled`.

**`HomePageComponent`** changes — loads `listStandaloneCollections()` and `listBundles()` together and merges via `mergeHomeItems`. "Create new..." menu offers **Collection** and **Bundle**; the bundle choice opens `CreateBundleFormComponent`; on `created` navigate to `/bundles/:id`; storage failure keeps the form open with a quiet error. Bundle card (`.bundle-card` → `/bundles/:id`) shows name, optional description, and `.bundle-member-count` via `memberCountLabel`. Standalone collections keep the existing `.collection-card` markup. A bundled collection is not listed on home (it appears only as a tab inside its bundle). Empty state when there are no collections and no bundles mentions both choices.

**`CollectionViewComponent`** (new, `components/collection-view/`) — the existing collection content extracted from `CollectionPageComponent`: loading details/entries, `viewState` sort/filter, row form, definition modal, not-found fallback, error states.

- Inputs: `collectionId: string` (required), `showBackLink = true`.
- Outputs: `loaded: Collection`, `deleted: void`.
- Changing `collectionId` resets `viewState` to default, closes the row form and definition modal, and reloads with a generation guard — this is what resets sort/filter on tab switches.
- Definition modal `deleted` emits `deleted` instead of navigating itself.
- Template is today's `collection-page.html`, with `.back-link` rendered only when `showBackLink()`.

**`CollectionPageComponent`** (standalone host) — subscribes to the route `collectionId` and renders `<app-collection-view>`. On `loaded`: if `collection.bundleId` is set, read `getBundle(bundleId)`; when the bundle exists, hide the view and redirect with `replaceUrl: true` to the canonical tab route (`/bundles/:bundleId` when it is the first member, otherwise `/bundles/:bundleId/collections/:collectionId`). A collection whose `bundleId` names a missing bundle renders as a standalone collection instead of redirecting. On `deleted`: navigate `/`. Standalone collections otherwise behave exactly as before.

**`BundlePageComponent`** (new, `components/bundle-page/`) — renders not-found, error, or the bundle:

- Back link to `/`, bundle name and optional description, **Bundle settings** button.
- Tab strip `<nav class="bundle-tabs" aria-label="Bundle tabs">` with one link per member in `compareBundleMembers` order; label is the collection name; the active tab gets `.active` and `aria-current="page"`. Link target: first member → `/bundles/:bundleId` (short form), other members → `/bundles/:bundleId/collections/:tabId`.
- Active tab resolution on param change: short form → first member (or `null` for an empty bundle); long form with a member id → that member; long form with an unknown or non-member id → fall back to the first member (or `null`) and `router.navigate(['/bundles', bundleId], { replaceUrl: true })`.
- Content: when an active collection exists, `<app-collection-view [collectionId]="activeId" [showBackLink]="false" (deleted)="onCollectionDeleted()">`; otherwise a calm empty-bundle message ("This bundle has no collections yet. Open Bundle settings to add a collection.").
- `onCollectionDeleted()`: reload bundle details; move active to the first remaining member or `null`; when the current URL referenced a removed tab, replace it with the short form.
- `onSettingsChanged()`: reload bundle details; if the active tab was removed, relocate to the first remaining member or the empty state and replace the URL accordingly.
- `onBundleDeleted()`: close settings and navigate `/`.
- Settings modal rendered when open with `[bundle]` and `[members]` from loaded details.

**`BundleSettingsComponent`** (new, `components/bundle-settings/`) — modal dialog (`role="dialog"`, `aria-modal="true"`, title "Bundle settings"), injects `LibraryService` (same pattern as `CollectionDefinitionModalComponent`). Inputs `bundle: Bundle`, `members: Collection[]`; outputs `changed`, `deleted`, `closed`. Internal views `'main' | 'new-collection' | 'pick-collection'`:

- **Main:** Name/Description form + Save details (`updateBundle`, only changed fields); ordered member list with a Remove action per member (`removeCollectionFromBundle`); **Add collection** offering **New collection** and **Choose existing**; **Delete bundle** with inline confirmation text *"Delete this bundle? Its collections will stay as standalone collections."* / "Keep bundle" / "Delete bundle" (`deleteBundle` → emit `deleted`); quiet error line; busy guard.
- **New collection:** back arrow to main; renders `CreateCollectionFormComponent` embedded (no nested dialog/backdrop, no own Escape handling); submit calls `createCollection({ ...values, bundleId: bundle.id })`; `created` → return to main and emit `changed`; other statuses/rejection → quiet error.
- **Pick collection:** back arrow; loads `listStandaloneCollections()`; quiet "No standalone collections to add." when empty; otherwise a list with an Add action per collection calling `addCollectionToBundle`; `added` → return to main and emit `changed`; `collection-not-found`/`already-in-bundle` → quiet error and reload the list.
- Remove member: on `removed` emit `changed` (list and tab strip update from refreshed inputs).
- Escape order: busy → ignore; open delete confirmation → dismiss it; sub-view → main; main → emit `closed`.

**`CreateCollectionFormComponent`** — add `embedded = input(false)`; when true, render the form without the `.modal-backdrop` wrapper/dialog semantics and ignore the document Escape listener; the home presentation stays unchanged.

## Outcomes

| Situation | Result |
| --- | --- |
| `createBundle` valid name/description | `created`; one `bundle` entity `{ name, description, visibility: 'private', createdAt }` + one create op in one transaction |
| `createBundle` blank/whitespace name | `invalid-name`; nothing written |
| `createBundle` blank description | `description` stored `null` |
| `updateBundle` changed name/description | `saved`; only changed fields patched in one transaction |
| `updateBundle` nothing changed | `saved`; no writes |
| `updateBundle` blank name / missing bundle | `invalid-name` / `not-found`; nothing written |
| `deleteBundle` with members | `deleted`; each member patched `bundleId: null` (+ `bundlePosition: null` if set) and the bundle deleted in one transaction; members remain live and standalone |
| `deleteBundle` with unsubmitted bundle create op | bundle and its create op removed; members still detached; `deleted` |
| `deleteBundle` missing/deleted bundle | `not-found`; nothing written |
| `getBundle` live bundle | bundle + members ordered by `bundlePosition` (null last), `createdAt`, `id` |
| `getBundle` missing/deleted bundle | `null` |
| `listBundles` | live bundles for the active owner newest first with accurate live member counts; deleted/other-owner records excluded |
| `listStandaloneCollections` | live collections with `bundleId === null`, newest first |
| `createCollection` with live `bundleId` | `created`; collection (with `bundleId`, `bundlePosition` = last) + preset columns + create ops in one transaction |
| `createCollection` with missing/deleted `bundleId` | `bundle-not-found`; nothing written |
| `createCollection` without `bundleId` | unchanged standalone behaviour |
| `addCollectionToBundle` with standalone collection | `added`; `bundleId` and next `bundlePosition` patched in one transaction |
| `addCollectionToBundle` for a collection already in any bundle | `already-in-bundle`; nothing written |
| `addCollectionToBundle` missing bundle/collection | `bundle-not-found` / `collection-not-found`; nothing written |
| `removeCollectionFromBundle` for a member | `removed`; `bundleId: null`, `bundlePosition: null` patched; collection standalone again |
| `removeCollectionFromBundle` non-member/missing collection or missing bundle | `not-a-member` / `bundle-not-found`; nothing written |
| Deleting a member collection | tab disappears (`getBundle`/`listBundles` counts update); the bundle stays |
| Home → Create new... | Menu offers Collection and Bundle |
| Home → Bundle → valid name | `createBundle` called; navigates to `/bundles/:id` |
| Home → Bundle → blank name | Inline quiet message; nothing written |
| Home → Bundle → storage failure | Form stays open with quiet error; URL unchanged |
| Home list | Standalone collections and bundles interleaved newest first; bundle card shows member count ("1 collection", "2 collections") and optional description; bundle links to `/bundles/:id`; bundled collections are not listed |
| Home with no collections and no bundles | Empty state explaining Create new... offers a collection or a bundle |
| Bundle open (`/bundles/:bundleId`) | Bundle name/description, tab strip in addition order; first tab active and marked `aria-current="page"` |
| Bundle open long form with valid member | That member is active and its collection view renders; reload keeps the tab |
| Bundle open with unknown/non-member tab id | Falls back to the first tab (or empty message when no members); URL replaced with `/bundles/:bundleId` |
| Tab strip click | URL updates (short form for first tab, long form otherwise); that collection loads; sort/filter reset to default |
| Opening `/collections/:id` for a bundled collection | Redirects (`replaceUrl`) to the bundle route with that tab active (short form when it is the first tab); tabs visible; no untabbed collection flash |
| Opening `/collections/:id` for a standalone collection | Existing collection view behaviour unchanged |
| Opening `/collections/:id` whose bundle is missing | Renders as a standalone collection (no redirect) |
| Missing/unknown bundle id | Not-found page |
| Bundle with no member collections | Empty bundle message; no tabs; settings can add collections |
| Bundle settings → Save details | Name/description updated; header/tabs refresh via `changed`; blank name inline message |
| Bundle settings → Remove member | Member becomes standalone; removed from settings list and tab strip; if it was active, first remaining tab (or empty) becomes active and the URL updates |
| Bundle settings → Add collection → New collection | Embedded create form (name, description, Start from); valid submit creates the collection in the bundle (membership in the same transaction); appears last in member list/tabs |
| Bundle settings → Add collection → Choose existing | Lists standalone collections only; picking one adds it last in tab order and refreshes members/tabs |
| Choose existing with no standalone collections | Quiet "No standalone collections to add." message |
| Bundle settings → Delete bundle | Confirmation states collections stay standalone; confirm deletes the bundle, navigates home; member collections remain as standalone collections |
| Bundle settings → Cancel/Escape/Close | Nothing written; Escape unwinds confirmation → sub-view → close |
| Storage rejects in settings | Quiet error; modal stays open; no partial membership changes |

## Main path

```text
createBundle(input):
    owner = activeOwnerId(); name = trim(input.name)
    if name is empty: return invalid-name
    description = trim(input.description) or null
    now = ISO timestamp; bundleId = new UUID
    repository.create(owner, [ bundle { name, description, visibility: 'private', createdAt: now } ])
    return created { bundle }

createCollection(input) with bundleId:
    owner = activeOwnerId(); name = trim(input.name)
    if name is empty: return invalid-name
    if input.bundleId is set:
        bundle = repository.getLive(owner, 'bundle', bundleId)
        if bundle is null: return bundle-not-found
        members = live collections of owner where bundleId == input.bundleId
        membership = { bundleId: input.bundleId, bundlePosition: nextBundlePosition(members) }
    else: membership = { bundleId: null, bundlePosition: null }
    collection fields = { name, description, visibility: 'private', ...membership, createdAt }
    creates = [ collection, ...preset columns at positions 1..n ]
    repository.create(owner, creates)                   # one transaction
    return created { collection }

addCollectionToBundle(bundleId, collectionId):
    if getLive(owner, 'bundle', bundleId) is null: return bundle-not-found
    collection = getLive(owner, 'collection', collectionId)
    if collection is null: return collection-not-found
    if collection.fields.bundleId != null: return already-in-bundle
    members = live collections where bundleId == bundleId
    position = nextBundlePosition(members)
    repository.apply(owner, { patches: [
        { collection, collectionId, field: 'bundleId', value: bundleId },
        { collection, collectionId, field: 'bundlePosition', value: position }
    ]})
    return added { collection: updated }

removeCollectionFromBundle(bundleId, collectionId):
    if getLive(owner, 'bundle', bundleId) is null: return bundle-not-found
    collection = getLive(owner, 'collection', collectionId)
    if collection is null or collection.fields.bundleId != bundleId: return not-a-member
    patches = [ { collection, collectionId, field: 'bundleId', value: null } ]
    if collection.fields.bundlePosition != null:
        patches += { collection, collectionId, field: 'bundlePosition', value: null }
    repository.apply(owner, { patches })
    return removed { collection: updated }

deleteBundle(bundleId):
    if getLive(owner, 'bundle', bundleId) is null: return not-found
    members = live collections where bundleId == bundleId
    patches = for each member: bundleId -> null, and bundlePosition -> null when set
    repository.apply(owner, { patches, deletes: [ { bundle, bundleId } ] })  # one transaction
    return deleted

bundle page resolve:
    (bundle, members) = library.getBundle(route.bundleId)
    if bundle is null: render not-found; stop
    requested = route.collectionId                    # null on short form /bundles/:bundleId
    if requested is not null and members contains requested:
        active = requested
    else:
        active = members[0] ?? null
        if requested is not null:
            navigate /bundles/:bundleId (replaceUrl)  # unknown tab falls back to first

collection page open(collectionId):
    view loads collection; emits loaded(collection)
    if collection.bundleId is not null:
        bundle = library.getBundle(collection.bundleId)
        if bundle is not null:
            hide view
            target = collection is bundle.collections[0]
                ? /bundles/<bundleId>
                : /bundles/<bundleId>/collections/<collectionId>
            navigate(target, replaceUrl)

bundle settings add new collection:
    createCollection({ name, description, preset, bundleId: bundle.id })
    created -> emit changed; return to settings main list
```

## Side-effect order and invariants

- All validation runs before storage: blank bundle name, missing bundle, non-standalone collection, non-member removal. Refused calls write neither entities nor outbox operations.
- Every bundle write goes through one `SyncRepository.create` or `apply` transaction: `createBundle` (bundle + create op); `createCollection` with `bundleId` (membership is part of the collection's create payload alongside its columns); `addCollectionToBundle`/`removeCollectionFromBundle` (membership patches); `updateBundle` (changed fields only); `deleteBundle` (member detach patches and the bundle delete together, so a failure cannot leave members pointing at a deleted bundle or a live bundle without its members detached).
- `bundleId` is a single field on `collection`, so "a collection belongs to at most one bundle" holds by construction; `addCollectionToBundle` additionally rejects any non-null `bundleId`.
- Tab order is derived, never separately stored: members are sorted by `bundlePosition` (null last), `createdAt`, `id`. `bundlePosition` is assigned as `nextBundlePosition(members)` at add/create time; removal does not renumber, and duplicate positions stay deterministic and stable.
- Deleting a bundle never deletes its collections: member collections are patched to standalone in the same transaction as the bundle delete. If a member collection's own create op is still unsubmitted, the local create payload may still name the removed bundle; the sync protocol's create reference check (later ticket) drops a reference to a missing/deleted bundle, and the local patch keeps the collection standalone.
- Deleting a collection is unchanged (`deleteCollection` tombstones the collection and its children); the tab disappears because tabs are derived from live collections with that `bundleId`.
- Tab/sort/filter state is ephemeral: changing the active collection resets `CollectionViewComponent`'s `viewState` to default and closes any open row form or definition modal. No view state is persisted.
- Unknown tab ids are normalized with `replaceUrl` so the address always matches the visible tab; unknown bundle ids render the shared not-found page.
- The redirect away from `/collections/:collectionId` uses `replaceUrl` and hides the collection content before navigation so a bundled collection is never shown without its tabs.
- Home and bundle screens re-read local data after returning/navigating; there is no shared in-memory cache.

## Internal seams

- **`bundle.utils.ts`** — pure ordering, next position, home merge, and member-count label rules.
- **`LibraryService`** — bundle CRUD, membership add/remove, standalone listing, and bundling on `createCollection`; owns validation and single-transaction writes.
- **`CollectionViewComponent`** — collection content and its ephemeral view-state lifecycle keyed on its `collectionId` input; hosts (standalone page, bundle page) own routing and chrome.
- **`CollectionPageComponent`** — thin standalone route host: route param → `CollectionViewComponent`, bundled-collection redirect, delete → home.
- **`BundlePageComponent`** — tab resolution/fallback, URL canonicalization, active-tab relocation after settings changes or member deletion, settings orchestration.
- **`BundleSettingsComponent`** — settings dialog with internal sub-views, owns its `LibraryService` calls, busy/error state, and delete confirmation (same pattern as `CollectionDefinitionModalComponent`).
- **`CreateBundleFormComponent`** and **`CreateCollectionFormComponent.embedded`** — presentational create forms.
- `SyncRepository` needs no changes (bundle entities and collection patches/deletes already fit its API).

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Pure `bundle.utils` | new `src/app/utils/bundle.utils.spec.ts` | member order by position/createdAt/id; null positions last; duplicate positions deterministic; `nextBundlePosition` empty/positioned/null; `mergeHomeItems` newest first across kinds with id tiebreak; `memberCountLabel` 0/1/2 |
| `LibraryService` (real repository + `fake-indexeddb` + fake timers) | extend `src/app/services/library.service.spec.ts` | `createBundle` valid/blank/blank-description + outbox create op; `updateBundle` changed/unchanged/invalid/not-found; `deleteBundle` detaches members + deletes bundle in one transaction (unsubmitted and acknowledged bundle), not-found; `getBundle` order + null; `listBundles` newest first + member counts + exclusions; `listStandaloneCollections` excludes bundled; `createCollection` with `bundleId` assigns membership/position in one transaction and `bundle-not-found` writes nothing; `addCollectionToBundle` success, `already-in-bundle`, missing bundle/collection; `removeCollectionFromBundle` success, `not-a-member`, missing bundle; deleting a member collection removes it from `getBundle` |
| `HomePageComponent` rendered | extend `src/app/components/home-page/home-page.spec.ts` | Create new... offers Collection and Bundle; bundle form requires name with optional description; blank name quiet message; created bundle navigates to `/bundles/:id`; storage failure stays on form; home lists standalone collections and bundles newest first with member count; bundle card links to bundle route; descriptions omitted when null; empty state with no collections/bundles; existing collection create tests updated for `listStandaloneCollections`/`listBundles` mocks |
| `BundlePageComponent` rendered (real router harness, fake `LibraryService`/`LayoutService`) | new `src/app/components/bundle-page/bundle-page.spec.ts` | bundle name/description; tabs in addition order; short form activates first tab; long form activates requested tab and reload keeps it; tab links use short form for first tab and long form for others; clicking a tab updates URL and renders its collection; switching tabs resets sort/filter (apply a filter on one tab, switch, return, assert default); unknown tab falls back to first and URL becomes `/bundles/:bundleId`; unknown bundle shows not-found; empty bundle shows message; Bundle settings opens; `changed` reloads tabs; removing the active member relocates active/URL; deleting a member collection removes its tab; deleting bundle navigates home |
| `CollectionPageComponent` rendered | extend `src/app/components/collection-page/collection-page.spec.ts` | opening a bundled collection redirects (`replaceUrl`) to the canonical bundle route with the tab active (first tab → short form, other tab → long form) and shows tabs; standalone collection still renders as before; collection deleted from definition modal still navigates home; existing view tests stay green through the extracted `CollectionViewComponent` |
| `BundleSettingsComponent` rendered | new `src/app/components/bundle-settings/bundle-settings.spec.ts` | prefilled name/description + members; save details calls `updateBundle` and emits `changed`; blank name inline; remove member calls `removeCollectionFromBundle` and emits `changed`; Add collection → New collection opens the embedded form and submits `createCollection` with `bundleId` (and preset), emits `changed`; Add collection → Choose existing lists standalone collections, empty message, picking calls `addCollectionToBundle` and emits `changed`; delete bundle confirmation text says collections stay standalone; keep cancels; confirm calls `deleteBundle` and emits `deleted`; Escape unwinds confirmation → sub-view → close; storage rejection shows quiet error |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run`, `npm test` (includes build-config verification) |

## Resolved decisions

Confirmed 2026-12-28:

1. **Home lists only standalone collections and bundles.** A collection that belongs to a bundle appears only as a tab inside its bundle, so nothing is listed twice; home loads `listStandaloneCollections()` and `listBundles()`.
2. **Bundled-collection redirect uses the canonical tab URL.** Opening `/collections/:collectionId` for a bundled collection redirects (`replaceUrl`) to `/bundles/:bundleId` when it is the first tab and `/bundles/:bundleId/collections/:collectionId` otherwise, reading the bundle once during the redirect and hiding the untabbed content so tabs are visible immediately.

`CONTEXT.md` already defines **Bundle** as intended; no glossary change is needed.

No blocking decision remains.
