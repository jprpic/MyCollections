# Implementation Design: Limits from the single config table

Source ticket: [Limits from the single config table](./tickets.md#limits-from-the-single-config-table)

## Context

The four caps — entries per collection, columns per collection, collections per bundle, bundles per user — are named in the spec and ADR 0003 but exist nowhere yet:

- No `app_limits` table, seed, or RLS grant; `sync_create_entity` and `sync_patch_entity` insert/update rows without counting anything.
- `LibraryService` writes entries, columns, bundles, and bundle membership with no local pre-check, and its create result types have no blocked outcome.
- Components only map validation/`not-found` failures to messages; none can show "you hit a limit" with the configured number.
- There is no client-side limits cache, so no number can be shown without duplicating it in client code.

This ticket adds the config table as the single source of truth, enforces it in the database functions that create limited entities (plus the one patch that joins a bundle), and adds a cached, fail-open client check that blocks the four actions with a message built from the cached values.

## Module interface

### 1. Database — `supabase/migrations/20261228050000_app_limits.sql`

```sql
create table public.app_limits (
    key text primary key,
    value integer not null check (value > 0) -- positivity guard only; no cap lives in a constraint
);

insert into public.app_limits (key, value) values
    ('max_entries_per_collection', 10000),
    ('max_columns_per_collection', 10),
    ('max_collections_per_bundle', 10),
    ('max_bundles_per_user', 10);
```

- RLS enabled; `revoke all ... from anon, authenticated`; `grant select on public.app_limits to anon, authenticated`; one `for select to anon, authenticated using (true)` policy; no insert/update/delete grant or policy.
- New internal helper (security definer, execute revoked from public/anon/authenticated):
  ```sql
  public.sync_require_below_limit(p_key text, p_current_count bigint) returns void
  ```
  Reads `value` from `public.app_limits` by key. Missing row → raises `P0001` `limit not configured: <key>` (server fails closed). If `p_current_count < value` → returns. Otherwise raises `P0001` with a message built from the table value:
  - `collection entry limit reached: <value> entries per collection`
  - `collection column limit reached: <value> columns per collection`
  - `bundle collection limit reached: <value> collections per bundle`
  - `bundle limit reached: <value> bundles per user`
- `create or replace` of `sync_create_entity` and `sync_patch_entity`: identical validation/receipt/reference behaviour, with limit checks inserted after the existing entity-owner/tombstone checks and before `sync_next_revision`/writes. Counts are owner-scoped, `deleted_at is null`, and exclude `p_entity_id` (so create-over-existing-live-id as an update never self-blocks):
  - `bundle` create → live bundles of owner vs `max_bundles_per_user`.
  - `collection` create with a live `bundleId` → live collections in that bundle vs `max_collections_per_bundle` (runs only after the missing/deleted-bundle reference drop has nulled `v_bundle_id`).
  - `column` create → live columns of collection vs `max_columns_per_collection`.
  - `entry` create → live entries of collection vs `max_entries_per_collection`.
  - `sync_patch_entity` on `collection.bundleId` resolving to a live bundle → live collections in that bundle excluding self vs `max_collections_per_bundle`.
  - `entry_value`, `profile`, and all other patch fields: no limit.

### 2. Pure helper — `src/app/utils/limits.utils.ts` (new)

```ts
export type LimitKey =
    | 'max_entries_per_collection'
    | 'max_columns_per_collection'
    | 'max_collections_per_bundle'
    | 'max_bundles_per_user';

export const LIMIT_KEYS: readonly LimitKey[];

/** Cached values; a missing key is not enforced (fail-open). */
export type AppLimits = Partial<Record<LimitKey, number>>;

export interface AppLimitRow { key: string; value: unknown; }
export interface LimitReachedDetails { limit: LimitKey; max: number; }

/** Keeps known keys with positive safe-integer values; ignores unknown/malformed rows. */
export function parseAppLimits(rows: readonly AppLimitRow[]): AppLimits;

/** Returns details when currentCount >= max; null when there is room or the key is not cached. */
export function checkLimit(
    limit: LimitKey,
    currentCount: number,
    limits: AppLimits,
): LimitReachedDetails | null;

/** Message naming the limit and interpolating the configured maximum. */
export function limitReachedMessage(limit: LimitKey, max: number): string;
```

Message copy (all interpolate `max`, no numbers in code):

- entries: `A collection can have at most ${max} entries.`
- columns: `A collection can have at most ${max} columns.`
- collections per bundle: `A bundle can have at most ${max} collections.`
- bundles per user: `You can have at most ${max} bundles.`

### 3. Limits source adapter — `src/app/services/limits-source.ts` + `limits-source.fake.ts` (new)

Mirrors the `SYNC_RPC` seam:

```ts
export interface LimitsSource { readLimits(): Promise<AppLimitRow[]>; }

export const APP_LIMITS_SOURCE = new InjectionToken<LimitsSource>('APP_LIMITS_SOURCE', {
    providedIn: 'root',
    factory: () => inject(SupabaseLimitsSource),
});

export class SupabaseLimitsSource implements LimitsSource {
    // inject(AuthService); auth.client.from('app_limits').select('key, value')
    // non-2xx/supabase error throws; no session required (anon-readable)
}

export class FakeLimitsSource implements LimitsSource {
    rows: AppLimitRow[];
    handler: (() => Promise<AppLimitRow[]> | AppLimitRow[]) | null;
    requests: number;
}
```

### 4. Limits cache — `src/app/services/limits.service.ts` (new)

```ts
@Injectable({ providedIn: 'root' })
export class LimitsService {
    readonly limits: Signal<AppLimits>; // {} until a read succeeds
    initialize(): Promise<void>;        // shared promise started in constructor; never rejects
}
```

- `initialize()` runs once: read cached rows from `SyncRepository.readAppLimits()`, parse and set `limits` when any known key parsed; then `source.readLimits()`, parse, replace `limits` with the parsed result (even if partial/empty — a successful read is authoritative), persist the parsed rows via `SyncRepository.saveAppLimits`, swallowing persistence errors. A source failure leaves the cached/memory values untouched (so no cache → `{}` → fail-open).
- Fire-and-forget from the constructor, so startup is never blocked and every test can `await limitsService.initialize()` for deterministic readiness.
- Global, not owner-scoped: the table holds no user data and works for guest and account alike.

### 5. `SyncRepository` — `src/app/services/sync-repository.ts`

- Add store `limits` (DB version `1 → 2`, `createObjectStore('limits', { keyPath: 'key' })` when missing) and `SyncStoreRecords` entry for it. No existing stored shapes change.
- Two new methods through the existing transaction runner:
  ```ts
  readAppLimits(): Promise<AppLimitRow[] | null>; // key 'app_limits'
  saveAppLimits(rows: readonly AppLimitRow[]): Promise<void>;
  ```

### 6. Result types — `src/app/models/library.model.ts`

```ts
export interface LimitReachedResult {
    status: 'limit-reached';
    limit: LimitKey;
    max: number;
}
```

Add `| LimitReachedResult` to `CreateBundleResult`, `CreateCollectionResult`, `CreateColumnResult`, `CreateEntryResult`, and `AddCollectionToBundleResult`.

### 7. `LibraryService` — `src/app/services/library.service.ts`

Injects `LimitsService`; reads `limitsService.limits()` at the moment of each check. Checks happen **after** existing validation/existence checks and **before** any `writes.*` call; when a key is not cached the check is skipped (fail-open, no extra count read). Counts use `readLive(ownerId, …)` (live local records only):

| Method | Counted set | Key |
| --- | --- | --- |
| `createEntry` (after empty-cell refusal) | live entries with `collectionId` | `max_entries_per_collection` |
| `createColumn` (after label/type/enum validation) | live columns with `collectionId` | `max_columns_per_collection` |
| `createCollection` (after name/bundle checks) | preset columns vs column cap; when `bundleId` set, live members of bundle | `max_columns_per_collection`; `max_collections_per_bundle` |
| `addCollectionToBundle` (after bundle/collection/already-member checks) | live members of bundle | `max_collections_per_bundle` |
| `createBundle` (after name validation, when limit cached) | live bundles of owner | `max_bundles_per_user` |

Returns `{ status: 'limit-reached', ...blocked }` with no repository write and no sync scheduling. All other methods unchanged.

### 8. Component outcome handling (no new components/CSS)

- **`CollectionViewComponent.saveEntry`**: on `createEntry` result `limit-reached` → `formError.set(limitReachedMessage(...))`, release `formBusy`, keep row form open with draft (existing `[errorMessage]` alert). No list refresh.
- **`CollectionDefinitionModalComponent.saveColumn`**: limit → set `errorMessage` to the message, stay on the column form, no `changed` emit. `runBusy` callback may return `boolean | string`, where a string is a custom failure message (existing callers unchanged).
- **`BundleSettingsComponent`**: `createCollectionInBundle` and `addExisting` return the limit message as a custom failure string via `runBusy`; new-collection view keeps its embedded form open and shows it as `submitError`; pick view shows `.settings-error`; no `changed` emit.
- **`HomePageComponent`**: `createBundle` handles `limit-reached` (and treats any non-`created` status as a failure) by setting `createError` to the message and keeping the bundle form open without navigating. `createCollection` gains the same limit branch before its generic failure branch.

## Outcomes

### Client pre-checks

| Situation | Result |
| --- | --- |
| Limits not cached yet (first read in flight, or fetch failed with no cache) | Write proceeds locally (fail-open); database still decides on sync |
| Cached max present and counted live items < max | Action proceeds exactly as before |
| Add entry when live entries ≥ max | `{status:'limit-reached', limit:'max_entries_per_collection', max}`; no entry/cell/outbox write; row form stays open, draft intact, alert names max entries |
| Add column when live columns ≥ max | limit-reached (`max_columns_per_collection`); no column/cell/outbox write; column form stays open, alert names max columns; no `changed` |
| Create collection from a preset whose columns exceed cached column max | limit-reached (`max_columns_per_collection`); nothing written; create form shows column message |
| Create a new collection inside a bundle whose live members ≥ max | limit-reached (`max_collections_per_bundle`); nothing written; embedded create form stays open with message |
| Add an existing standalone collection to a bundle whose live members ≥ max | limit-reached (`max_collections_per_bundle`); no patches/outbox; settings shows message, membership unchanged |
| Create bundle when owner's live bundles ≥ max | limit-reached (`max_bundles_per_user`); no bundle/outbox; create form stays open with message |
| Unrelated writes (standalone create, rename, description, edits, deletes, reorder, enum edits, cleanup patches) | Unaffected by limits |
| Tombstoned/deleted local rows | Never counted |
| One key cached, another missing | Cached key enforced; missing key fails open |
| Cached values change (new seed + app reload; or fake source in tests) | Threshold and displayed number change with no code change |

### Database enforcement

| Situation | Result |
| --- | --- |
| Bundle create at/over owner's bundle cap | `P0001` `bundle limit reached: N bundles per user`; no row, no revision, no operation receipt |
| Collection create with `bundleId` at/over bundle's member cap | `P0001` `bundle collection limit reached: N collections per bundle` |
| Patch `collection.bundleId` into a full bundle | same rejection; collection unchanged |
| Column create at/over collection's column cap | `P0001` `collection column limit reached: N columns per collection` |
| Entry create at/over collection's entry cap | `P0001` `collection entry limit reached: N entries per collection` |
| Create over an existing live id at cap (LWW update path) | Allowed; self excluded from the count |
| Create whose required parent is missing/deleted | Existing `dropped` response; limit check not reached |
| Tombstoned rows (entries, columns, collections, bundles) | Not counted |
| Identical idempotent retry | Existing `idempotent` receipt response; no second limit check |
| `app_limits` row changed | Next create/patch compares against and reports the new value |
| `app_limits` row missing | `P0001` `limit not configured: <key>` (server fails closed) |
| `anon` or `authenticated` SELECT `app_limits` | Allowed; insert/update/delete denied |
| Client stale/asynchronous over-cap write reaches the server | Rejected as above; sync engine marks the operation failed and keeps it for retry (existing behaviour) — no new client error parsing |

## Main path

```text
LimitsService.initialize (started in constructor, never rejects):
    try: cached = await repository.readAppLimits()
         parsed = parseAppLimits(cached ?? [])
         if cached: limitsSignal = parsed
    try: rows = await source.readLimits()
         parsed = parseAppLimits(rows)
         limitsSignal = parsed
         await repository.saveAppLimits(rowsFor(parsed))   # ignore save failure
    on source error: keep current limitsSignal (possibly {})
```

```text
LibraryService.createEntry(collectionId, values):
    owner = await ownerScope.resolveOwnerId()
    collection = getLive(collectionId); if none -> collection-not-found
    columns = live columns of collection; normalized = normalizeValues(...)
    if normalized empty -> empty
    blocked = checkEntryLimit(owner, collectionId)       # only reads entries if key cached
    if blocked != null -> return { status: 'limit-reached', ...blocked }   # no writes
    ...build entry + cells...; await writes.create(owner, creates)

CollectionView.saveEntry(values):
    ... call library.createEntry(...)
    if result.status == 'limit-reached':
        formError = limitReachedMessage(result.limit, result.max)
        formBusy = false; return                              # form + draft stay open

sync_create_entity(owner, type, id, op, fields):
    ... existing validation, reference drops, idempotency, existing-owner/tombstone checks ...
    case type:
        bundle     -> count live bundles(owner) excluding id;      requireBelowLimit('max_bundles_per_user', count)
        collection -> if live bundleId: count live members(bundle) excluding id;
                                                   requireBelowLimit('max_collections_per_bundle', count)
        column     -> count live columns(collection) excluding id;  requireBelowLimit('max_columns_per_collection', count)
        entry      -> count live entries(collection) excluding id;  requireBelowLimit('max_entries_per_collection', count)
    ... next revision, insert/update, operation receipt ...
```

## Side-effect order and invariants

- **Server check before any write.** Limit checks run after every existing validation/reference/idempotency check and before `sync_next_revision`; a rejection leaves no row, no revision bump, and no operation receipt (the raised exception aborts the RPC transaction).
- **Only live, owner-scoped rows count, target id excluded.** Tombstones never consume capacity; create-over-live-id updates never self-block; a patch that leaves membership unchanged still succeeds at cap.
- **Errors use `P0001` with the table value interpolated.** No limit number appears in a constraint, a SQL literal, or client code — only in the seeded `app_limits` rows (and in tests that assert the seed or mutate it under a transaction).
- **Client checks are read-only and precede writes.** A blocked action makes zero repository calls, emits no `changed`/`loaded`, keeps the form open with its draft, and always releases its busy flag.
- **Client cache is fail-open and non-blocking.** Startup never waits on the network; only values parsed from `app_limits` (cache or successful fetch) enforce a limit; missing/malformed keys are ignored individually; a failed fetch never clears a good cache.
- **Persistence order in the cache.** Cached IndexedDB rows are applied first (offline start), a successful network read replaces them and is saved best-effort; cache write failure never alters the in-memory values.
- **Server stays authoritative.** A stale or racing client write is rejected by the database and follows the existing failed-operation/retry path; no new sync protocol status is added.
- **`CONTEXT.md` unchanged.** The **Limit** glossary entry already states the business rule correctly.

## Internal seams

- `limits.utils.ts` owns parsing, the fail-open check rule, and all blocked-action wording.
- `sync_require_below_limit` in SQL owns the key→message mapping and reading `app_limits`; the four call sites only count rows.
- `APP_LIMITS_SOURCE` + `SupabaseLimitsSource` / `FakeLimitsSource` is the only new seam to Supabase (a config-table select, not an RPC).
- `LimitsService` owns startup loading, validation, caching, and signal state; no other service knows about IndexedDB caching.
- `SyncRepository` gains only the fourth store and two cache accessors through its single transaction runner.
- `LibraryService` gets one private count/check path per limited method (or small private helpers), keeping all enforcement inside the write API.
- Existing `runBusy` in the definition modal and bundle settings accepts an optional custom failure string instead of another callback shape; components keep using their existing error regions.
- No new DI token beyond `APP_LIMITS_SOURCE`; no new components, routes, or CSS files.

## Test seam and matrix

| Spec | Scenarios |
| --- | --- |
| `limits.utils.spec.ts` (new) | `parseAppLimits` accepts the four keys with positive integers, ignores unknown/malformed/empty rows; `checkLimit` returns null below cap and when key missing (fail-open), details at/above cap; `limitReachedMessage` for all four keys interpolates arbitrary values (two different maxes, proving no hardcoded number) |
| `limits.service.spec.ts` (new, `fake-indexeddb` + `FakeLimitsSource`) | First init loads cache then overwrites with source rows and persists them; cache used when source fails; no cache + source failure leaves `{}`; malformed rows ignored; `initialize()` is shared/idempotent; limits work with no auth session (guest) |
| `library.service.spec.ts` | With cached limits: `createEntry`, `createColumn`, `createCollection` (bundle and preset-column cases), `addCollectionToBundle`, and `createBundle` each return `limit-reached` at the cap with the cached max and write **no** entity/outbox record; same actions allowed one below the cap; fail-open before initialization completes; changing the source values changes threshold and `max`; other writes unaffected |
| `collection-page.spec.ts` (rendered) | Save entry with `createEntry` returning `limit-reached` (e.g. max 2) → row form stays open with draft, alert shows the entries message containing `2`, entry list unchanged |
| `collection-definition-modal.spec.ts` (rendered) | Add column with `createColumn` returning `limit-reached` (e.g. max 3) → column form stays open, alert shows the columns message containing `3`, no `changed` emitted |
| `bundle-settings.spec.ts` (rendered) | Add existing at member cap → pick view alert shows the collections-per-bundle message, no `changed`; create-in-bundle at cap → embedded create form shows message, stays in new-collection view, no `changed` |
| `home-page.spec.ts` (rendered) | Create bundle at cap → bundle form stays open, `submitError` shows the bundles message containing the max, no navigation |
| `supabase/tests/app_limits.test.sql` (new pgTAP) | Table/seed exist; `anon` and `authenticated` can select, cannot write; each lowered seeded limit allows at cap-1 and rejects at cap with the exact message using the table value (entries, columns, bundle collections via create and via patch `bundleId`, bundles); create-over-live-id at cap succeeds; tombstones don't count; missing key raises `limit not configured`; existing `sync_create`/`sync_patch_delete`/`sync_pull`/`sync_schema` tests remain green |

Also run from `ClientApp`: `npm run typecheck`, `npx vitest run`, plus `npx supabase db reset` and `npx supabase test db` from `MyCollections`.

## Open decisions

None blocking. Four chosen defaults, taken as approved:

1. **A dedicated `LimitsService` owns the cache** (plus `APP_LIMITS_SOURCE`) rather than growing `OwnerScopeService`; `LibraryService` already injects both services, and keeping the cache separate makes startup, fail-open, and tests self-contained.
2. **The database also enforces `max_collections_per_bundle` on `sync_patch_entity`'s `collection.bundleId`.** The ticket says "every create", but adding an existing collection to a bundle is a patch; without this the cap is bypassable.
3. **Server fails closed on a missing `app_limits` row** (`limit not configured: <key>`), while the client fails open on a missing cached key. Both sides stay unable to invent a number.
4. **Creating a collection from a preset also pre-checks the column cap.** With the seeded limits (10 columns) this never fires, but it stops a locally over-cap collection if the column cap is configured below the preset's column count, with the same blocked message and no partial write.
