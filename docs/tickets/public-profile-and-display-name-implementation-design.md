# Implementation Design: Public profile and display name

Source ticket: [Public profile and display name](./tickets.md#public-profile-and-display-name)

## Context

The app already has:

- The `profiles` row created server-side at sign-up (`handle_new_user_profile` trigger); RLS: `authenticated` select-all, owner-only update, no `anon` (`supabase/migrations/20261228000000_profiles.sql`, proved by `supabase/tests/profiles.test.sql`).
- `sync_patch_entity` already validates and patches `profile.displayName` (trims, rejects blank/non-string, owner-only, `dropped` when missing or tombstoned).
- The sync engine pulls the profile stream into the local `entities` store (entity type `profile`, id = account id, `fields: { displayName }`, with `serverRevision`), and its patch phase already sends `displayName` patches, retries with the same operation id, and acknowledges them.
- `PublicLibraryService` (direct Supabase selects with explicit `visibility='public'` / `deleted_at is null` filters), `ReaderCollectionPageComponent` (`/c/:id`), `ReaderBundlePageComponent` (`/b/:id` + tabs, owner name already links to `/u/:ownerId`), `NotFoundPageComponent`, `SignInGateService`, `OwnerScopeService.refreshData()`/`refreshVersion`/`activeOwnerId`, `buildAppUrl`, and the menu.

What's missing:

- `LibraryService` has no profile read/write (`getProfile` / `updateProfile`), so the local synced `profile` entity is never read or edited from a screen.
- `PublicLibraryService` has no `getPublicProfile` and there is no `PublicProfileDetails` model.
- No `/profile` (own profile) or `/u/:userId` (reader profile) routes or components; the menu has no Profile entry.
- The reader collection page renders the owner's display name as plain text (not a link); the reader bundle page already links it.
- pgTAP does not assert the profile-page query path (live public collections/bundles scoped by `owner_id`).

## Module interface

### 1. Database — no migration; extend `supabase/tests/public_read.test.sql`

Existing policies and RPCs already satisfy the ticket: profiles are readable by any authenticated user, editable only by their owner, and unreadable by `anon`; `sync_patch_entity` already accepts `profile`/`displayName`. Add owner-scoped reader assertions (and bump `plan(...)`):

- Reader filtering `collections where owner_id = <owner>` yields only the live public collection (private and deleted excluded).
- Reader filtering `bundles where owner_id = <owner>` yields only the live public bundle.
- Reader reads a profile by id (display name); a nonexistent profile id yields no row.

`supabase/tests/profiles.test.sql` remains as-is — it already covers authenticated readability, owner-only edits, and no anonymous access.

### 2. `LibraryService` + `models/library.model.ts`

```ts
export interface Profile {
    id: string;          // auth user id = account owner id
    displayName: string;
}

export interface UpdateProfileInput { displayName: string; }

export type UpdateProfileResult =
    | { status: 'saved'; profile: Profile }
    | { status: 'invalid-name' }
    | { status: 'not-signed-in' }
    | { status: 'profile-unavailable' };
```

- `getProfile(): Promise<Profile | null>` — resolves the owner scope; guest returns `null`; reads `repository.getLive(ownerId, 'profile', ownerId)` and maps `{ id: ownerId, displayName: asString(fields['displayName']) }`. A missing local record (first sign-in before the first pull) returns `null`.
- `updateProfile(input: UpdateProfileInput): Promise<UpdateProfileResult>` — resolves the owner scope; guest returns `{ status: 'not-signed-in' }`; trims the name and returns `{ status: 'invalid-name' }` when blank; reads the live local profile record and returns `{ status: 'profile-unavailable' }` when absent; if the trimmed name equals the stored name returns `{ status: 'saved', profile }` without writing; otherwise writes one `writes.apply(ownerId, { patches: [{ entityType: 'profile', id: ownerId, field: 'displayName', value: name }] })` and returns `{ status: 'saved', profile }`.
- No gate or network logic in the service. The existing `SyncWrites` schedules `requestSync` after commit; the existing patch phase sends, retries, and acknowledges the patch. `SYNC_ENTITY_GRAPH`, repository, RPC adapter, and SQL are unchanged.

### 3. `PublicLibraryService.getPublicProfile` + `models/public-library.model.ts`

```ts
export type PublicProfileItem =
    | { kind: 'collection'; collection: Collection }
    | { kind: 'bundle'; bundle: Bundle };

export interface PublicProfileDetails {
    userId: string;
    displayName: string;
    /** Public collections and public bundles interleaved, newest first (createdAt desc, id asc). */
    items: PublicProfileItem[];
}

async getPublicProfile(userId: string): Promise<PublicProfileDetails | null>;
```

- Query 1: `profiles` select `id, display_name` `.eq('id', userId).is('deleted_at', null).maybeSingle()`. Error throws; `null` (nonexistent or tombstoned profile) returns `null` immediately with no child queries.
- Then in parallel: `collections` select `id, owner_id, name, description, bundle_id, bundle_position, created_at` `.eq('owner_id', userId).eq('visibility', 'public').is('deleted_at', null)`; `bundles` select `id, owner_id, name, description, created_at` `.eq('owner_id', userId).eq('visibility', 'public').is('deleted_at', null)`.
- Explicit filters make the owner's own `/u/:id` view public-only too (the owner select policy would otherwise return private rows). Map with the existing private `mapCollection` / `mapBundle`, skip malformed rows, merge into `items`, sort `createdAt` descending then `id` ascending (same order as the home list).
- The private `loadDisplayName` used by reader collection/bundle views is left unchanged.
- Nothing is cached; reader views stay live selects.

### 4. Routes (`app.routes.ts`, before `**`)

```ts
{ path: 'profile', component: OwnProfilePageComponent },
{ path: 'u/:userId', component: ReaderProfilePageComponent },
```

### 5. `OwnProfilePageComponent` (`components/own-profile-page/`)

```ts
type OwnProfileState =
    | { kind: 'loading' }
    | { kind: 'signed-out' }
    | { kind: 'unavailable' }
    | { kind: 'ready'; profile: Profile };
```

- Injects `SignInGateService`, `LibraryService`, `OwnerScopeService`, `DestroyRef`.
- Signals: `state`, `displayNameDraft`, `saving`, `nameError`, `saveFailure`, `savedNotice`. A generation token makes the latest load win and is invalidated on destroy.
- `open()` (constructor + Retry + Sign in button): set `loading` → `gate.ensureSignedIn('view your profile', '/profile')`: `'cancelled'` → `signed-out`; `'redirected'`/other → stop; `'signed-in'` → `loadProfile()`.
- `loadProfile()`: `getProfile()`; when `null`, `await ownerScope.refreshData()` (bounded, deduped, never rejects) then re-read once; still `null` → `unavailable`; found → `ready` and set `displayNameDraft` to the loaded name (unless the draft was already dirty on a refresh re-read).
- `save()`: guard `saving`; call `updateProfile({ displayName: displayNameDraft() })`: `saved` → update `state` and set `displayNameDraft` to the saved trimmed name, set `savedNotice = 'Display name saved.'`, clear errors; `invalid-name` → inline `nameError = 'Enter a display name.'`; `not-signed-in` → `signed-out`; `profile-unavailable` → `unavailable`; thrown error → quiet `saveFailure = 'Could not save your display name.'` with the draft kept.
- Effects: on `activeOwnerId` change (after the first value) re-run `open()`; on `refreshVersion` while `ready`, re-read `getProfile()` and update the loaded profile — the draft is only replaced when it is unchanged from the previously loaded name, so an unsaved edit is never overwritten.
- Template:
  - `loading`: `role="status"` "Loading your profile…".
  - `signed-out`: calm "Sign in to view your profile." + **Sign in** button re-running `open()`.
  - `unavailable`: quiet `role="alert"` "Could not load your profile." + **Retry**.
  - `ready`: heading "Your profile"; form with label "Display name" (`#profile-display-name`), Save button (disabled while saving), quiet inline `role="alert"` error, quiet `role="status"` saved notice; link "View public profile" `[routerLink]="['/u', profile.id]"`.

### 6. `ReaderProfilePageComponent` (`components/reader-profile-page/`)

```ts
type ReaderProfileState =
    | { kind: 'loading' }
    | { kind: 'signed-out' }
    | { kind: 'not-found' }
    | { kind: 'error' }
    | { kind: 'ready'; details: PublicProfileDetails };
```

- Mirrors `ReaderCollectionPageComponent`: `route.paramMap` subscription, generation token, `retry()`.
- `open(userId)`: set `loading` → `gate.ensureSignedIn('view this profile', `/u/${userId}`)`: `'cancelled'` → `signed-out`; `'redirected'` → stop; `'signed-in'` → `getPublicProfile(userId)`: `null` → `not-found`; throw → `error`; details → `ready`.
- Template: same loading / signed-out (message "Sign in to view this profile." + Sign in) / `<app-not-found-page>` / error + Retry presentation as the other reader pages. Ready: display name heading, then a list of `items` newest first — each an anchor to `/c/:id` (collection) or `/b/:id` (bundle) with a small kind label ("Collection" / "Bundle"), name, and optional description; an empty list shows a calm "Nothing shared publicly yet." No editing, sort/filter, row form, or export.

### 7. Owner-name links, menu, CSS

- `ReaderCollectionPageComponent`: import `RouterLink`; render `by <a class="reader-owner-link" [routerLink]="['/u', details.ownerId]">{{ details.ownerDisplayName }}</a>` inside `.reader-owner` when the display name is non-empty; copy the `.reader-owner-link` CSS from `reader-bundle-page.css` into `reader-collection-page.css`. (The bundle reader already links.)
- `AppMenuComponent`: adds a Profile row at the top of `.menu-actions`: a `<button class="menu-row" data-menu-action="profile">Profile</button>` calling `openProfile()` which closes the menu and calls `router.navigateByUrl('/profile')`. Visible to guests too; `/profile` performs the gate. `.app-menu.spec.ts`'s Router fake gains `navigateByUrl`; no RouterLink dependency added to the menu.
- `/u/:userId` and `/profile` share the reader-page card/alert/button CSS conventions; add a small `.profile-list` / `.profile-item` style set in the new component CSS.

## Outcomes

### Own profile (`/profile`)

| Situation | Result |
| --- | --- |
| Guest opens `/profile` | Gate action "view your profile" with return target `/profile`; nothing read or written |
| Guest cancels the gate | Signed-out panel with **Sign in**; page stays signed-out |
| Guest signs in (local password) | Continues in place: local profile read, editor shown |
| Guest uses Google from the gate | `'redirected'`; returns to `/profile` after OAuth and loads |
| Signed-in, local profile present | `ready`: editor prefilled with the local display name, link to `/u/<account id>` |
| Signed-in, local profile absent (first sign-in, pull pending) | Runs bounded `refreshData()`, re-reads; editor appears when the pull brought the profile |
| Local profile still absent after refresh (offline/failed) | `unavailable`: quiet alert + Retry; no editor |
| Save with changed trimmed name | One outbox patch in one local transaction, local record updated, sync scheduled; editor shows trimmed name, "Display name saved." |
| Save with unchanged name (or whitespace-only change) | No write, no outbox operation, no sync scheduled; "Display name saved." |
| Save with blank name | Inline "Enter a display name."; nothing written, draft kept |
| Save fails unexpectedly | Quiet alert, draft kept, no state change |
| Refresh brings a renamed display name from another device | Loaded profile updates; draft updates only when it had no unsaved edit |
| Signed out between load and save | Save returns `not-signed-in`; page switches to signed-out panel |
| Local profile record retired (server `dropped`) between load and save | Save returns `profile-unavailable`; page switches to unavailable + Retry |
| Sign-out while page open | Owner-change effect re-runs `open()`; signed-out panel |
| Sign back in as another account | Owner-change effect reloads that account's profile |

### Public profile (`/u/:userId`)

| Situation | Result |
| --- | --- |
| Guest opens `/u/:userId` | Gate action "view this profile", return target `/u/:userId`; Google returns there; local password continues |
| Guest cancels | Signed-out panel with **Sign in**; no Supabase read |
| Signed-in reader, existing live profile | Display name + public collections and public bundles in one list, newest first (createdAt desc, id asc); items link to `/c/:id` or `/b/:id` |
| Profile owner's own `/u/:id` | Same public-only list (explicit filters exclude the owner's private/deleted items) |
| Profile with nothing public | Display name + calm "Nothing shared publicly yet." |
| Nonexistent user id | Profile query null → `<app-not-found-page>` (same 404); no child queries |
| Tombstoned profile | Same 404 (explicit `deleted_at is null` filter) |
| Fetch throws | Quiet alert "Could not load this profile." + **Retry** re-gates and reloads |
| User id changes / route left while loading | Stale response discarded by generation token |
| Reader clicks owner name on shared collection or bundle | Navigates to `/u/:ownerId` |
| Owner renames display name and patch syncs | Next load of `/u/:id` and of any shared collection/bundle shows the new name (live selects, nothing cached); owner's own page shows the local pending name immediately |

