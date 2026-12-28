# Implementation Design: Sign-in, owner scopes, and the guest claim

Source ticket: [Sign-in, owner scopes, and the guest claim](./tickets.md#sign-in-owner-scopes-and-the-guest-claim)

## Context

The app is currently guest-only: [OwnerScopeService](../../ClientApp/src/app/services/owner-scope.service.ts) always returns `'guest'`, [SyncRepository](../../ClientApp/src/app/services/sync-repository.ts) writes entities and create outbox operations under that key, and [LibraryService](../../ClientApp/src/app/services/library.service.ts) reads/writes synchronously against `activeOwnerId()`. There is no Supabase dependency, environment configuration, auth, profile schema, or sign-in UI.

This ticket introduces accounts without ever blocking a guest:

- local password auth in development, Google OAuth in production with placeholder configuration, and a bounded session restore that falls back to the usable guest scope;
- a server-side profile created from the auth identity (given name, or a generated name for password accounts);
- account-scoped local data plus sign-out isolation;
- the **guest claim**: moving all guest-local entities into the account scope as fresh creates in dependency order, merging with account data, then clearing the guest scope atomically;
- a single `SignInGateService.ensureSignedIn(action)` gate with one prompt that names the action and offers Sign in / Cancel, continuing the awaiting action after local password sign-in or carrying the requested URL through Google OAuth.

The job is to add these seams without weakening the current guarantees: the shell renders immediately, every write stays outbox-first, guest data is never lost, and account data is never visible to the guest or another account on the device.

## Module interface

### 1. Environments, dependency, and build configuration

- Add `@supabase/supabase-js` to `ClientApp/package.json`.
- New `src/environments/environment.ts` (production) and `environment.development.ts`, shaped like OurLife:

```ts
export const environment = {
    supabaseUrl: string,
    supabasePublishableKey: string,
    localPasswordSignIn: boolean,
};
```

- Development: `http://127.0.0.1:54321`, local publishable key (`sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH`), `localPasswordSignIn: true`.
- Production: placeholder Supabase URL/key (e.g. `https://placeholder.supabase.co`, `sb_publishable_placeholder`), `localPasswordSignIn: false`.
- `angular.json`:
  - development: replace `src/environments/environment.ts` with `environment.development.ts`.
  - production: replace `local-sign-in.entry.ts` with `local-sign-in.production.entry.ts`.
- `verify-build-config.mjs` adds auth-configuration assertions:
  - development bundle contains the local URL/key, `current-password`, and the local sign-in copy; excludes the production URL/key.
  - production bundle contains the placeholder URL/key and Google sign-in copy; excludes the local URL/key, `current-password`, and local sign-in copy.
  - both builds still contain no service-role/secret key.

### 2. Supabase local environment and profile foundation

New `supabase/` folder reusing OurLife's structure:

- `config.toml`: `project_id = "mycollections"`, `site_url = "http://localhost:4200/"`, `additional_redirect_urls = ["http://localhost:4200/**"]`, `enable_signup = false`.
- Migration `supabase/migrations/20261228000000_profiles.sql`:

```sql
public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    display_name text not null check (btrim(display_name) <> ''),
    created_at timestamptz not null default now()
)
```

  - Trigger function `public.handle_new_user_profile()` (security definer, fixed `search_path`), runs after insert on `auth.users`:

```sql
display_name = coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'given_name'), ''),
    'Collector ' || right(replace(new.id::text, '-', ''), 8)
)
```

    Inserts `on conflict (id) do nothing`.
  - Trigger `on_auth_user_created` on `auth.users`.
  - RLS enabled; `revoke all` from `anon, authenticated`; `grant select, update` to `authenticated`.
  - Policies: `select` for `authenticated` (`using (true)`); `update` for `authenticated` only when `id = auth.uid()` (`using`/`with check`). No client insert/delete; no `anon` access.
- `seed.sql`: two confirmed local email/password users and identities with deterministic UUIDs — `collector@mycollections.test` / `LocalCollector123!` and `reader@mycollections.test` / `LocalReader123!` — with no given name so the trigger generates their display names. No seeded collections/bundles (ticket 19 adds those).
- pgTAP `supabase/tests/profiles.test.sql`: trigger copies `given_name`; password user (no given name) gets exact generated name (`Collector <last 8 hex>`), one profile per user; authenticated can select; owner can update own `display_name`; non-owner update affects 0 rows; `anon` select is denied.
- Ticket 10 will extend `profiles` with sync metadata and the sync RPC path; this table/trigger/RLS is the ticket 9 foundation.

### 3. `AuthService` (`src/app/services/auth.service.ts`)

Adapted from OurLife:

```ts
readonly client: SupabaseClient;
readonly initialized: Signal<boolean>;
readonly user: Signal<User | null>;
restoreSession(): Promise<void>;
signInWithGoogle(returnTarget = '/'): Promise<void>; // PKCE OAuth, prompt=select_account, redirect via buildAppUrl
signInWithPassword(email: string, password: string): Promise<void>;
signOut(): Promise<void>;
```

`onAuthStateChange` updates `user` and `initialized` (including `INITIAL_SESSION`, OAuth callback, token refresh). `signInWithPassword` and `signOut` also set `user`/`initialized` from their result before resolving so callers can rely on the signal immediately. Add `src/app/utils/app-url.utils.ts` (`buildAppUrl`) copied from OurLife.

### 4. `SyncRepository.claimScope` (`src/app/services/sync-repository.ts`)

```ts
export interface GuestClaimResult { claimed: number; }

async claimScope(guestOwnerId: string, accountOwnerId: string): Promise<GuestClaimResult>;
```

- Single `readwrite` IndexedDB transaction over `entities`, `outbox`, and `cursors`.
- Claimable types in dependency order: `bundle → collection → column → entry → entry_value` (profile is never claimed).
- Reads all records; selects live guest entities of those types; orders by type dependency order, then `fields.createdAt` when present, then `id`.
- Skips any entity whose `(accountOwnerId, entityType, id)` already exists in the account scope (including tombstones — never overwrite or resurrect account records).
- For each claimed entity, writes under the account scope:
  - entity record: `serverRevision: null`, `deletedLocally: false`, cloned fields;
  - create outbox operation: fresh `operationId`, `version: 1`, `submitted: false`, `failed: false`, `createFields` snapshot, `createdAt: now`.
- After writing account creates, deletes **all** guest-scope records from `entities`, `outbox`, and `cursors` (including guest tombstones and guest outbox operations).
- Empty guest scope is a no-op returning `{ claimed: 0 }`.
- Any write failure aborts the whole transaction: guest data intact, account data untouched.

### 5. `OwnerScopeService` (`src/app/services/owner-scope.service.ts`) — extended

```ts
export const GUEST_OWNER_ID = 'guest';
export const SESSION_RESTORE_TIMEOUT_MS = 5_000;

readonly activeOwnerId: Signal<string>;      // guest initially; account id after sign-in/claim
async resolveOwnerId(): Promise<string>;     // waits for bounded auth init + pending transition/claim, then returns activeOwnerId
```

- Injects `AuthService` and `SyncRepository`.
- Constructor sets up:
  - a bounded initial-resolution timer (`SESSION_RESTORE_TIMEOUT_MS`): if auth has not initialized by then, the initial resolution settles to the guest scope so local guest data is usable;
  - an effect watching `auth.initialized()` / `auth.user()`: when auth is initialized, marks initial resolution and queues a scope transition to `user?.id ?? GUEST_OWNER_ID`.
- Scope transitions are serialized. A transition to `guest` only updates `activeOwnerId` (account data stays untouched). A transition to an account id:
  1. if already active for that account, no-op;
  2. runs `repository.claimScope(GUEST_OWNER_ID, accountId)`;
  3. only after the transaction commits, sets `activeOwnerId(accountId)`.

  On claim failure, the guest scope stays active (nothing lost); the failed transition is not cached and a later `resolveOwnerId()` / auth event retries the claim.
- `resolveOwnerId()` explicitly checks auth state too (not only the effect): if auth is initialized and the desired scope differs from `activeOwnerId`, it queues/awaits the transition itself. This makes `LibraryService` calls safe even before an effect tick, and lets `SignInGateService` know the claim has finished before continuing a gated action.
- Sign-out: auth user becomes `null` → transition sets `activeOwnerId` back to `guest`; account records remain under the account's key.
- Signing in again (same or different account) claims any new guest data into that account and switches scope.

### 6. `LibraryService` (`src/app/services/library.service.ts`)

No external method signature changes. Every method resolves its owner through a private helper:

```ts
const ownerId = await this.ownerScope.resolveOwnerId();
```

instead of `this.ownerScope.activeOwnerId()`. This guarantees reads and writes never land in the guest scope while initial session restore or a guest claim is in flight.

### 7. `SignInGateService` (`src/app/services/sign-in-gate.service.ts`)

```ts
export type SignInGateOutcome = 'signed-in' | 'cancelled' | 'redirected';
export interface SignInGateRequest { action: string; returnTarget: string; }

readonly request: Signal<SignInGateRequest | null>;
ensureSignedIn(action: string, returnTarget?: string): Promise<SignInGateOutcome>;
completeSignIn(): Promise<void>;      // after local password sign-in succeeds
startGoogleSignIn(): Promise<void>;   // production prompt's Google action
cancel(): void;
```

- `ensureSignedIn(action, returnTarget)`:
  1. `await ownerScope.resolveOwnerId()`.
  2. If active scope is an account → resolve `'signed-in'` immediately, no prompt.
  3. If guest → store one pending request `{ action, returnTarget: returnTarget ?? router.url }`; if a request is already open, join it so concurrent callers share one prompt/outcome.
- `cancel()` resolves the pending request as `'cancelled'` and clears it; no navigation, no scope/data change.
- `completeSignIn()`: awaits `ownerScope.resolveOwnerId()`; when an account scope is active, resolves the pending request as `'signed-in'` and clears it; if the claim failed/scope is still guest, rejects with an error so the prompt stays open and shows a quiet message.
- `startGoogleSignIn()`: calls `auth.signInWithGoogle(request.returnTarget)`; on success resolves the pending request as `'redirected'` and clears; on error rejects and keeps the prompt open.

### 8. Components

**`LocalSignInComponent`** — copied/adapted from OurLife (`local-sign-in.ts/html/css`, `local-sign-in.entry.ts`, `local-sign-in.production.ts/html`, `local-sign-in.production.entry.ts`). Development form posts trimmed email/password through `AuthService.signInWithPassword`, shows quiet inline errors, emits `signedIn`. Production entry is inert. Copy adapted to MyCollections.

**`SignInGatePromptComponent`** (`components/sign-in-gate-prompt/`) — rendered once in `App` template; renders an overlay dialog only when `gate.request()` is non-null:

- `role="dialog"`, `aria-modal="true"`, labelled heading **Sign in required**, body naming the action (e.g. "Sign in to {action}.").
- Development (`environment.localPasswordSignIn`): renders `<app-local-sign-in submitLabel="Sign in" (signedIn)="onSignedIn()">` plus **Cancel**.
- Production: **Sign in with Google** button calling `gate.startGoogleSignIn()`, plus **Cancel**.
- `onSignedIn()` calls `gate.completeSignIn()`; errors from completion/Google show a quiet `.sign-in-gate-error[role="alert"]` while the prompt stays open.
- Cancel and Escape call `gate.cancel()` (Escape ignored while a request is busy); Cancel leaves the page and drafts untouched.

**`AppMenuComponent`** — adds an account section above the existing **Reload app** row, following OurLife's menu conventions:

- `auth.initialized()` false → "Checking sign-in status…".
- Signed in → "Signed in as" + email/`Google account connected`, **Sign out** (calls `auth.signOut()`, closes panel on success, quiet error otherwise).
- Guest + `environment.localPasswordSignIn` → `<app-local-sign-in submitLabel="Sign in">`.
- Guest + production → **Continue with Google** calling `auth.signInWithGoogle(router.url || '/')`.
- Reload app row (`[data-menu-action="reload"]`) remains unchanged.

**Page scope reactivity** — pages add an effect on `ownerScope.activeOwnerId()`:

- `HomePageComponent` reloads items (latest load wins).
- `CollectionViewComponent` resets sort/filter, closes row form/definition modal, and reloads (same semantics as a `collectionId` change).
- `BundlePageComponent` reloads the bundle and re-resolves the active tab.
- This is what makes sign-in/sign-out visibly switch between account and guest data without navigation.

## Outcomes

| Situation | Result |
| --- | --- |
| Launch, auth settles with no session | Active scope guest; `resolveOwnerId()` returns `'guest'`; guest data visible; no splash |
| Launch, cached session restores account A | Scope stays guest until claim settles; guest entities claimed into A as ordered creates, guest scope cleared, `activeOwnerId` becomes A; `resolveOwnerId()` returns A so first reads show A's merged data |
| Launch, auth restore stalls past `SESSION_RESTORE_TIMEOUT_MS` | Initial resolution falls back to guest; guest data is usable; if auth later resolves to account A, the normal transition claims guest data and switches to A |
| Guest signs in with password (dev) | Auth user set; guest entities claimed into account as ordered creates; guest scope cleared; `activeOwnerId` becomes account; gated action continues |
| Guest signs in with empty guest scope | No claim writes (`claimed: 0`); active scope becomes account; account local data visible |
| Account has local data and guest has data | Claim adds guest entities; existing account records with the same `(type, id)` are kept (not overwritten/resurrected); both sets visible under the account |
| Claim transaction fails | Everything rolls back; guest entities/outbox remain under guest; account scope unchanged; active scope stays guest; next resolution retries claim and the error surfaces to the caller/prompt |
| Sign out | Active scope returns to guest; account's local entities/outbox remain under account key and are invisible to guest |
| Sign in again as the same account | Account-scope local data reappears; any guest data created while signed out is claimed on the way in |
| Sign in as a different account | Previous account's records remain under its own key, invisible to the new account |
| `claimScope` ordering | Account create operations exist for `bundle`, then `collection`, then `column`, then `entry`, then `entry_value` (each with fresh operation id, snapshot, unsubmitted); guest entity/outbox/cursor records are gone; no `profile` is claimed |
| `LibraryService` read/write during pending sign-in/claim | Awaits scope resolution first; operation targets the settled owner, never guest during/after a claim |
| `ensureSignedIn` while signed in | Resolves `'signed-in'` immediately; no prompt |
| `ensureSignedIn` as guest | One prompt opens naming the action; request carries the current route as `returnTarget` unless given explicitly |
| Gate prompt → Cancel / Escape | Prompt closes; resolves `'cancelled'`; nothing written; scope unchanged; user's position, open dialogs, and drafts untouched |
| Gate prompt → local sign-in valid | Auth + guest claim complete; prompt closes; `ensureSignedIn` resolves `'signed-in'`; awaiting caller continues in place |
| Gate prompt → local sign-in invalid | Local sign-in shows its inline error; prompt stays open; `ensureSignedIn` remains pending; retryable |
| Gate prompt → local sign-in succeeds but claim fails | Prompt stays open with quiet claim error; nothing lost (guest scope remains active); retry attempts claim again |
| Gate prompt → production Sign in with Google | `signInWithOAuth` starts with `redirectTo = buildAppUrl(returnTarget)`; request resolves `'redirected'`; on OAuth error the prompt stays open with a quiet error |
| Concurrent `ensureSignedIn` calls as guest | Share the single open prompt and resolve together with its outcome |
| Guest claim merge collision | Account record with same `(type, id)` wins and no duplicate create op is written |
| Empty guest scope on sign-in | Claim is a no-op; no extra outbox ops; active scope switches |
| Profile trigger: user metadata has `given_name` | Profile row created with trimmed `given_name` |
| Profile trigger: password/local account without `given_name` | Profile row created with generated `Collector <last 8 hex of user id>` |
| Authenticated reads profiles | All profiles selectable; owner can update only own `display_name`; non-owner update changes 0 rows; `anon` select denied |

## Main path

```text
launch / scope resolution:

    activeOwnerId = 'guest'
    start bounded timer SESSION_RESTORE_TIMEOUT_MS
    auth initialises from persisted session (no blocking network round trip)
    effect(auth.initialized, auth.user):
        if not initialized: return
        markInitialResolved()
        if user is present: queue transition(user.id)
        else: queue transition(guest)

    timer fires before auth initialises:
        markInitialResolved()              # guest scope usable now
        # auth may still settle later; effect then queues a transition

    resolveOwnerId():
        await initialResolved              # auth settled or timeout fallback
        await pendingTransition(desired)   # serialized queue; includes claim
        return activeOwnerId()

    transition(target):
        if target == guest:
            activeOwnerId = guest; return
        if activeOwnerId == target: return
        await repository.claimScope('guest', target)   # atomic transaction
        activeOwnerId = target


repository.claimScope(guest, account):
    transaction(entities, outbox, cursors) readwrite:
        read all records
        claimable = live guest entities of [bundle, collection, column, entry, entry_value]
        sort claimable by type order, fields.createdAt, id
        existingAccountKeys = keys of all account entity records (live + tombstones)
        for entity in claimable:
            if existingAccountKeys contains (account, type, id): continue
            put account entity record (serverRevision null, deletedLocally false, fields copy)
            put account create outbox op (new operationId, version 1, submitted false, failed false,
                                          createFields copy, createdAt now)
        delete every guest record from entities, outbox, cursors
        return { claimed: number written }
    # commit or full rollback


sign-in gate:

    ensureSignedIn(action, returnTarget?):
        owner = await ownerScope.resolveOwnerId()
        if owner != guest: return 'signed-in'
        if a request is already open: return its pending outcome
        request = { action, returnTarget: returnTarget ?? router.url }
        return new Promise(resolved by cancel / completeSignIn / startGoogleSignIn)

    cancel():
        resolve pending request 'cancelled'; clear request

    local sign-in succeeds (LocalSignInComponent -> signedIn):
        completeSignIn():
            await ownerScope.resolveOwnerId()     # waits for auth + claim transition
            if activeOwnerId != guest: resolve pending 'signed-in'; clear request
            else: reject with claim/sign-in failure (prompt stays open, shows error)

    production prompt -> startGoogleSignIn():
        await auth.signInWithGoogle(request.returnTarget)
        resolve pending 'redirected'; clear request
        (on error: reject; request stays open with quiet error)


sign out:
    await auth.signOut()          # Supabase session cleared; auth.user -> null
    effect -> transition(guest)   # activeOwnerId = 'guest'; account records untouched


menu sign-in:
    local dev form -> auth.signInWithPassword -> auth.user signal set
    production button -> auth.signInWithGoogle(router.url || '/')
    ownerScope effect / next library call runs transition + claim
```

## Side-effect order and invariants

- **Claim is atomic.** Account entity puts, account create outbox puts, and guest scope clearing happen in one IndexedDB transaction. A failure leaves guest data completely intact and account data unchanged.
- **Claim before scope switch.** `activeOwnerId` is never set to an account until its claim transaction commits. `LibraryService` awaits `resolveOwnerId()`, so no read/write can run against an unresolved or half-switched scope.
- **Dependency order.** Claimed create operations are written in `bundle → collection → column → entry → entry_value` order; each has a fresh operation id and `createFields` snapshot so the later sync engine can send it exactly like a new create. Guest outbox ops are discarded (guest never submits).
- **Merge, never clobber account data.** Existing account records (including tombstones) with the same key are kept; claimed records are added alongside them. No profiles are claimed.
- **Guest clearing is complete.** Once committed, no guest entity, outbox, or cursor records remain for any claimed/guest record; sign-out therefore returns a clean guest scope.
- **Sign-out isolation.** Sign-out only changes the active scope; account records and outbox stay under the account key. Guest and other accounts cannot read them because every repository read filters by owner id and the claim never moves account data.
- **Bounded startup.** Shell mounts immediately; auth initialization never blocks the UI indefinitely. Worst case, after `SESSION_RESTORE_TIMEOUT_MS` the guest scope is used; a late session resolution still claims/switches normally.
- **Transitions are serialized.** Auth changes cannot interleave claim transactions; a failed transition does not poison the queue and is retried on the next resolution/auth event.
- **Gate cancel is inert.** Cancel only resolves the pending promise and clears the prompt; it writes nothing, navigates nowhere, and does not touch scope or page state.
- **Local sign-in continuation waits.** `completeSignIn` does not resolve until auth and the claim transition have settled, so the gated action always runs in the account scope.
- **Google continuation is URL-carried.** OAuth redirect target is built from the requested route via `buildAppUrl`, including base href, so the user returns to the gated route.
- **Profile creation is server-side.** A trigger on `auth.users` insert creates the profile once; client code never inserts profiles. Local/app secrets stay out of the bundle; only the publishable key is shipped.
- **Environment/bundle boundary.** Production build compiles only placeholder Supabase config and Google sign-in; local credentials, local password form, and local copy are absent from production output (verified by `verify-build-config.mjs`).

## Internal seams

- **`AuthService`** — sole Supabase auth wrapper; sets signals for password sign-in/sign-out and listens for OAuth/initial-session events.
- **`OwnerScopeService`** — owns `activeOwnerId`, bounded initial resolution, serialized scope transitions, and delegation of the actual data move to `SyncRepository.claimScope`. Exposes the promise-based resolution used by both `LibraryService` and `SignInGateService`.
- **`SyncRepository.claimScope`** — owns the single claim transaction, entity ordering, merge rule, and guest clearing.
- **`LibraryService` owner helper** — one private place that awaits scope resolution; all methods use it.
- **`SignInGateService`** — owns the one-prompt request lifecycle and outcome resolution; contains no DOM.
- **`SignInGatePromptComponent`** — presentation and sign-in surface for the gate (local form vs Google button, error display, Cancel/Escape).
- **`LocalSignInComponent` + production entry** — shared local password form; build replacement keeps it out of production.
- **`AppMenuComponent` account section** — signed-in identity/sign-out, guest local form vs Google button, existing Reload app untouched.
- **Page scope effects** — home, collection view, and bundle page re-read when `activeOwnerId` changes.
- **Supabase profile trigger + RLS** — database-level creation and access rules, covered by pgTAP.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `SyncRepository` with `fake-indexeddb` | extend `src/app/services/sync-repository.spec.ts` | `claimScope` claims bundles → collections → columns → entries → cell values as creates with fresh op ids/snapshots; clears guest entities/outbox/cursors; preserves account records and skips same-key collisions; empty guest returns 0; aborted transaction leaves guest intact and account unchanged |
| `OwnerScopeService` (fake `AuthService`, real repository + `fake-indexeddb`, fake timers) | new `src/app/services/owner-scope.service.spec.ts` | starts guest; restored session claims and switches; timeout fallback resolves guest then late auth switches; sign-in switches scope after claim; sign-out returns guest while account data stays invisible; switching accounts isolates data; claim failure keeps guest and retries; `resolveOwnerId` waits for pending transition; `activeOwnerId` signal updates |
| `LibraryService` (real repository + fake-indexeddb, fake `AuthService`) | extend `src/app/services/library.service.spec.ts` | existing tests updated for auth fake; reads/writes resolve scope before owner lookup; guest cannot see account records; account A cannot see account B records; claimed guest collections appear under account; sign-out hides account records from guest |
| `SignInGateService` (fake auth/scope/router) | new `src/app/services/sign-in-gate.service.spec.ts` | already-signed-in immediate `'signed-in'`; guest opens request naming action + current route; cancel resolves `'cancelled'` with no scope/data change; `completeSignIn` awaits scope/claim then resolves `'signed-in'` and clears; claim/auth failure rejects and keeps request; `startGoogleSignIn` passes return target and resolves `'redirected'`; concurrent calls share one prompt/outcome |
| `SignInGatePromptComponent` rendered (fake/real gate, fake auth, environment flag toggled) | new `src/app/components/sign-in-gate-prompt/sign-in-gate-prompt.spec.ts` | dialog absent without request; guest prompt names action; dev shows local email/password form with Sign in + Cancel; Cancel/Escape resolves cancelled and closes; valid local submit completes sign-in and closes; local error keeps prompt open; claim error shows quiet alert; prod shows Google button and calls gate; dialog ARIA/labels |
| `AppMenuComponent` rendered | new `src/app/components/app-menu/app-menu.spec.ts` | guest dev shows local form (no Google button); guest prod shows Continue with Google and calls auth with current route; signed-in shows email + Sign out calls auth and closes; auth errors quiet; Reload app still works (existing `app.spec.ts` coverage kept) |
| `App` rendered | extend `src/app/app.spec.ts` | shell/menu/prompt host render with fake auth/gate; no gate dialog when idle; existing reload/Escape/outside-click/not-found tests stay green |
| Page scope reactivity | extend `home-page.spec.ts`, `collection-page.spec.ts`, `bundle-page.spec.ts` (and `print-view.spec.ts` if it injects `LibraryService` directly) | fake `OwnerScopeService` providers; home reloads when `activeOwnerId` changes; collection view resets view state/closes forms and reloads; bundle page reloads/relocates tab |
| Build configurations | extend `ClientApp/verify-build-config.mjs` | development includes local URL/key + local password copy; production includes placeholder URL/key + Google copy and excludes local URL/key/password copy; no secret keys |
| Database profiles | new `supabase/tests/profiles.test.sql` | trigger from `given_name`; generated name when missing; one profile per user; authenticated select; owner update own; non-owner update no rows; anon denied |
| Project checks | `ClientApp/` + `supabase/` | `npm run typecheck`, `npx vitest run`, `npm test`; `npx --yes supabase db reset` + `npx --yes supabase test db` |

Note: jsdom cannot exercise real Supabase OAuth/network; the Supabase client is faked at `AuthService`, and database rules are proven by pgTAP. Real local password sign-in and claim are validated in the ticket 19 browser smoke walkthrough.

## Resolved decisions

Confirmed 2026-12-28:

1. **Local Supabase scope in this ticket:** create `supabase/` with `config.toml`, the profiles migration/trigger/RLS, two seeded local users (`collector@mycollections.test` / `reader@mycollections.test`), and the pgTAP profiles test now; seeded collections/bundles stay for ticket 19.
2. **Generated display name format:** `Collector <last 8 hex characters of the auth user id>` (deterministic, distinct even for seeded UUIDs sharing a prefix).
3. **Session restore bound:** `SESSION_RESTORE_TIMEOUT_MS = 5_000`; until auth settles or the bound fires, pages show their existing quiet loading state (shell/header/menu mount immediately); timeout falls back to guest scope.
4. **Gate prompt local UI:** development shows the local email/password form directly inside the "Sign in required" prompt with a **Sign in** submit and **Cancel**; production shows **Sign in with Google** and **Cancel**. Google OAuth errors keep the prompt open with a quiet error.

No blocking decision remains.
