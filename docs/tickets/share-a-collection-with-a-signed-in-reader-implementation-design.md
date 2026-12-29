# Implementation Design: Share a collection with a signed-in reader

Source ticket: [Share a collection with a signed-in reader](./tickets.md#share-a-collection-with-a-signed-in-reader)

## Context

The app already has: collections with a stored `visibility` field (create always sends `private`; `sync_patch_entity` already validates a `visibility` patch), owner-only select RLS on all data tables, profiles readable by `authenticated`, a sign-in gate (`ensureSignedIn(action, returnTarget?)`), and the pure table-view helper + sort/filter UI inside `CollectionViewComponent`.

What's missing for read-only sharing:

- No public-read RLS policies, so a signed-in non-owner sees zero rows of anything public.
- The definition modal cannot edit visibility and has no share-link panel; `LibraryService.updateCollection` ignores visibility.
- No `/c/:collectionId` route, no reader view, and no client-side public read path (the spec's "public library service").
- The table/cards + sort/filter markup lives only inside the owner's `CollectionViewComponent`; reader views must render the same layouts read-only, so it needs one shared home.

## Module interface

### 1. Database — `supabase/migrations/20261228060000_public_read_rls.sql` (new)

Additive `create policy` statements only; existing owner policies remain (permissive OR). Grants stay `select` to `authenticated` only; `anon` stays revoked on every user data table; no write grants or write policies exist (all writes remain owner-checked security-definer RPCs).

```sql
create policy bundles_public_select
on public.bundles for select to authenticated
using (visibility = 'public' and deleted_at is null);

create policy collections_public_select
on public.collections for select to authenticated
using (visibility = 'public' and deleted_at is null);

create policy columns_public_select
on public.columns for select to authenticated
using (
    deleted_at is null
    and exists (
        select 1 from public.collections c
        where c.id = columns.collection_id
          and c.visibility = 'public'
          and c.deleted_at is null
    )
);
-- same shape for entries and entry_values, keyed by their collection_id
```

- `profiles` keeps its existing `authenticated` select-all policy; `app_limits` is unchanged (still the only `anon`-readable table).
- Live-row + live-public-collection filters mean a tombstoned collection, column, entry, or cell is invisible; tombstones cascade in `sync_delete_entity`, so no orphan state leaks.

### 2. `LibraryService.updateCollection` and `UpdateCollectionInput`

```ts
export interface UpdateCollectionInput {
    name: string;
    description?: string | null;
    visibility?: CollectionVisibility; // optional: existing callers unchanged
}
```

`updateCollection` diffs `name`, `description`, and (when supplied) `visibility` against the live record and writes only changed fields as one `writes.apply` outbox patch (same transaction/mutation rule as today). No limit or gate logic lives in the service.

### 3. `CollectionDefinitionModalComponent` — visibility, gate, share link

- Injects `SignInGateService`.
- New signals: `visibilityDraft` (initialized from `collection().visibility` in `ngOnInit`), `copyState: 'idle' | 'copied' | 'failed'`.
- `shareLink = computed(() => buildAppUrl(`/c/${this.collection().id}`))` — absolute, base-href aware (works under GitHub Pages sub-path).
- Details form gains a Visibility `<select id="definition-visibility">` (`Private` / `Public`), disabled while busy, following the existing `create-collection-form` select pattern.
- `saveDetails` (inside existing `runBusy`, so busy covers the gate too):
  - validate name as today;
  - if `visibilityDraft() === 'public'` and `collection().visibility !== 'public'`, `outcome = await gate.ensureSignedIn('make this collection public')`; if `outcome !== 'signed-in'` return `true` (no write, no error, modal and drafts untouched);
  - otherwise `updateCollection(collection().id, { name, description, visibility: visibilityDraft() })`; on `saved`, reset `copyState`, emit `changed`.
- Share-link panel rendered only when the **saved** `collection().visibility === 'public'` (so it appears after the save re-read, never for an unsaved draft): readonly text input with the link plus a **Copy link** button; `copyShareLink()` calls `navigator.clipboard.writeText(shareLink())` → `copied` ("Copied") or, when unavailable/rejected, `failed` with a quiet `role="alert"` ("Could not copy the link."); the input stays selectable manually.

### 4. `PublicLibraryService` + `models/public-library.model.ts` (new)

```ts
export interface PublicCollectionDetails {
    collection: Collection;
    ownerId: string;
    ownerDisplayName: string;
    columns: Column[];   // ordered by orderColumns (position, createdAt, id)
    entries: EntryRow[]; // ordered createdAt, id; values normalized per column
}

@Injectable({ providedIn: 'root' })
export class PublicLibraryService {
    async getPublicCollection(collectionId: string): Promise<PublicCollectionDetails | null>;
}
```

- Direct Supabase selects under RLS (ADR 0002); injects `AuthService` and uses `auth.client.from(...)` (same pattern as `SupabaseLimitsSource`, no new DI token — rendered specs stub the service).
- Query 1: `collections` select `id, owner_id, name, description, bundle_id, bundle_position, created_at` with `.eq('id', collectionId).eq('visibility', 'public').is('deleted_at', null).maybeSingle()` → `null` stops immediately (covers private, deleted, missing, and the owner viewing their own private collection: the explicit filters supplement RLS so the owner policy cannot leak a private/tombstoned own row through the reader path).
- Then in parallel, each filtered by `collection_id` and `.is('deleted_at', null)`: `columns` (`id, collection_id, label, data_type, position, enum_values, created_at`), `entries` (`id, collection_id, created_at`), `entry_values` (`entry_id, column_id, value`), and `profiles` (`display_name` where `id = owner_id`, `maybeSingle`).
- Any Supabase error throws `Error(message)`; malformed rows are skipped defensively; cell values normalized with existing `normalizeCellValue` (null/undefined omitted); missing profile → `ownerDisplayName: ''`.

### 5. `CollectionGridComponent` — shared layout (extracted from `CollectionViewComponent`)

`components/collection-grid/collection-grid.ts|html|css`, purely presentational (owns no sort/filter state):

```ts
readonly columns = input.required<Column[]>();
readonly entries = input.required<EntryRow[]>();
readonly viewState = input.required<TableViewState>();
readonly interactive = input(false); // owner view: true
readonly emptyMessage = input('No entries yet. Entries you add will show up here.');

readonly rowOpen = output<EntryRow>();
readonly sortRequested = output<string>();
readonly textFilterChanged = output<{ columnId: string; text: string }>();
readonly enumFilterToggled = output<{ columnId: string; valueId: string }>();
readonly filterCleared = output<string>();
readonly allFiltersCleared = output<void>();
```

- Computes `visibleEntries`, `filterChips`, `effectiveSort`, `ariaSort`, `filteredEmpty`, `cellText`, `headline`, `cardLines` from inputs via `table-view.utils` + `formatCellValue`; injects `LayoutService` for table vs cards.
- Preserves the exact existing markup, classes, and accessibility (`aria-sort`, `.sort-header-button`, `.visually-hidden` state text, `Filter {label}` controls, `.filter-chip`, `.entry-card`, `.entry-open-button`, empty/filtered-empty paragraphs) and moves the grid's CSS from `collection-view.css` to `collection-grid.css`.
- `interactive === true`: rows and cards emit `rowOpen`; first cell is the `entry-open-button` (stopPropagation). `interactive === false`: rows/cards are non-interactive containers (no click handler, no buttons, no "Edit entry" labels) with the same visual classes.
- `CollectionViewComponent` keeps `viewState`, export-query params, header/actions, marker, row form, and definition modal; its template renders `<app-collection-grid>` and forwards events to its existing `onSort`/`onTextFilter`/`onEnumFilterToggle`/`onClearFilter`/`onClearAllFilters`/`openEditEntry` methods.

### 6. `ReaderCollectionPageComponent` + route

`components/reader-collection-page/reader-collection-page.ts|html|css`; route `{ path: 'c/:collectionId', component: ReaderCollectionPageComponent }` added before `**`.

```ts
type ReaderState =
    | { kind: 'loading' }
    | { kind: 'signed-out' }
    | { kind: 'not-found' }
    | { kind: 'error' }
    | { kind: 'ready'; details: PublicCollectionDetails };
```

- Route param subscription resets `viewState` to `defaultViewState()` and calls `open(collectionId)`; a generation token makes the latest id win (stale responses discarded, including after destroy).
- `open`: set `loading` → `await gate.ensureSignedIn('view this shared collection', `/c/${collectionId}`)`:
  - `'cancelled'` → `signed-out`;
  - `'redirected'` (Google) → stay `loading` (browser is leaving; OAuth returns to `/c/:collectionId`);
  - `'signed-in'` → `publicLibrary.getPublicCollection(id)`: `null` → `not-found`; details → `ready`; throw → `error`.
- Template: `loading` quiet `role="status"`; `signed-out` calm "Sign in to view this shared collection." + **Sign in** button re-running `open`; `not-found` renders the existing `<app-not-found-page>` (identical 404); `error` quiet `role="alert"` "Could not load this shared collection." + **Retry** re-running `open`; `ready` renders the collection name, description, "by {owner display name}" (omitted when empty), then `<app-collection-grid [interactive]="false" emptyMessage="This collection has no entries.">` wired to the same pure sort/filter handlers.
- No row form, no Edit table, no Add entry, no Export, no share-link panel, no writes; the reader never touches IndexedDB, the outbox, or sync.

### 7. `CollectionViewComponent` — owner-scope effect adjustment

- The `activeOwnerId` effect stops closing `definitionOpen` eagerly (still resets view state, closes the row form, reloads). `load()`, `recoverMissingCollection()`, `reloadInPlace()`, and `load` error paths close the definition modal when the collection is gone/unreadable in the new scope.
- Rationale: a guest's gated make-public save signs in, the claim moves the collection to the account scope with the same id, and the modal must survive that scope switch so the gate's continuation saves and the share-link panel appears. On sign-out the collection does not resolve in the guest scope, so the modal closes (existing not-found rule).
- Deliberate deviation from ticket 9's "closes the definition modal on scope change": the modal stays open only while the same collection id still resolves; the existing rendered spec is updated to assert stay-while-resolves and close-when-gone (row form still always closes).

## Outcomes

### Visibility, gate, and share link

| Situation | Result |
| --- | --- |
| Signed-in owner saves Private → Public | Single `updateCollection` patch (`visibility`) in one local transaction + outbox op, sync scheduled; re-read shows the share-link panel |
| Signed-in owner saves name/description only (visibility unchanged) | No visibility patch, no gate, no behaviour change |
| Signed-in owner saves Public → Private | No gate; visibility patch; share-link panel disappears after the re-read |
| Guest saves Private → Public | Gate names "make this collection public"; nothing written before sign-in |
| Guest cancels the gate | No `updateCollection` call; modal stays open with drafts; collection stays private; no share link |
| Guest signs in (local password) from the gate | Claim moves the collection (same id) into the account; modal stays open; save continues and emits `changed`; share-link panel appears |
| Guest in production uses Google from the gate | `'redirected'`: nothing saved in place; browser returns to the collection route and the user retries |
| Public collection | Share-link panel shows the base-href-aware `/c/:id` URL; Copy writes it to the clipboard and shows "Copied"; clipboard missing/rejected → quiet alert, link still selectable |
| Private collection (guest or signed-in) | No share-link panel ever rendered |
| Blank name with Public selected | Name error as today; no gate, no write |

### Reader view

| Situation | Result |
| --- | --- |
| Signed-out visitor opens `/c/:id` | Gate names "view this shared collection" with return target `/c/:id`; Google returns to the link; local password (or any sign-in) continues in place to the load |
| Signed-out visitor cancels | `signed-out` panel with **Sign in**; no Supabase read happens |
| Signed-in reader, live public collection | Live Supabase fetch; name, description, owner display name, columns, entries in table (wide) or cards (phone); sort/filter with own ephemeral state |
| Reader sorts/filters | Same comparators/filters/chips/filtered-empty as the owner view; state resets on route/id change and on reopening the app |
| Reader taps a row or card | Nothing happens — no row form, no buttons, no Edit table, no Add entry, no Export |
| Owner opens their own public share link | Reader view (read-only) |
| Owner opens their own private collection link | 404 (query requires `visibility = 'public'`) |
| Private, deleted, or nonexistent id (signed in) | Collection query returns null → the same `<app-not-found-page>`; no child queries run |
| Reader fetch fails (network/RLS error) | Quiet alert + **Retry**; Retry re-runs the gate then the load |
| Route left / id changed while loading | Stale response discarded by generation token |

## Main path

```text
Definition modal saveDetails(name, description, visibility):
    name blank -> show name error, stop
    if visibility == 'public' and saved collection is not public:
        outcome = await gate.ensureSignedIn('make this collection public')
        if outcome != 'signed-in': stop (nothing written; drafts kept)
    result = await library.updateCollection(collection.id, { name, description, visibility })
        -> diff fields; write only changed fields as outbox patches in one transaction
        -> (account scope) SyncWrites schedules push
    if result != saved: show failure
    emit changed -> CollectionView reloads details -> modal input now public -> share-link panel appears

Definition modal copyShareLink():
    try navigator.clipboard.writeText(shareLink()) -> copyState = 'copied'
    catch -> copyState = 'failed' (quiet alert)

Reader page open(collectionId):
    generation = ++token; state = loading; viewState = default
    outcome = await gate.ensureSignedIn('view this shared collection', `/c/${collectionId}`)
    if generation stale: stop
    if outcome == 'cancelled': state = signed-out; stop
    if outcome != 'signed-in': stop                       # redirected
    try details = await publicLibrary.getPublicCollection(collectionId)
    catch: if current -> state = error; stop
    if generation stale: stop
    state = details ? ready(details) : not-found
```

## Side-effect order and invariants

- **Visibility is local-first and gated before any write.** No visibility write (local record, outbox, or server) happens before the gate resolves `'signed-in'`. The save itself writes only changed fields in one repository transaction; account-scope writes schedule sync through the existing `SyncWrites` seam. No SQL RPC or validation changes are needed — `sync_patch_entity` already validates `visibility`.
- **No anonymous read, no non-owner write.** Public read is governed solely by the new permissive `select` policies plus existing grants; `anon` holds no select grant on any user table; all writes stay in the owner-checked security-definer RPCs.
- **Reader reads are live and stateless.** Every reader visit gates, then queries Supabase; nothing is read from or written to IndexedDB, no outbox operation is created, nothing is cached (offline reader browsing is out of scope). Leaving the route discards the data and sort/filter state.
- **Indistinguishable not-visible.** Private, deleted, and missing ids all produce the same null result from the single collection query (explicit `visibility='public'` and `deleted_at is null` filters, even for the owner) and render the same 404 component. A guest who cancels is not treated as not-visible.
- **Latest wins.** The reader's generation token discards stale responses after an id change or destroy; the modal only shows the share link for the saved public state.
- **Read-only means non-interactive DOM, not disabled buttons.** Reader rows/cards emit no events and contain no controls; sort headers and filters are the only interactions.

## Internal seams

- `supabase/migrations/20261228060000_public_read_rls.sql` + `supabase/tests/public_read.test.sql` — policies are the whole server-side feature.
- `PublicLibraryService` with private query/mapping helpers (`loadCollectionRow`, `loadChildren`, `mapCollection`, `mapColumns`, `mapEntries`, `mapCellValue`); no new DI token.
- `CollectionGridComponent` — one presentational component owns table/cards/chips/filter markup and the accessible sort/filter controls for the owner view, the collection reader, and (next ticket) the bundle reader.
- `CollectionDefinitionModalComponent` — visibility select, gate branch in `saveDetails`, `shareLink` computed, `copyShareLink`.
- `ReaderCollectionPageComponent` — `open`/`load`/generation, sort/filter handlers delegating to `table-view.utils`.
- `CollectionViewComponent` owner-effect adjustment; existing `LibraryService.updateCollection` diff extension.
- No new pure utils (reuses `table-view.utils`, `entry-values.utils`, `column-editing.utils`, `app-url.utils`), no new services beyond `PublicLibraryService`, no new ADR (ADR 0002 already covers this), no `CONTEXT.md` glossary change (Reader, Visibility, Share link, Not visible already match).

## Test seam and matrix

Highest seams: the database policies (pgTAP), `PublicLibraryService` (stubbed `AuthService.client.from`), and rendered page specs with stubbed `LibraryService`, `PublicLibraryService`, `SignInGateService`, `LayoutService`.

| Spec | Scenarios |
| --- | --- |
| `supabase/tests/public_read.test.sql` (pgTAP) | Reader reads a public collection and its columns/entries/values; reader reads a public bundle and public profiles; reader reads no private collection/bundle, no private collection inside a public bundle (nor its children), no deleted public collection (nor its children); owner still reads own private/tombstoned rows; non-owner insert/update/delete on each data table rejected `42501`; `anon` select on profiles/bundles/collections/columns/entries/entry_values rejected `42501`; `app_limits` still readable by `anon` |
| `public-library.service.spec.ts` | Filters by id, `visibility='public'`, `deleted_at is null` on every table; child queries by `collection_id`; mapping (column order, enum values, typed cell normalization, null/stale-enum cells omitted, entry order, profile name, missing profile → `''`); null collection → `null` with no child queries; Supabase error → throws; malformed rows skipped |
| `collection-page.spec.ts` (rendered) | Visibility select initialized from the saved collection; save as signed-in owner calls `updateCollection` with visibility; guest public save calls `ensureSignedIn('make this collection public')`, cancel → no save and modal stays with drafts, signed-in → save proceeds; share-link panel appears only when saved visibility is public and shows the base-relative `/c/<id>` URL; Copy writes to clipboard and shows Copied; clipboard failure shows quiet alert; existing save-details expectation updated to include `visibility`; existing owner-scope-change spec updated (modal stays while the collection resolves, closes when gone; row form still closes); all existing sort/filter/layout/modal specs stay green after the grid extraction |
| `reader-collection-page.spec.ts` (rendered) | Signed-in load renders name, description, owner display name, table/cards, no edit/add/export controls, no row form on row or card click, no `.entry-open-button`; sort toggle + `aria-sort`, text and enum filters, chips, clear, filtered-empty across wide/phone; ephemeral reset when the id changes; null → `app-not-found-page`; signed-out gate action + return target `/c/:id`, cancel → signed-out panel with no service call, Sign in re-gates, `'signed-in'` loads, `'redirected'` does not load; fetch error → alert + Retry re-gates and reloads; stale response for a previous id ignored |
| `app.routes` / `app.spec.ts` | `/c/:collectionId` route resolves to `ReaderCollectionPageComponent` (and `**` still catches everything else) |

Plus `npm run typecheck`, `npx vitest run`, `npm test` (build-config both configurations) from `ClientApp`, and `npx supabase db reset` + `npx supabase test db` from the repo root.

## Open decisions

None blocking. Chosen defaults, taken as approved:

1. **Visibility is a `Private`/`Public` select saved with "Save details"**, gated before any write when the save would make the collection public (one atomic save; cancel changes nothing).
2. **The definition modal stays open across an owner-scope change while the same collection still resolves** (needed so a guest's gated make-public save continues after the claim), closing when the collection is gone; the existing ticket-9 rendered spec is updated accordingly. Row forms still close on every scope change.
3. **The table/cards/chips/filter markup moves into a shared presentational `CollectionGridComponent`** (controlled `viewState` input, request outputs, `interactive` flag) instead of duplicating the owner template for the reader; existing collection-page DOM specs remain the owner-mode coverage.
4. **A signed-out visitor who cancels the gate on a share link sees a calm "Sign in to view this shared collection." panel with a Sign in button** (not a 404 — they are signed out, not looking at something hidden); private/deleted/missing ids always render the 404 page.
5. **Reader data is fetched live on each visit and never cached**; the reader view does not react to sign-out while already open (the next visit or reload gates again).