### Database tests

| Situation | Result |
| --- | --- |
| Authenticated reader selects any profile | Rows returned (`profiles.test.sql`, existing) |
| Owner updates own display name / non-owner update | Success / no-op (`profiles.test.sql`, existing) |
| `anon` selects profiles | Permission denied (`profiles.test.sql`, existing) |
| Reader filters collections/bundles by `owner_id` | Only live public rows returned (new assertions in `public_read.test.sql`) |
| Reader selects a profile by id / nonexistent id | Row with display name / zero rows (new assertions) |

## Main path

```text
Own profile page open():
    generation = ++token; state = loading; clear errors
    outcome = await gate.ensureSignedIn('view your profile', '/profile')
    if stale: stop
    if outcome == 'cancelled': state = signed-out; stop
    if outcome != 'signed-in': stop                      # redirected
    loadProfile()

loadProfile():
    profile = await library.getProfile()                 # local live profile, id = account id
    if profile is null:
        await ownerScope.refreshData()                   # bounded; pulls profile stream
        profile = await library.getProfile()
    if stale: stop
    if profile is null: state = unavailable; stop
    state = ready(profile)
    if draft not dirty: draft = profile.displayName

save():
    if saving: stop
    saving = true; clear errors
    try: result = await library.updateProfile({ displayName: draft })
    catch: saveFailure = 'Could not save your display name.'; stop
    finally: saving = false
    match result:
        saved -> state = ready(result.profile); draft = result.profile.displayName
                 savedNotice = 'Display name saved.'
        invalid-name -> nameError = 'Enter a display name.'
        not-signed-in -> state = signed-out
        profile-unavailable -> state = unavailable

library.updateProfile(input):
    owner = await ownerScope.resolveOwnerId()
    if owner == guest: return not-signed-in
    name = input.displayName.trim()
    if name == '': return invalid-name
    record = repository.getLive(owner, 'profile', owner)
    if record is null: return profile-unavailable
    if record.fields.displayName == name: return saved({ id: owner, displayName: name })
    writes.apply(owner, patches: [{ profile, id: owner, field: 'displayName', value: name }])
        -> one IndexedDB transaction: update local profile fields + upsert outbox patch
        -> after commit: schedule requestSync (fire-and-forget)
    return saved({ id: owner, displayName: name })

Reader profile page open(userId):
    generation = ++token; state = loading
    outcome = await gate.ensureSignedIn('view this profile', `/u/${userId}`)
    if stale: stop
    if outcome == 'cancelled': state = signed-out; stop
    if outcome != 'signed-in': stop
    try details = await publicLibrary.getPublicProfile(userId)
    catch: if current -> state = error; stop
    if stale: stop
    state = details ? ready(details) : not-found
```

