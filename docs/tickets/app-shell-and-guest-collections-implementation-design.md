# Implementation Design: App shell and guest collections

Source ticket: [App shell and guest collections](./tickets.md#app-shell-and-guest-collections)

## Context

MyCollections currently has only docs; `ClientApp/` does not exist yet. This ticket creates the installable Angular 21 PWA shell (reused from OurLife), the guest-scope IndexedDB store with outbox-first writes, the home screen ("My collections"), collection creation (name + optional description + an initial `Name` text column), the collection view's empty table/cards layouts, and the not-found page. No auth, sync, entries, or editing exist yet.

Two design problems carry the ticket:

1. **Outbox-first guest persistence.** Every write must create its local entity change and its outbox operation(s) in *one* IndexedDB transaction, before any read. Creating a collection writes two entities (collection + initial column), so the write seam must accept a batch atomically.
2. **Reusable shell seams.** The shell must reuse OurLife's auto-update behaviour, reload token, menu conventions, and build-config verification, while leaving room for account scope, sync, and responsive row forms without rework.

## Module interface

### `OwnerScopeService` (`src/app/services/owner-scope.service.ts`)

Owns the active owner scope. For this ticket it exposes only the guest owner id:

- `readonly activeOwnerId: Signal<string>` — initially the constant `GUEST_OWNER_ID = 'guest'`.

Every library read/write resolves `activeOwnerId()` at call time. The sign-in ticket replaces the source with the signed-in account id; no caller changes.

### `SyncRepository` (`src/app/services/sync-repository.ts`)

The single owner of the IndexedDB sync database (`mycollections-sync-db`, injectable `SYNC_DATABASE_NAME` token for tests) with stores `entities`, `outbox`, and `cursors` created at schema version 1.

Records (mirroring the spec data model and OurLife's outbox shape, simplified because entity ids are client-generated):

```ts
type SyncEntityType = 'bundle' | 'collection' | 'column' | 'entry' | 'entry_value' | 'profile';

interface EntityRecord {
  key: string;            // [ownerId, entityType, id]
  ownerId: string;
  entityType: SyncEntityType;
  id: string;             // client-generated UUID, canonical id
  serverRevision: number | null;
  deletedLocally: boolean;
  fields: Record<string, unknown>;
}

interface OutboxOperation {
  key: string;            // [ownerId, entityType, entityId, kind, field ?? null]
  ownerId: string;
  entityType: SyncEntityType;
  entityId: string;
  kind: 'create' | 'patch' | 'delete';
  field: string | null;
  value: unknown;
  version: number;
  operationId: string | null;   // generated once per create
  submitted: boolean;
  createFields: Record<string, unknown> | null; // payload snapshot for retries/claim
  failed: boolean;
  createdAt: number;
}
```

Interface for this ticket (patch/delete/acknowledge/cursor operations arrive with the sync tickets):

- `create(ownerId, entities: NewEntity[]): Promise<void>` — `NewEntity = { entityType, id, fields }`. In **one** `readwrite` transaction over `entities` and `outbox`, puts every entity record (`serverRevision: null`, `deletedLocally: false`) and one `create` outbox operation per entity (`operationId: crypto.randomUUID()`, `version: 1`, `submitted: false`, `failed: false`, `createFields` snapshot, `createdAt: Date.now()`). Resolves only after the transaction commits; any failure aborts the transaction.
- `readLive(ownerId, entityType): Promise<EntityRecord[]>` — committed, live (`!deletedLocally`) records for that owner and type.
- `getLive(ownerId, entityType, id): Promise<EntityRecord | null>` — a single live record, or `null` when absent/deleted.
- `listOutbox(ownerId, entityType?): Promise<OutboxOperation[]>` — outbox records for an owner (and optional type); used by tests now and the sync engine later.

### `LibraryService` (`src/app/services/library.service.ts`)

The single local-first API screens call. Domain types in `src/app/models/library.model.ts`:

```ts
interface Collection {
  id: string;
  name: string;
  description: string | null;
  visibility: 'private' | 'public';
  bundleId: string | null;
  bundlePosition: number | null;
  createdAt: string; // client-supplied ISO timestamp
}

interface Column {
  id: string;
  collectionId: string;
  label: string;
  dataType: 'text' | 'number' | 'decimal' | 'enum' | 'date' | 'bool';
  position: number;
  enumValues: { id: string; label: string }[] | null;
  createdAt: string;
}

interface CollectionDetails { collection: Collection; columns: Column[]; }
```

Interface:

- `listCollections(): Promise<Collection[]>` — live collections for the active owner scope, **newest first by `createdAt` descending**, tiebroken by `id` ascending for determinism.
- `getCollection(collectionId: string): Promise<CollectionDetails | null>` — the live collection plus its columns ordered by `position` ascending, then `createdAt`, then `id`; `null` when the collection is missing or deleted.
- `createCollection(input: { name: string; description?: string | null }): Promise<CreateCollectionResult>` where
  `CreateCollectionResult = { status: 'created'; collection: Collection } | { status: 'invalid-name' }`.

Input rules: `name` is trimmed; blank/whitespace-only returns `invalid-name` and writes nothing. `description` is trimmed; empty becomes `null`. Storage failures reject the promise (the page shows a quiet save error).

### `LayoutService` (`src/app/services/layout.service.ts`)

- `readonly isWide: Signal<boolean>` driven by `matchMedia('(min-width: 720px)')`, updated on media-query changes and cleaned up on destroy.
- When `matchMedia` is unavailable (jsdom), defaults to `false` (phone/narrow).
- Used for table-vs-cards selection now and sheet-vs-modal in the row-form ticket.

### Screens, routes, and shell

Routes (`src/app/app.routes.ts`):

- `/` → `HomePageComponent` ("My collections").
- `/collections/:collectionId` → `CollectionPageComponent`.
- `**` → `NotFoundPageComponent`.

Components (all standalone in `src/app/components/`):

- **`App`** — mounts immediately with no startup splash/gate: header with title `MyCollections` and `<app-app-menu>`, `<main><router-outlet /></main>`. No bottom nav.
- **`AppMenuComponent`** — trigger `aria-label="Menu"` (`aria-expanded`, `aria-controls="app-menu-panel"`), panel closed on outside click/Escape with focus return (OurLife conventions). Contains only the **Reload app** row (`[data-menu-action="reload"]`) calling `AppUpdateService.reloadApp()`. Refresh data/account/sync rows arrive in later tickets.
- **`HomePageComponent`** — reads `listCollections()` on init; renders the list (name and description, newest first), the first-run empty state explaining how to create the first collection, and a **Create new...** action. Clicking it opens a choice showing **Collection** (Bundle is added in the bundles ticket). Choosing Collection opens `CreateCollectionFormComponent` as a modal dialog (`role="dialog"`, `aria-modal="true"`, labelled title, focus on name, Escape/Cancel closes). On valid create the page navigates to `/collections/:id`; on storage failure it stays on the form with a quiet error.
- **`CreateCollectionFormComponent`** — presentational: Name (required), Description (optional), Create/Cancel; emits submitted values/cancel. Blank name shows a quiet inline message and emits nothing.
- **`CollectionPageComponent`** — reads `getCollection(route param)` on init and param change. Settled `null` (missing, unknown, or deleted id) renders the shared `NotFoundPageComponent` inline (URL stays). Otherwise renders a Back control to `/`, the collection name, description when present, and the empty collection content: on wide screens a table with the ordered column headers (`.collection-table`, no rows); on phones an empty cards region (`.collection-cards`); both carry the same clear empty-state message. No Add entry/Edit table/export controls yet.
- **`NotFoundPageComponent`** — plain not-found page (heading "Not found", short message, link back to `/`), used by `**` and by the collection page for unknown ids.

### PWA shell and build configuration

- `ClientApp/` created from the OurLife project shape: Angular 21.2.x, Vite/Vitest + jsdom, Tailwind 4 import, `fake-indexeddb` dev dependency; `angular.json` with `development` (optimization off, source maps) and `production` (base href `/MyCollections/`, output hashing, `serviceWorker: "ngsw-config.json"`, budgets), no other build mode. Supabase environment files/auth arrive with the sign-in ticket.
- `ngsw-config.json` prefetches the app shell (same as OurLife); `app.config.ts` uses `provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode(), registrationStrategy: 'registerImmediately' })` and `provideAppInitializer(() => { inject(AppUpdateService); })`.
- `AppUpdateService` and `APP_RELOAD` copied from OurLife (auto check on launch and `visibilitychange`→visible; ready update activates then reloads once; unrecoverable reloads; `reloadApp()` checks/activates when possible then reloads regardless).
- `index.html`, `manifest.webmanifest`, and icons adapted to MyCollections (title/apple title `MyCollections`, theme/background `#f4f0e6`, apple status bar `default`, standalone, relative scope/start_url; OurLife's icon files reused, with the palette and typography distinct from OurLife as recorded under Resolved decisions).
- `verify-build-config.mjs` runs in `npm test` (`vitest run && npm run test:build-config`): builds **both** configurations into a temp dir and verifies each build succeeds and emits assets; production has `<base href="/MyCollections/">`, `ngsw-worker.js`, `ngsw.json`, and the prefetch manifest; development has no service worker output; both have the MyCollections head metas, 180px apple-touch-icon, manifest with MyCollections names and all listed icons emitted; no administrative Supabase credentials are present.

## Outcomes

| Situation | Result |
| --- | --- |
| `createCollection` with valid trimmed name and description | `created`; collection and one `column` (`Name`, `text`, position 1) entities plus two `create` outbox operations are committed in one transaction under the active owner scope |
| `createCollection` with name and no/blank description | `created`; `description` is `null`; same entities/outbox as above |
| `createCollection` with blank/whitespace name | `invalid-name`; no entity and no outbox operation written |
| IndexedDB write fails/aborts mid-transaction | promise rejects; neither entity nor outbox operation persists |
| `listCollections` with no live collections | `[]` (home shows the first-run empty state) |
| `listCollections` with live collections | live collections for the active owner only, newest `createdAt` first, `id` tiebreak; deleted and other-owner records excluded |
| `getCollection` for a live collection | `{ collection, columns }` with columns in `position`, `createdAt`, `id` order |
| `getCollection` for unknown or deleted id | `null` (collection page renders the not-found page) |
| App launch | Shell and home content mount immediately; no splash, no auth/sync/network call; reads come from IndexedDB only |
| Update ready at launch or on return to foreground | Activated and reloaded automatically, at most once per page; no prompt |
| Menu → Reload app | `reloadApp()` checks/activates the waiting update when possible, then reloads even if the check fails |
| Collection view on wide viewport | Empty table with ordered column headers and the empty-state message; no cards region |
| Collection view on phone viewport | Empty cards region and the empty-state message; no table |
| Collection with no description | Name renders; description element omitted |
| Unknown app path | Not-found page |
| `npm test` | Vitest suite passes and `verify-build-config.mjs` passes for development and production builds |

## Main path

```text
createCollection(input):
    ownerId = ownerScope.activeOwnerId()
    name = trim(input.name)
    if name is empty: return invalid-name
    description = trim(input.description) or null
    now = current ISO timestamp
    collectionId = new UUID
    columnId = new UUID
    collection entity fields = { name, description, visibility: 'private',
                                 bundleId: null, bundlePosition: null, createdAt: now }
    column entity fields     = { collectionId, label: 'Name', dataType: 'text',
                                 position: 1, enumValues: null, createdAt: now }
    repository.create(ownerId, [collectionEntity, columnEntity])
        # one transaction: entities + one create outbox op each, commit
    return { status: 'created', collection: mapCollection(collectionEntity) }

home page create flow:
    click Create new...  -> show choice (Collection)
    choose Collection    -> open create-collection form
    submit blank name    -> quiet inline message; nothing written
    submit valid values  -> result = library.createCollection(values)
                            if created: navigate to /collections/<id>
                            if invalid-name: show inline message
                            if rejected: stay, show quiet save error
    cancel/Escape        -> close form, nothing written

collection page open(collectionId):
    details = library.getCollection(collectionId)
    if details is null: render NotFoundPage
    else: render header (name, description) + if layout.isWide table else cards + empty state

app launch:
    mount shell immediately
    AppUpdateService starts (check for update)
    router renders home -> library.listCollections() -> render list or empty state
```

## Side-effect order and invariants

- Validation and normalization happen before any storage access; an invalid create touches neither store.
- For a write, the entity puts and their create outbox puts belong to a single IndexedDB `readwrite` transaction. Only after it commits does the library return or any read run; a failure aborts and rolls back everything. Reads are always served from the committed `entities` store (no parallel in-memory cache).
- Outbox create operations are written even in the guest scope and remain `submitted: false`; nothing in this ticket processes them or contacts the network. Their `operationId` and `createFields` snapshot are set at write time so later claim/sync can retry them unchanged.
- Entity ids are client-generated UUIDs; `createdAt` is a client-supplied ISO timestamp used for ordering. List/column ordering is deterministic (creation time, then id; columns by position, creation time, then id).
- Guest scope is `ownerId = 'guest'`; every repository key and read filters by the active `ownerId`, so account scopes added later cannot see guest data.
- The shell renders immediately with no loading wall or splash; `AppUpdateService` is independent of page ready state and reloads only through `APP_RELOAD`, at most once per page lifetime, only after a successful activation.
- Only one collection layout (table or cards) is rendered at a time based on `LayoutService.isWide`; no duplicated hidden layouts.
- No Supabase client, auth, or network request is created or made on any path in this ticket.

## Internal seams

- **`SyncRepository`** — database open/upgrade, store names, key construction, the single-transaction batch write plus outbox-operation construction, owner/type/deleted filtering. Internal to the library (and later the sync engine); screens never touch it.
- **`LibraryService`** — trimming/validation, UUID/timestamp generation, domain mapping, deterministic sorting, and composing the collection + initial column write.
- **`OwnerScopeService`** — where the active owner id comes from (guest constant now; account later).
- **`LayoutService`** — viewport breakpoint observation and lifecycle; components read only `isWide`.
- **`CreateCollectionFormComponent`** — form fields and validation message only; `HomePageComponent` owns the create-flow state and navigation.
- **`AppMenuComponent`** — menu open/close/focus behaviour and the Reload app action; `App` owns only shell layout.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `SyncRepository` with `fake-indexeddb` and an injected unique DB name | `sync-repository.spec.ts` | `create` writes each entity and its create outbox op (operation id, snapshot, unsubmitted); a failed/aborted transaction leaves neither entity nor outbox op; `readLive`/`getLive` filter by owner, type, and exclude deleted; `listOutbox` filters by owner |
| `LibraryService` with real repository + `fake-indexeddb` + fake timers | `library.service.spec.ts` | creating a collection writes collection + `Name` text column at position 1 + two guest-scope create outbox ops; trims fields and maps blank description to `null`; blank name returns `invalid-name` and writes nothing; `listCollections` is newest-first, owner-scoped, excludes deleted, deterministic ties; `getCollection` returns ordered columns and `null` for unknown/deleted |
| `AppUpdateService` | `app-update.service.spec.ts` (reused from OurLife) | startup check, foreground check, `VERSION_READY` activation then reload, activation failure no reload, unrecoverable reload, overlapping triggers reload once, disabled/absent SW, manual reload behaviour |
| `LayoutService` | `layout.service.spec.ts` | wide/narrow from `matchMedia`, reacts to change events, falls back when `matchMedia` is absent, removes listener on destroy |
| `App` + `AppMenuComponent` with provider fakes | `app.spec.ts` | shell renders immediately with no splash; title `MyCollections`; menu opens/`aria-expanded`; Reload app calls `AppUpdateService.reloadApp()`; Escape/outside click closes; unknown route renders not-found |
| `HomePageComponent` with fake `LibraryService` | `home-page.spec.ts` | renders collections newest-first with name/description; first-run empty state explains creating the first collection; Create new... shows Collection; form shows Name/Description; blank name shows quiet message and does not call `createCollection`; valid submit creates and navigates to `/collections/:id`; storage rejection shows quiet error and stays; cancel closes with no write |
| `CollectionPageComponent` with fake `LibraryService` + fake `LayoutService` | `collection-page.spec.ts` | shows name and description (omits null description); wide renders empty table with column headers and empty-state copy, no cards; phone renders empty cards region and empty-state copy, no table; unknown/deleted id renders the not-found page; Back navigates to `/` |
| `NotFoundPageComponent` | covered via `app.spec.ts` / `collection-page.spec.ts` | `**` route and unknown collection id render the same not-found page |
| Build configurations | `verify-build-config.mjs` via `npm test` | development and production builds succeed; production base href, service worker + manifest, iOS head metas, icons; development has no SW output; no admin credentials |

## Resolved decisions

Confirmed 2026-12-27:

- **Create flow UI:** "Create new..." opens a small choice (currently only **Collection**), which opens a create-collection modal dialog with Name (required) + Description (optional) + Create/Cancel. No "Start from" select yet (the presets ticket adds it).
- **Unknown collection id:** `CollectionPageComponent` renders the shared `NotFoundPageComponent` inline rather than redirecting to `/not-found`, so the URL stays and both routes use the same page.
- **Phone breakpoint:** wide/table at `min-width: 720px`, cards below; implemented by `LayoutService` so rendered tests can exercise both layouts in jsdom.
- **Supabase environments deferred:** this ticket verifies both Angular build configurations and shell/PWA output only; environment files, Supabase client, and auth-copy checks arrive with the sign-in ticket. No Supabase dependency or network code is added now.
- **Production placeholder values / icons:** deferred with the Supabase environment ticket; this ticket reuses the OurLife icon set and MyCollections branding.

Deliberate deviation (2026-12-27):

- **Distinct visual identity:** MyCollections does not reuse OurLife's dark-green/serif look. It uses a warm paper background (`#f4f0e6`), near-black ink text, a deep-teal accent (`#0d6b63`), light sans-serif typography throughout, ink pill actions, a rounded card grid on the home screen, and a paper-style table with soft shadows. The theme and background colors in `index.html`, `manifest.webmanifest`, and `verify-build-config.mjs` follow this palette.

No blocking decision remains.
