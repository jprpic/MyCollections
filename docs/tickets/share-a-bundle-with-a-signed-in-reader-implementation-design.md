# Implementation Design: Share a bundle with a signed-in reader

Source ticket: [Share a bundle with a signed-in reader](./tickets.md#share-a-bundle-with-a-signed-in-reader)

## Context

The app already has:

- `Bundle.visibility` (`createBundle` sends `private`) and `sync_patch_entity` already validates and patches `visibility` on bundles.
- Public-read RLS (`supabase/migrations/20261228060000_public_read_rls.sql`): signed-in users can select live public bundles and live public collections, plus the columns, entries, and cell values of live public collections; no `anon` access and no write grants. No new migration is needed.
- `PublicLibraryService.getPublicCollection` (direct Supabase selects under RLS), the presentational `CollectionGridComponent`, `ReaderCollectionPageComponent` at `/c/:collectionId`, `SignInGateService`, `buildAppUrl`, and `bundle.utils` (`orderBundleMembers`).

What's missing:

- `LibraryService.updateBundle` ignores visibility; `BundleSettingsComponent` has no visibility editor or share-link panel.
- No `/b/:bundleId` reader route, no `PublicLibraryService.getPublicBundle`, and no tabs-only-public reader view.
- pgTAP has general public-read assertions, but not the exact "public bundle's public members are readable / private member is not" query path.

## Module interface

### 1. Database — no migration; extend `supabase/tests/public_read.test.sql`

Existing policies already enforce everything the reader needs: public live bundles are readable; public live collections are readable (so selecting `collections where bundle_id = <public bundle>` returns only its live public members); a private collection inside a public bundle has no selectable row or children; `anon` reads nothing; no writes exist.

Add explicit bundle-membership assertions (and update `plan(...)`):

- Reader reads the public bundle row; private and deleted public bundles yield no row.
- `collections where bundle_id = <public bundle>` returns exactly the one public member (and its id).
- The private collection inside the public bundle is not selectable by the reader (row count 0 by id), as are its columns, entries, and values.

No policy, grant, validation, or RPC change.

### 2. `LibraryService.updateBundle` and `UpdateBundleInput`

```ts
export interface UpdateBundleInput {
    name: string;
    description?: string | null;
    visibility?: CollectionVisibility; // optional: existing callers unchanged
}
```

`updateBundle` reads the live record's current visibility and, when `input.visibility` is supplied and differs, emits one `{ entityType: 'bundle', id, field: 'visibility', value }` outbox patch in the same `writes.apply` transaction as any name/description patches. The returned bundle reflects the new visibility. No gate or limit logic lives in the service.

### 3. `BundleSettingsComponent`

- Injects `SignInGateService`.
- New signals: `visibilityDraft` (initialized from `bundle().visibility` in `ngOnInit`), `copyState: 'idle' | 'copied' | 'failed'`; `shareLink = computed(() => buildAppUrl(`/b/${this.bundle().id}`))`.
- Details form gains a Visibility `<select id="bundle-settings-visibility">` (Private / Public), disabled while busy, following the existing `#definition-visibility` pattern.
- `saveDetails` (inside existing `runBusy`): validate name as today; if `visibilityDraft() === 'public'` and saved `bundle().visibility !== 'public'`, await `gate.ensureSignedIn('make this bundle public')`; if the outcome is not `'signed-in'`, return `true` (nothing written, modal and drafts untouched). Otherwise call `updateBundle(bundle.id, { name, description, visibility: visibilityDraft() })`; on `saved`, reset `copyState` and emit `changed`.
- Share-link panel rendered only when the **saved** `bundle().visibility === 'public'`, independent of member collection visibilities: readonly input with the link, **Copy link** button ("Copied" after success), quiet `role="alert"` on clipboard failure. Hint: "Anyone with this link who signs in can view this bundle read-only. Only its public collections appear."
- `copyShareLink()` uses `navigator.clipboard.writeText` with the same guard/fallback as the definition modal.
- `BundlePageComponent`: keep settings open across an owner-scope change while the same bundle resolves (needed so a guest's gated make-public save continues after the claim and the share panel appears); close `settingsOpen` when the bundle goes missing or unreadable.

### 4. `PublicLibraryService` + `models/public-library.model.ts`

```ts
export interface PublicBundleDetails {
    bundle: Bundle;
    ownerId: string;
    ownerDisplayName: string;
    /** Live public member collections in tab order (bundlePosition, createdAt, id). */
    collections: Collection[];
}

async getPublicBundle(bundleId: string): Promise<PublicBundleDetails | null>;
```

- Bundle query: `bundles` select `id, owner_id, name, description, created_at`, `.eq('id', bundleId).eq('visibility', 'public').is('deleted_at', null).maybeSingle()`. An error throws; null returns `null` immediately with no child queries.
- Then in parallel: `collections` select `id, owner_id, name, description, bundle_id, bundle_position, created_at` with `.eq('bundle_id', bundleId).eq('owner_id', ownerId).eq('visibility', 'public').is('deleted_at', null)`; and `loadDisplayName(ownerId)` (reuse the existing private helper).
- Map rows (bundle visibility `'public'`; collections with existing normalization; malformed rows skipped), and sort members with `orderBundleMembers`.
- Active tab content is fetched live through existing `getPublicCollection(activeCollectionId)` — no caching, no IndexedDB.

### 5. Routes + `ReaderBundlePageComponent`

Routes (after `/c/:collectionId`, before `**`):

```ts
{ path: 'b/:bundleId', pathMatch: 'full', component: ReaderBundlePageComponent },
{ path: 'b/:bundleId/collections/:collectionId', component: ReaderBundlePageComponent },
```

`components/reader-bundle-page/reader-bundle-page.ts|html|css`:

```ts
type ReaderBundleState =
    | { kind: 'loading' }
    | { kind: 'signed-out' }
    | { kind: 'not-found' }
    | { kind: 'error' }
    | { kind: 'ready'; details: PublicBundleDetails };

type ReaderTabState =
    | { kind: 'none' } // bundle has no public members
    | { kind: 'loading' }
    | { kind: 'error' }
    | { kind: 'ready'; details: PublicCollectionDetails };
```

- Route `paramMap` subscription: resets `viewState` to `defaultViewState()` and calls `open(bundleId, requestedCollectionId)`. A generation token makes the latest request win; it is invalidated on destroy.
- `open(bundleId, requested)`:
  - set state `loading`, tab `none`, active null;
  - return target = `requested ? /b/${bundleId}/collections/${requested} : /b/${bundleId}`;
  - `outcome = await gate.ensureSignedIn('view this shared bundle', returnTarget)`: `'cancelled'` → signed-out; `'redirected'` → stop; `'signed-in'` → continue;
  - `details = await publicLibrary.getPublicBundle(bundleId)`: null → not-found; throw → error;
  - resolve active: requested if it is a public member, otherwise the first public member (`null` when none). If requested was non-null and not a public member, replace the URL with the canonical short form `/b/:bundleId` (`replaceUrl: true`);
  - no active → state ready + tab `none` (calm "This bundle has no public collections."); otherwise load the active tab.
- `loadTab(collectionId)`: tab `loading`; `getPublicCollection(collectionId)` → ready / throw → tab error with Retry; `null` → re-read the bundle once: if the collection is no longer a public member, fall back to the first public tab or empty state; if still listed, tab error with Retry.
- Tab strip: `<nav class="bundle-tabs" aria-label="Bundle tabs">`, links in member order; active tab `.active` + `aria-current="page"`; hrefs mirror the owner bundle page: first public member → `/b/:bundleId`, others → `/b/:bundleId/collections/:memberId`.
- Sort/filter handlers identical to `ReaderCollectionPageComponent` (pure `table-view.utils`); `<app-collection-grid [interactive]="false">`; ephemeral `viewState` resets on tab route change.
- Layout: bundle header (name, optional description, `by <a class="reader-owner-link" routerLink="/u/:ownerId">{{ ownerDisplayName }}</a>` when non-empty), tabs, then active collection header (name, optional description) + read-only grid. No row form, Edit table, Add entry, Export, share panel, or row/card controls.
- Same loading / signed-out (with Sign in re-running `open`) / not-found (`<app-not-found-page>`) / error (quiet alert + Retry) presentation as the collection reader.

## Outcomes

### Bundle visibility, gate, share link

| Situation | Result |
| --- | --- |
| Signed-in owner saves Private → Public | Visibility patch in one local transaction/outbox op, sync scheduled; re-read shows share-link panel with `/b/<id>` |
| Signed-in owner saves Public → Private | No gate; visibility patch; panel disappears |
| Signed-in owner saves name/description only | No visibility patch; unchanged behavior |
| Guest saves Private → Public | Gate names "make this bundle public"; nothing written before sign-in |
| Guest cancels the gate | No `updateBundle`; modal stays open with drafts; bundle stays private; no share link |
| Guest signs in (local password) from gate | Claim moves bundle (same id) into account; settings stays open; save continues, emits `changed`; share panel appears |
| Guest in production uses Google from gate | `'redirected'`; nothing saved in place; returns to bundle route and retries |
| Public bundle | Panel shows base-href-aware `/b/<id>`; Copy → "Copied"; clipboard unavailable/rejected → quiet alert, link still selectable |
| Public bundle with private member collections | Panel/link unchanged; visibility independent; hint says only public collections appear |
| Private bundle (guest or signed in) | No share-link panel |
| Blank name with Public selected | Name error; no gate, no write |
| Settings open while owner scope changes | Stays open while same bundle id resolves; closes when bundle gone |

### Bundle reader

| Situation | Result |
| --- | --- |
| Signed-out opens `/b/:bundleId` | Gate "view this shared bundle", return target `/b/:bundleId`; Google returns there; local password continues to load |
| Signed-out opens `/b/:bundleId/collections/:cid` | Return target is that URL; lands on that tab after sign-in (or canonical fallback when not public) |
| Signed-out cancels | Signed-out panel with **Sign in**; no Supabase read |
| Signed-in reader, live public bundle | Live fetch; name, description, owner display name (link `/u/:ownerId`), tabs only public members in tab order, first public tab active, active collection header + table (wide)/cards (phone) |
| Tab click / reload on long form | URL updates to canonical path; reload keeps tab active |
| Requested tab is private, deleted, or not a member | Never appears (not even locked); falls back to first public tab and URL replaced to short form |
| Direct request for a private member id | Same fallback; no collection fetch for the private id |
| Public bundle with zero public members | Bundle header + calm "This bundle has no public collections."; no tabs, no collection fetch; not 404 |
| Reader sorts/filters | Same comparators/filters/chips/filtered-empty; state resets on tab switch and reopening the app |
| Reader taps row/card | Nothing happens; no row form/buttons/edit/export; read-only DOM |
| Owner opens own public bundle link | Reader view (read-only) |
| Owner opens own private bundle link | 404 (explicit `visibility = 'public'` filter) |
| Private, deleted, or nonexistent bundle (signed in) | Bundle query null → same `<app-not-found-page>`; no child queries |
| Active collection becomes unreadable between bundle and tab load | Re-read bundle once: fall back to remaining public tab/empty, or tab error + Retry if still listed |
| Reader fetch fails | Quiet alert + Retry (bundle error re-gates and reloads; tab error reloads tab) |
| Route/id changed while loading | Stale response discarded by generation token |

## Main path

```text
Bundle settings saveDetails(name, description, visibility):
    if name blank: show name error, stop
    if visibility == 'public' and saved bundle.visibility != 'public':
        outcome = await gate.ensureSignedIn('make this bundle public')
        if outcome != 'signed-in': stop                  # nothing written; drafts kept
    result = await library.updateBundle(bundle.id, { name, description, visibility })
        -> diff fields; write changed fields as outbox patches in one transaction
        -> (account scope) SyncWrites schedules push after commit
    if result != saved: show failure
    emit changed -> BundlePage reloads -> bundle input now public -> share panel appears

Bundle settings copyShareLink():
    try navigator.clipboard.writeText(shareLink()) -> copyState = 'copied'
    catch -> copyState = 'failed' (quiet alert)

Reader bundle page open(bundleId, requested):
    generation = ++token; state = loading; tab = none; active = null
    viewState = default
    returnTarget = requested ? `/b/${bundleId}/collections/${requested}` : `/b/${bundleId}`
    outcome = await gate.ensureSignedIn('view this shared bundle', returnTarget)
    if generation stale: stop
    if outcome == 'cancelled': state = signed-out; stop
    if outcome != 'signed-in': stop                       # redirected
    try details = await publicLibrary.getPublicBundle(bundleId)
    catch: if current -> state = error; stop
    if generation stale: stop
    if details is null: state = not-found; stop
    state = ready(details)
    active = requested if requested in details.collections else details.collections[0]?.id ?? null
    if requested != null and active != requested:
        navigate(['/b', bundleId], replaceUrl)            # canonical short form
    if active is null: tab = none; stop
    loadTab(active)

loadTab(collectionId):
    tab = loading
    try details = await publicLibrary.getPublicCollection(collectionId)
    catch: if current -> tab = error; stop
    if stale: stop
    if details is null:
        reload bundle once
        -> if member gone: resolve remaining public tab/empty (canonical URL)
        -> else tab = error (Retry)
    else tab = ready(details)
```

## Side-effect order and invariants

- **Visibility is local-first and gated before any write.** No visibility write happens before the gate resolves `'signed-in'`; the save writes only changed fields in one repository transaction; account-scope writes schedule sync through the existing `SyncWrites` seam. SQL patch validation already supports bundle visibility — no SQL/RPC changes.
- **No new RLS.** Public read remains live public bundles/collections plus children of live public collections; explicit `visibility = 'public'` and `deleted_at is null` filters on the bundle and member queries mean even an owner cannot leak a private/tombstoned bundle through the reader path. `anon` still reads no user table; all writes stay in owner-checked RPCs.
- **Indistinguishable not-visible.** Private, deleted, and missing bundles produce the same null result (same 404 component); a private or non-member tab id falls back without revealing whether it exists; a private member never appears as a tab or placeholder.
- **Bundle visibility is independent of member visibility.** Making a bundle public changes no member; the reader lists only public members; making a member private removes its tab and its children become unreadable under RLS.
- **Reader reads are live and stateless.** Each visit gates, then queries Supabase; nothing touches IndexedDB, the outbox, or sync; nothing is cached; leaving discards data and sort/filter.
- **Latest wins.** The generation token discards stale bundle/tab responses after a route change or destroy; tab fallback uses `replaceUrl`; the share-link panel appears only for saved public visibility.
- **Read-only means non-interactive DOM.** Reader grid rows/cards emit nothing and contain no controls; only tabs, sort headers, filters, and the owner profile link interact.

## Internal seams

- `supabase/tests/public_read.test.sql` — bundle-membership assertions only; no migration.
- `LibraryService.updateBundle` — visibility diff (mirrors `updateCollection`).
- `PublicLibraryService` — `getPublicBundle` with private mapping helpers reusing `loadDisplayName` and `orderBundleMembers`; active tab content via existing `getPublicCollection`.
- `BundleSettingsComponent` — visibility select, gate branch in `saveDetails`, `shareLink`, `copyShareLink`, share-link panel.
- `BundlePageComponent` — keep settings open across an owner-scope change while the bundle resolves; close when gone.
- `ReaderBundlePageComponent` — `open`/`loadTab`/generation, tab resolution and canonical URL navigation, sort/filter handlers delegating to `table-view.utils`; renders existing `CollectionGridComponent` and `NotFoundPageComponent`.
- No new pure utils (reuse `bundle.utils`, `table-view.utils`, `app-url.utils`), no new DI token, no new service beyond extending `PublicLibraryService`, no new ADR. `CONTEXT.md` unchanged (Bundle, Visibility, Reader, Share link, Not visible already match).

## Test seam and matrix

Highest seams: pgTAP policies, `PublicLibraryService` (stubbed `AuthService.client.from`), `LibraryService` (local repository), rendered `BundleSettingsComponent` and `ReaderBundlePageComponent`.

| Spec | Scenarios |
| --- | --- |
| `supabase/tests/public_read.test.sql` (pgTAP, plan updated) | Reader reads the public bundle; `collections where bundle_id = <public bundle>` returns only the one public member; private member inside the public bundle unreadable (row and children); private/deleted bundles unreadable |
| `public-library.service.spec.ts` | `getPublicBundle` filters bundle by id, visibility, `deleted_at`; member query filters by `bundle_id`, `owner_id`, visibility, `deleted_at`; member order; profile name; missing profile → `''`; null bundle → `null` with no child queries; errors throw; malformed rows skipped |
| `library.service.spec.ts` | `updateBundle` patches visibility only when changed; omitted/same visibility is a no-op; returned bundle visibility updates; existing tests stay green |
| `bundle-settings.spec.ts` | Visibility prefilled; save passes visibility; guest public save calls `ensureSignedIn('make this bundle public')`, cancel → no save/drafts kept, signed-in → save proceeds; share panel only for saved public, `/b/<id>` URL; Copy/Copied; clipboard failure alert; existing save expectation updated to include `visibility` |
| `reader-bundle-page.spec.ts` (new, rendered) | Signed-in render (bundle name/description/owner link, public tabs only, active first tab, table/cards read-only, no edit/add/export/row form); long-form tab active and out of URL; unknown/private tab fallback + `replaceUrl`; tab click and reset sort/filter; ephemeral sort/filter/chips/filtered-empty; zero public members; null → `app-not-found-page`; gate action + return targets (short and long), cancel/Sign in/redirected; bundle and tab error + Retry; stale response ignored |
| `bundle-page.spec.ts` | Provide `SignInGateService` mock; settings stays open across owner-scope change while bundle resolves, closes when gone |
| `app.spec.ts` | `/b/:bundleId` and `/b/:bundleId/collections/:collectionId` route to `ReaderBundlePageComponent`; `PublicLibraryService` mock gains `getPublicBundle` |

Plus `npm run typecheck`, `npx vitest run`, `npm test` (build-config both configs) from `ClientApp`, and `npx supabase db reset` + `npx supabase test db` from the repo root.

## Approved decisions

1. **Owner profile link** — render the owner display name as a link to `/u/:ownerId` in the bundle reader now, per the ticket; the `/u/:userId` route and profile page arrive in the next (Public profile) ticket, so until then it resolves to the shared 404.
2. **Reader tab URLs** — mirror the owner bundle routes: `/b/:bundleId` is the first public tab (short form), `/b/:bundleId/collections/:collectionId` for other tabs (matches the spec's "`/b/:bundleId` (+ optional collection tab segment)"). An invalid/private tab falls back to `/b/:bundleId` with `replaceUrl`.
3. **Per-tab sort/filter** — resets on tab switch (consistent with the spec's ephemeral/default-sort rule), not retained per tab.
4. **Lazy active-tab fetch** — `getPublicBundle` loads bundle + public member metadata; the active tab's columns/entries load via existing `getPublicCollection` on tab activation (live, uncached) rather than downloading every member's entries up front.