## Side-effect order and invariants

- `updateProfile` is outbox-first: local profile mutation and the outbox patch commit in one IndexedDB transaction; sync is scheduled only after commit, only for an account scope; invalid, no-op, guest, and `profile-unavailable` calls write nothing and never schedule sync.
- The profile record is never created client-side: the server trigger creates it at sign-up; the pull stream (`SYNC_ENTITY_GRAPH.profile.claimable === false`) brings it into the account scope with its `serverRevision`. A patch can only be sent once that record has a revision — matching the existing patch-phase rule.
- Guest claim never moves a profile; the guest scope never stores one.
- A guest can never write a profile: the page gates before `updateProfile`, and the service returns `not-signed-in` for the guest scope.
- Reader pages (`/u/:userId`, `/c/:id`, `/b/:id`) only perform direct Supabase selects under RLS; they never touch IndexedDB, the outbox, or the sync engine, and nothing about other users' profiles is cached.
- Server remains authoritative for display-name validation (trimmed, non-blank, owner-only); a dropped profile patch retires the local profile record via the existing engine rule, and the next read returns `null` → `unavailable`.
- No migration, no change to `SyncRepository`, `SyncEngine`, RPC adapter, `SYNC_ENTITY_GRAPH`, or `sync_patch_entity`.

## Internal seams

