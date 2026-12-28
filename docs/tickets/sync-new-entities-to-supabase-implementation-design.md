# Implementation Design: Sync new entities to Supabase

Source ticket: [Sync new entities to Supabase](./tickets.md#sync-new-entities-to-supabase)

## Context

The local-first app already writes every change as an IndexedDB entity plus an outbox operation under an owner scope (`guest` or an account id), and the guest claim enqueues account-scope create operations in `bundle → collection → column → entry → entry_value` order. Cell ids are already deterministic via `cellValueId(entryId, columnId)`. Nothing yet leaves the device: the `supabase/` project only has `profiles` (trigger + RLS + pgTAP), and there is no sync schema, RPC, RPC adapter seam, or engine.

This ticket adds the **generic sync schema and create path** for the six entity types (`bundle`, `collection`, `column`, `entry`, `entry_value`, `profile`), `sync_create_entity`, an injectable RPC adapter seam with a Supabase implementation and a test fake, and a sync engine that pushes create operations in dependency order, retries with the same operation id, handles `dropped`/idempotent acknowledgments, and records acknowledgments locally. Patches, deletes, pull/merge, refresh orchestration, limits, and public-read RLS are later tickets.

## Module interface

### 1. Database migrations

**`supabase/migrations/20261228010000_sync_schema.sql`**

Extend the existing `profiles` table (preserve ticket 9 trigger and RLS):

```sql
alter table public.profiles
  add column server_revision bigint not null default 0 check (server_revision >= 0),
  add column deleted_at timestamptz;
```

Create five owner-scoped entity tables sharing `id uuid primary key` (client/entity id), `owner_id uuid not null references auth.users(id) on delete cascade`, `created_at timestamptz not null`, `deleted_at timestamptz`, `server_revision bigint not null default 0 check (server_revision >= 0)`:

- `bundles`: `name` (nonblank check), `description`, `visibility` (`private` | `public`), `created_at` (client-supplied).
- `collections`: `name`, `description`, `visibility`, `bundle_id uuid references bundles(id) on delete set null`, `bundle_position integer` (check: `bundle_id is not null or bundle_position is null`), `created_at`.
- `columns`: `collection_id uuid not null references collections(id) on delete cascade`, `label` (nonblank), `data_type` in `text|number|decimal|enum|date|bool`, `position integer check (position >= 1)`, `enum_values jsonb` (for `enum`: non-null JSON array; otherwise null), `created_at`.
- `entries`: `collection_id uuid not null references collections(id) on delete cascade`, `created_at`.
- `entry_values`: `collection_id`, `entry_id references entries(id) on delete cascade`, `column_id references columns(id) on delete cascade`, `value jsonb` (nullable JSON scalar), `created_at timestamptz not null default now()` (server-set; no client `createdAt` field for cells).

Supporting tables:

```sql
public.sync_streams (
    owner_id uuid not null references auth.users(id) on delete cascade,
    entity_type text not null check (entity_type in
        ('bundle','collection','column','entry','entry_value','profile')),
    high_water_revision bigint not null default 0,
    minimum_valid_revision bigint not null default 0,
    primary key (owner_id, entity_type)
)

public.sync_create_operations (
    owner_id uuid not null references auth.users(id) on delete cascade,
    entity_type text not null check (entity_type in (...same six...)),
    operation_id uuid not null,
    payload_hash text not null,
    entity_id uuid not null,
    created_at timestamptz not null default now(),
    primary key (owner_id, entity_type, operation_id)
)
```

`owner_id` is the auth user id, so the create-operation log keys by `(owner_id, entity_type, operation_id)`; there is no separate acting-user column.

Add indexes on `(owner_id, server_revision)` for each entity table (future pull streams).

RLS and grants:

- Enable RLS on `bundles`, `collections`, `columns`, `entries`, `entry_values`, `sync_streams`, `sync_create_operations`.
- Entity tables: `revoke all` from `anon, authenticated`; `grant select` to `authenticated`; select policy `using (owner_id = auth.uid())`. No direct insert/update/delete grants — all writes go through the security-definer RPCs.
- `sync_streams` and `sync_create_operations`: `revoke all` from `anon, authenticated` (plumbing only).
- `profiles` keeps its ticket 9 policies (authenticated select all, owner update) unchanged.

**`supabase/migrations/20261228020000_sync_create_entity.sql`**

Internal helpers (security definer, fixed `search_path`, revoked from `public, anon, authenticated`):

- `sync_require_owner(p_owner_id uuid)` — raises `owner unavailable` unless `auth.uid()` is non-null and equal to `p_owner_id`; inserts missing `sync_streams` rows for all six entity types for that owner (`on conflict do nothing`).
- `sync_next_revision(p_owner_id uuid, p_entity_type text) returns bigint` — takes `pg_advisory_xact_lock(hashtextextended(owner || ':' || entity_type, 0))`, increments `sync_streams.high_water_revision`, returns it.
- `sync_validate_cell_value(p_data_type text, p_enum_values jsonb, p_value jsonb) returns jsonb` — returns the normalized cell value or raises `invalid cell value`:
  - JSON `null` → `null` (empty cell);
  - `text` → JSON string, trimmed; blank → `null`;
  - `number` → JSON number, whole, safe-integer range;
  - `decimal` → JSON number, finite, `scale <= 6`;
  - `date` → JSON string `^\d{4}-\d{2}-\d{2}$` that casts to a real `date`;
  - `enum` → JSON string matching an `id` in the stored column's `enum_values`;
  - `bool` → JSON boolean.

Public RPC:

```sql
public.sync_create_entity(
    p_owner_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_operation_id uuid,
    p_fields jsonb
) returns jsonb
```

- Security definer, `search_path = pg_catalog, extensions, pg_temp`; `revoke execute` from `public, anon`; `grant execute` to `authenticated`.
- `p_fields` keys use the **same camelCase domain field names as the local entity `fields`** (e.g. `bundleId`, `bundlePosition`, `createdAt`, `dataType`, `enumValues`, `entryId`, `columnId`, `displayName`); SQL columns stay snake_case, so the adapter passes `createFields`/patch field names straight through with no client mapping.
- Required/optional fields:
  - `bundle`: `name` (required, trimmed nonblank), `description` (optional/nullable string, blank → null), `visibility` (`private`|`public`), `createdAt` (required valid ISO timestamp, clamped to server `now()` when future).
  - `collection`: `name`, `visibility`, `createdAt` as above; `description` optional; `bundleId` optional nullable uuid; `bundlePosition` optional nullable integer ≥ 1.
  - `column`: `collectionId` uuid, `label` trimmed nonblank, `dataType` one of six, `position` integer ≥ 1, `createdAt`; `enumValues` required array of `{id,label}` with trimmed unique nonblank ids and nonblank labels for `enum`, absent/null otherwise.
  - `entry`: `collectionId`, `createdAt`.
  - `entry_value`: `collectionId`, `entryId`, `columnId`, `value` (validated via `sync_validate_cell_value` against the stored live column).
  - `profile`: `entity_id` must equal `p_owner_id`; `displayName` trimmed nonblank. `created_at` stays the trigger's value.
- Reject unknown keys, wrong JSON types, missing required fields, malformed ids/timestamps with `invalid create fields` / `invalid cell value` (P0001); nothing written.

Response envelope (camelCase fields matching local fields; adapter normalizes `createdAt` to ISO UTC):

```json
{
  "status": "created | updated | idempotent | dropped",
  "entity_type": "collection",
  "entity_id": "<uuid>",
  "server_revision": 1,
  "fields": { "...canonical fields..." }
}
```

For `dropped`, `server_revision` and `fields` are null; no row, receipt, or revision is written.

### 2. Client RPC seam (`src/app/services/sync-rpc.ts`)

```ts
export type SyncCreateStatus = 'created' | 'updated' | 'idempotent' | 'dropped';

export interface SyncCreateRequest {
    ownerId: string;
    entityType: SyncEntityType;
    entityId: string;
    operationId: string;
    fields: Record<string, unknown>;
}

export interface SyncCreateResult {
    status: SyncCreateStatus;
    entityType: SyncEntityType;
    entityId: string;
    serverRevision: number | null; // null only when dropped
    fields: Record<string, unknown> | null; // null only when dropped
}

export interface SyncRpcAdapter {
    create(request: SyncCreateRequest): Promise<SyncCreateResult>;
}

export const SYNC_RPC = new InjectionToken<SyncRpcAdapter>('SYNC_RPC', {
    providedIn: 'root',
    factory: () => inject(SupabaseSyncRpcAdapter),
});
```

- `SupabaseSyncRpcAdapter`: injects `AuthService`; calls `client.rpc('sync_create_entity', { p_owner_id, p_entity_type, p_entity_id, p_operation_id, p_fields })`; throws the Supabase error; parses/validates the response envelope (status, entity type, entity id, revision required except for `dropped`, `deleted_at` ignored in this ticket) and normalizes `fields.createdAt` to canonical ISO UTC.
- `FakeSyncRpcAdapter` (`sync-rpc.fake.ts`): records every `SyncCreateRequest`, delegates to a configurable handler; default returns `{ status: 'created', entityType, entityId, serverRevision: 1, fields: { ...fields } }`.

### 3. `SyncRepository` additions (`src/app/services/sync-repository.ts`)

```ts
async markCreateSubmitted(ownerId: string, operationKey: string): Promise<boolean>;
async markOperationFailed(ownerId: string, operationKey: string): Promise<void>;
async acknowledgeCreate(
    ownerId: string,
    entityType: SyncEntityType,
    entityId: string,
    result: SyncCreateResult,
): Promise<void>;
async retireEntity(
    ownerId: string,
    entityType: SyncEntityType,
    entityId: string,
): Promise<void>;
```

- `markCreateSubmitted`: in one transaction, if the operation still exists for the owner, set `submitted: true, failed: false`; returns whether it existed.
- `markOperationFailed`: set `failed: true` on the existing operation.
- `acknowledgeCreate`: one transaction over `entities` + `outbox`:
  - accepted (`created`/`updated`/`idempotent`): remove the create operation; update the entity `serverRevision = max(current ?? 0, result.serverRevision)`; merge `result.fields` into `entity.fields` for fields that do **not** have a pending patch outbox operation (pending local patches are preserved).
  - `dropped`: remove the entity record and all outbox operations for that entity.
- `retireEntity`: remove the entity record and all outbox operations for it (used for dropped responses and orphaned child creates).

### 4. `SyncEngine` (`src/app/services/sync-engine.ts`)

```ts
@Injectable({ providedIn: 'root' })
export class SyncEngine {
    requestSync(ownerId: string): Promise<void>;
}
```

- Guest owner: resolves immediately; never calls the adapter.
- Per-owner coalescing: one active round per owner; calls during an active round share a single queued follow-up round.
- A round processes only outbox operations with `kind === 'create'`; patch/delete handling remains for later tickets.
- Create ordering:
  - Phase 1 — `profile` creates, independently (no dependency gating), ordered by `createdAt`, then key.
  - Phase 2 — hierarchy creates by level: `bundle` → `collection` → `column` and `entry` (same level) → `entry_value`; within a level by operation `createdAt`, then key.
- Per create, before calling the adapter:
  - Load the live entity (`getLive`); if none, retire the orphan operation and continue.
  - Check dependencies:
    - `column` / `entry` need a live, acknowledged collection (`collectionId` exists live and `serverRevision !== null`).
    - `entry_value` needs a live, acknowledged collection, entry, and column.
    - `collection` with a non-null `bundleId`: if the bundle exists live but is not yet acknowledged → defer; otherwise ready (a missing/deleted bundle membership is left for the server to drop).
    - **Parent missing/deleted locally** → retire the create locally (remove entity and its outbox operations), mirroring the server's reference drop. **Parent live but unacknowledged** → defer (leave pending, do not mark failed).
  - `markCreateSubmitted(ownerId, operation.key)`; if false, skip (operation already retired/changed).
  - Build the request from the operation's `createFields` snapshot (fallback `entity.fields`) and the original `operation.operationId`, so a retry after an uncertain response sends the identical payload with the same operation id.
  - `await rpc.create(request)`:
    - on throw: `markOperationFailed`, continue with other eligible creates;
    - verify response `entityType`/`entityId` match the request, then `acknowledgeCreate`.
- `requestSync` resolves after the round; per-operation RPC/validation failures are recorded via `failed`, not thrown. Unexpected storage errors reject; fire-and-forget callers catch them.

### 5. Sync triggers and scope constant

- Move `GUEST_OWNER_ID` to `models/sync.model.ts` and re-export it from `owner-scope.service.ts` (existing imports unchanged) so the engine and scope service do not import each other.
- `LibraryService`: inject `SyncEngine`; every successful write for a non-guest owner calls a private `notifyWritten(ownerId)` → `void syncEngine.requestSync(ownerId).catch(() => undefined)`. Public methods and results unchanged.
- `OwnerScopeService`: inject `SyncEngine`; after a successful transition to an account scope (claim transaction committed, `activeOwnerId` set), fire `void syncEngine.requestSync(accountId).catch(() => undefined)` without awaiting it. Guest transitions do not trigger. Scope resolution remains non-blocking on network.

## Outcomes

| Situation | Result |
| --- | --- |
| Valid new entity create via `sync_create_entity` | Row inserted with `owner_id = auth.uid()`, `deleted_at = null`, revision = next `high_water_revision` for `(owner, entity_type)`; receipt stored; response `status: 'created'` with canonical fields |
| Same operation id + identical payload retried | Response `status: 'idempotent'` with the originally stored entity state and revision; no new row, receipt, or revision |
| Same operation id + changed fields or entity id | Error `operation id reused with changed payload` (P0001); nothing changed |
| Create over an existing **live** id of the same owner (new operation id) | Last-write-wins update of fields; next revision assigned; new receipt stored; response `status: 'updated'` |
| Create over an existing **tombstoned** id (same owner) | Response `status: 'dropped'`; no resurrection, no revision, no receipt |
| Create id belongs to another owner | Error `entity unavailable` (P0001); nothing changed or leaked |
| Caller is `anon` / `p_owner_id != auth.uid()` | `anon`: permission denied (42501); authenticated mismatch: `owner unavailable` |
| Invalid entity type, missing operation/entity id, malformed/unknown/missing/blank fields, bad visibility/type/position/enumValues/createdAt | Error (P0001); nothing written |
| Collection create whose `bundleId` names a missing/deleted/foreign bundle | Collection created (or updated) with `bundleId: null, bundlePosition: null`; response fields reflect the dropped membership |
| Column/entry create whose `collectionId` names a missing/deleted/foreign collection | Response `status: 'dropped'`; no row, receipt, or revision |
| Cell create whose collection, entry, or column is missing/deleted/foreign or belongs to another collection | Response `status: 'dropped'`; no row, receipt, or revision |
| Cell create value valid for stored column definition | Normalized value stored (trimmed text, integer, ≤6-place decimal, real `YYYY-MM-DD`, enum id in current `enumValues`, boolean, or JSON null for empty) |
| Cell create value invalid for stored column type/enum membership | Error `invalid cell value` (P0001); nothing written |
| Profile create with `entityId = auth.uid()` and valid `displayName` | Trigger-created profile updated with `displayName`, new revision, `status: 'updated'` (or inserted if absent) |
| Profile create with `entityId != auth.uid()` | Error; nothing written |
| Revision assignment across types/owners | Each `(owner_id, entity_type)` stream increments independently; idempotent and dropped responses do not consume revisions |
| Owner selects own entity rows | Visible through RLS; other owners' rows invisible; direct table inserts/updates/deletes denied; `sync_streams`/`sync_create_operations` direct access denied |
| Engine round for an account owner with mixed-order creates | Adapter receives `profile` independently, then `bundle → collection → column/entry → entry_value`; each request carries owner, entity type, entity id, original operation id, and `createFields` snapshot |
| Parent create fails (network/RPC error) | Parent operation marked `failed` (`submitted: true`), remains in outbox; dependent child creates are deferred unsent; other independent creates still attempted |
| Next round after a parent failure | Failed parent retried with the **same operation id** and original `createFields` snapshot; on success, deferred children are sent |
| Server returns `created` / `updated` / `idempotent` | Local entity keeps its client id, gets `serverRevision`, canonical fields merged except pending-patch fields, create operation removed |
| Server returns `dropped` | Local entity and all its outbox operations removed (retired); not retried; dependent creates then retire locally when their parent is found missing |
| Child create whose required parent is missing/deleted locally | Local create retired without calling the adapter |
| Child create whose parent exists live but is unacknowledged | Deferred (left pending, not failed); retried in a later round |
| Engine `requestSync('guest')` | Resolves immediately; no RPC calls; guest outbox untouched |
| Overlapping `requestSync` calls for one owner | One active round plus one coalesced follow-up round |
| Account write from `LibraryService` / successful guest claim switching to account | `requestSync(ownerId)` is scheduled fire-and-forget; the write or sign-in result does not wait on the network |
| Cell create sent for an entry/column pair | Request entity id equals the deterministic `cellValueId(entryId, columnId)` already stored by `LibraryService`; the engine never regenerates or remaps it |
| RPC adapter malformed/error response | Adapter throws; engine treats it as a failed create (operation marked failed, retryable with the same operation id) |

## Main path

```text
server sync_create_entity(owner, type, entityId, operationId, fields):
    sync_require_owner(owner)                    # auth.uid() == owner; ensure streams rows
    validate type, ids, operationId, fields is object
    lock stream (owner, type)                    # advisory xact lock
    payloadHash = sha256(owner + ':' + type + ':' + entityId + ':' + fields)

    if receipt (owner, type, operationId) exists:
        if payloadHash != stored hash: raise 'operation id reused with changed payload'
        return idempotent status with current stored entity row

    validate fields for type (and cell value against stored column if entry_value)
    if a required parent is missing/deleted/foreign:
        return dropped                            # no write, no receipt, no revision

    existing = query row by entityId in the entity's table
    if existing exists and existing.owner_id != owner:
        raise 'entity unavailable'
    if existing exists and existing.deleted_at is not null:
        return dropped                            # deletes win, no resurrection

    normalize reference-dropped fields (collection bundle -> null when bundle unavailable)
    revision = sync_next_revision(owner, type)
    if existing live:
        update row with validated fields, revision, deleted_at = null
        status = 'updated'
    else:
        insert row with owner, entityId, validated fields, revision
        status = 'created'
    insert receipt (owner, type, operationId, payloadHash, entityId)
    return status, entity row fields, revision
```

```text
client SyncEngine.requestSync(ownerId):
    if ownerId is guest: return
    serialize per owner (join active round or queue one follow-up)

    operations = listOutbox(ownerId) where kind == 'create'
    ordered = profile creates (by createdAt, key)
           + hierarchy creates by level [bundle, collection, column|entry, entry_value]
                              then createdAt, key

    for operation in ordered:
        entity = getLive(ownerId, operation.entityType, operation.entityId)
        if entity is null:
            retireEntity(ownerId, operation.entityType, operation.entityId)
            continue

        dependency = checkCreateDependencies(ownerId, operation.entityType, entity.fields)
        if dependency == 'missing':           # parent absent/tombstoned locally
            retireEntity(ownerId, operation.entityType, operation.entityId)
            continue
        if dependency == 'unacknowledged':    # parent exists but serverRevision is null
            continue

        if not markCreateSubmitted(ownerId, operation.key): continue

        request = {
            ownerId,
            entityType: operation.entityType,
            entityId: operation.entityId,
            operationId: operation.operationId,
            fields: operation.createFields ?? entity.fields,
        }

        try:
            result = await rpc.create(request)
            assert result.entityType/entityId match request
            acknowledgeCreate(ownerId, operation.entityType, operation.entityId, result)
        catch error:
            markOperationFailed(ownerId, operation.key)
            continue
```

## Side-effect order and invariants

- **Outbox-first local writes stay untouched.** Every local write still commits the entity and its outbox operation in one IndexedDB transaction before any read; the engine only reacts after commit.
- **Submitted before external call, ack after.** `markCreateSubmitted` commits before `rpc.create`; a lost response leaves the operation pending with the same `operationId` and `createFields` snapshot, so the retry is byte-identical and the server returns `idempotent`.
- **Server write is atomic under the stream lock.** Receipt lookup, validation/reference check, revision increment, insert/update, and receipt insert happen in one function call/transaction; a validation error or dropped outcome writes nothing and consumes no revision.
- **Idempotency key includes entity id and canonical fields.** The same operation id with a changed payload or entity id is rejected; the same operation id with the same payload returns the stored entity state with no side effects.
- **Revisions are per `(owner, entity_type)`.** The advisory lock serializes each stream; `sync_next_revision` is called only for actual inserts/updates.
- **Deletes win over creates.** A create over a tombstoned id, or referencing a deleted/missing parent, returns `dropped`; no row is resurrected or inserted.
- **Ownership is enforced twice.** `sync_require_owner` requires `p_owner_id = auth.uid()`; RLS restricts direct owner reads by `owner_id = auth.uid()`; table writes are revoked from client roles; a cross-owner id collision is rejected rather than touched or returned.
- **Dependency gating protects children.** The client never sends a child create while its required parent create is unacknowledged, so the server's reference drops are reserved for truly missing/deleted targets rather than normal ordering or failed parent creates.
- **Retirement is complete.** A dropped create or missing-parent retirement removes the entity record and all its outbox operations in one transaction; dependent creates then retire through the same missing-parent rule.
- **Ack merges without clobbering local edits.** Canonical server fields overwrite local fields on create acknowledgment except fields with pending local patch operations; the entity id remains the client-generated id (cells deterministic `cellValueId(entryId, columnId)`).
- **Sync never blocks local UX.** Triggers fire-and-forget; `resolveOwnerId`, library writes, sign-in, and scope switching never await the network. Guest scopes never invoke the adapter.
- **Scope of this ticket.** Patch and delete outbox operations are left untouched by the engine; pull/merge, refresh triggers, and limit enforcement belong to later tickets.

## Internal seams

- **SQL helpers**: `sync_require_owner` (auth + stream bootstrap), `sync_next_revision` (per-stream lock/counter), `sync_validate_cell_value` (column-definition value validation, reusable by the patch ticket), plus private per-type field validation and response building inside `20261228020000_sync_create_entity.sql`.
- **`SupabaseSyncRpcAdapter`**: the only place that calls `client.rpc(...)` and parses the response envelope; no field-name mapping beyond `createdAt` normalization.
- **`FakeSyncRpcAdapter`**: reusable test double implementing the seam.
- **`SyncEngine` internal phases**: owner round coalescing, dependency status (`ready` | `unacknowledged` | `missing`), create ordering, per-operation send/retry/ack — no persistence or Supabase details.
- **`SyncRepository` internal transaction methods**: `markCreateSubmitted`, `markOperationFailed`, `acknowledgeCreate`, `retireEntity` — own all ack/retire atomicity and pending-patch preservation.
- **`LibraryService.notifyWritten(ownerId)`**: the single private place that schedules a sync after an account-scope write.
- **`OwnerScopeService` transition hook**: one fire-and-forget `requestSync(accountId)` after a committed claim/scope switch.
- No new DI tokens beyond `SYNC_RPC`; no new ports without a variation need.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Database schema + RLS (pgTAP, new `supabase/tests/sync_schema.test.sql`) | local Supabase | all six entity tables + sync streams/create operations exist with expected columns/checks; owner can select own rows only through RLS; authenticated direct insert/update/delete denied; anon select/RPC denied; plumbing tables inaccessible to client roles; profiles retains ticket 9 behaviour |
| `sync_create_entity` (pgTAP, new `supabase/tests/sync_create.test.sql`) | local Supabase | valid creates for all six types; field validation errors; cell value validation for every type and enum membership; bundle reference drop; deleted/missing collection child drop; deleted/missing entry/column cell drop; create over live id updates; create over tombstoned id drops; cross-owner id rejected; idempotent retry; payload-hash reuse rejection; revision assignment and independence per owner/type; idempotent/dropped do not consume revisions; profile create updates trigger row; `p_owner_id != auth.uid()` rejected; anon denied |
| `SyncRepository` (Vitest + `fake-indexeddb`) | extend `src/app/services/sync-repository.spec.ts` | `markCreateSubmitted` sets submitted/clears failed and returns false when absent; `markOperationFailed` retains operation; `acknowledgeCreate` adds revision/merges canonical fields/preserves pending patch fields/removes create op; dropped acknowledgment removes entity and all outbox ops; `retireEntity` removes entity and ops atomically |
| `SyncRpcAdapter` (Vitest, fake `AuthService.client.rpc`) | new `src/app/services/sync-rpc.spec.ts` | Supabase adapter calls `sync_create_entity` with `p_owner_id/p_entity_type/p_entity_id/p_operation_id/p_fields`; parses created/updated/idempotent/dropped; normalizes `createdAt`; throws on Supabase error and malformed/missing response fields |
| `SyncEngine` (Vitest + `fake-indexeddb` + `FakeSyncRpcAdapter`) | new `src/app/services/sync-engine.spec.ts` | guest no-op; dependency ordering (bundle → collection → column/entry → entry_value, profile independent); unsorted outbox; parent failure defers children and retries parent with same operation id and snapshot; child not sent while parent unacknowledged; missing parent retires create; dropped response retires entity/ops; idempotent acknowledgment removes op once and records revision; canonical field merge preserves pending patch; cell create request carries deterministic `cellValueId`; overlapping `requestSync` coalesces; per-operation failure marks failed and allows later retry; malformed/mismatched response treated as failure |
| `LibraryService` / `OwnerScopeService` integration | extend `library.service.spec.ts`, `owner-scope.service.spec.ts` | provide fake `SyncEngine`/`SYNC_RPC`; account-scope write triggers `requestSync(ownerId)` after commit; guest write and read never trigger; successful claim/transition to account triggers one `requestSync(accountId)` after commit; failed claim does not trigger; existing isolation/claim assertions stay green |
| Project checks | `ClientApp/` + `supabase/` | `npm run typecheck`, `npx vitest run`, `npm test`; `npx --yes supabase db reset` + `npx --yes supabase test db` |

Note: jsdom cannot reach a real local Supabase; engine behaviour is proven through the fake RPC seam, database behaviour through pgTAP, and real end-to-end sync will be exercised in the ticket 19 browser smoke walkthrough.

## Resolved decisions

Confirmed 2026-12-28:

1. **RPC payload field names:** `p_fields` keys use camelCase domain names (`bundleId`, `createdAt`, `dataType`, `enumValues`, `entryId`, `columnId`, `displayName`) while SQL columns stay snake_case, avoiding adapter field mapping.
2. **Create-operation log key:** `sync_create_operations` is keyed by `(owner_id, entity_type, operation_id)` rather than keeping a redundant `user_id` column, since owner is always the auth user.
3. **`createdAt` handling:** required on bundle/collection/column/entry creates; invalid/missing rejected; future timestamps clamped to server `now()` (matching OurLife).
4. **Sync triggers in this ticket:** the engine is scheduled after account-scope library writes and after a committed claim/scope switch; broader startup/foreground/connectivity refresh orchestration stays for the Refresh data ticket.
5. **Profiles:** extend the existing profiles table with `server_revision`/`deleted_at` and retain the ticket 9 trigger/RLS; a profile create targets `entityId = auth.uid()` and converges as an update over the trigger-created row.

No blocking decision remains.