- `LibraryService`: private `mapProfile(ownerId, record)` plus `getProfile` / `updateProfile` — the only client read/write path for the owner's profile.
- `PublicLibraryService`: `getPublicProfile` plus a private `loadPublicProfileItems(userId)`; reuses existing `mapCollection` / `mapBundle` and the existing error/row helpers.
- `OwnProfilePageComponent`: private `open`, `loadProfile`, `save`, `reloadForRefresh`, and a generation counter; the refreshVersion re-read owns the "keep dirty draft" rule.
- `ReaderProfilePageComponent`: private `open` with a generation counter, mirroring `ReaderCollectionPageComponent`.
- No new DI tokens or services; existing `LibraryService`, `PublicLibraryService`, `SignInGateService`, `OwnerScopeService` and `NotFoundPageComponent` are the collaborators.

## Test seam and matrix

Highest existing seams, in order:

1. **`library.service.spec.ts`** (real `SyncRepository` over `fake-indexeddb`): `getProfile` returns null for guest / missing record / maps the pulled profile; `updateProfile` writes one patch + local fields in one transaction and schedules sync, no-op unchanged name writes nothing, blank → `invalid-name`, guest → `not-signed-in`, missing record → `profile-unavailable`.
2. **`public-library.service.spec.ts`** (fake Supabase client, existing `configure(standardHandlers(...))` helper): `getPublicProfile` queries the profile with `deleted_at is null`, collection/bundle queries with `owner_id` + `visibility='public'` + `deleted_at is null`; merges collections and bundles newest first (ties by id); empty public items; null profile returns null with no child queries; error in profile or child query throws.
3. **Rendered specs** (TestBed + fake services, existing host-component pattern):
   - new `own-profile-page.spec.ts`: gate action + `/profile` target, cancel → signed-out, ready editor prefilled, link href `/u/<id>`, missing local profile triggers `refreshData` then renders, unavailable + Retry, save changed calls `updateProfile` and shows saved, blank shows inline error and does not call, save failure keeps draft, refreshVersion updates clean draft and keeps dirty draft, sign-out switches to signed-out.
   - new `reader-profile-page.spec.ts`: gate action + `/u/:id` target, ready heading + items ordered newest first linking to `/c/:id` and `/b/:id`, empty public items message, none cancelled → signed-out, not-found renders the not-found page, error + Retry, stale response discarded.
   - `reader-collection-page.spec.ts`: owner name anchors to `/u/owner-1`.
   - `reader-bundle-page.spec.ts`: existing owner-link assertion stays green.
   - `app-menu.spec.ts`: Profile row exists, navigates to `/profile`, closes the panel (Router fake gains `navigateByUrl`).
   - `app.spec.ts`: `/profile` routes to the own-profile page and `/u/:id` to the reader profile page; existing provider mocks gain `getProfile`/`updateProfile`, `getPublicProfile`, and OwnerScope `activeOwnerId`/`refreshVersion` as needed.
4. **pgTAP**: extended `supabase/tests/public_read.test.sql` assertions listed above; `profiles.test.sql` unchanged.

Checks: `npm run typecheck`, `npx vitest run`, `npm test` (build-config), and `supabase db reset` + `supabase test db` from `C:\Projects\MyCollections`.

## Open decisions

None. Two choices assumed in the approved brief:

1. **One mixed list** of public collections and bundles on `/u/:userId`, newest first by creation time (matching the home screen), rather than two separate sections.
2. **The menu's Profile row navigates to `/profile` and the route component owns the sign-in gate** (no gate in the menu), so direct visits and the menu behave identically; the menu row stays visible to guests.
