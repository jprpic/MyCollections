# Implementation Design: Pull remote changes into the local store

Source ticket: [Pull remote changes into the local store](./tickets.md#pull-remote-changes-into-the-local-store)

## Context

Creates, patches, and deletes already travel client → server, but nothing ever comes back: the `cursors` IndexedDB store is unused, and a second device's changes never appear. This ticket adds the read side of the protocol: two SQL pull functions over the existing `sync_streams` revisions, pull support on the `SYNC_RPC` seam, a single-transaction merge in `SyncRepository`, and a `SyncEngine.pull(ownerId)` path that pulls each entity type and falls back to a snapshot on an expired cursor. Refresh orchestration (timeout, dedupe, foreground/connectivity triggers, `refreshVersion`, unsynced marker) stays for the next ticket.

## Module interface

### 1. Database migration — `supabase/migrations/20261228040000_sync_pull.sql`

Internal helper (security definer, fixed `search_path`, revoked from `public, anon, authenticated`):

```sql
public.sync_pull_rows(
    p_owner_id uuid,
    p_entity_type text,
    p_after_revision bigint   -- null = snapshot (live rows only); non-null = delta (revision > after, tombstones included)
) returns jsonb
```

Returns a JSON array of entities in the pull shape:

```json
{
  "entity_type": "collection",
  "entity_id": "<uuid>",
  "server_revision": 12,
  "deleted_at": null,
  "fields": { "...camelCase canonical fields..." }
}
```

- Delta rows: `server_revision > p_after_revision`, ordered by `server_revision, id`; tombstones are included with `deleted_at` set and `fields: null`.
- Snapshot rows: `deleted_at is null`, ordered by `id`; `deleted_at: null`; `fields` populated.
- Field projections match `sync_entity_response` exactly (same camelCase keys per type: bundle `name/description/visibility/createdAt`, collection `…/bundleId/bundlePosition`, column `collectionId/label/dataType/position/enumValues/createdAt`, entry `collectionId/createdAt`, entry_value `collectionId/entryId/columnId/value`, profile `displayName`). Profile rows come from `public.profiles` by `id = p_owner_id`; all other tables filter `owner_id = p_owner_id`.

Public RPCs (security definer, `search_path = pg_catalog, pg_temp`, `revoke execute` from `public, anon`, `grant execute` to `authenticated`):

```sql
public.sync_pull_delta(p_owner_id uuid, p_entity_type text, p_after_revision bigint) returns jsonb
public.sync_pull_snapshot(p_owner_id uuid, p_entity_type text) returns jsonb
```

Envelope:

```json
{
  "status": "ok | cursor_expired",
  "entity_type": "...",
  "entities": [ ... ],
  "high_water_revision": 12
}
```

- Both: `sync_require_owner(p_owner_id)`; validate entity type in the six; take the same per-`(owner, entity_type)` advisory xact lock as the write RPCs; read `high_water_revision`/`minimum_valid_revision` from `sync_streams` `for update` (missing stream row → `invalid entity type`).
- `sync_pull_delta`: `p_after_revision` must be non-null and `>= 0` else `invalid revision cursor`; when `p_after_revision < minimum_valid_revision` **or** `p_after_revision > high_water_revision` return `cursor_expired` with `entities: []` and the stream's high water; otherwise `ok` with `sync_pull_rows(owner, type, p_after_revision)`.
- `sync_pull_snapshot`: always `ok` with `sync_pull_rows(owner, type, null)` and the stream's high water. No writes, no receipts, no revisions consumed.

### 2. Client RPC seam — `src/app/services/sync-rpc.ts`

```ts
export interface SyncPullDeltaRequest {
    ownerId: string;
    entityType: SyncEntityType;
    afterRevision: number;
}

export interface SyncPullSnapshotRequest {
    ownerId: string;
    entityType: SyncEntityType;
}

export interface SyncRemoteEntity {
    entityType: SyncEntityType;
    entityId: string;
    serverRevision: number;
    deletedAt: string | null;              // ISO UTC; null for a live row
    fields: Record<string, unknown> | null; // null only when deletedAt is non-null
}

export type SyncPullStatus = 'ok' | 'cursor_expired';

export interface SyncPullResult {
    status: SyncPullStatus;
    entityType: SyncEntityType;
    entities: SyncRemoteEntity[];
    highWaterRevision: number;
}

export interface SyncRpcAdapter {
    create(...): Promise<SyncCreateResult>;
    patch(...): Promise<SyncPatchResult>;
    delete(...): Promise<SyncDeleteResult>;
    pullDelta(request: SyncPullDeltaRequest): Promise<SyncPullResult>;
    pullSnapshot(request: SyncPullSnapshotRequest): Promise<SyncPullResult>;
}
```

- `SupabaseSyncRpcAdapter`: `pullDelta` calls `sync_pull_delta` (`p_owner_id`, `p_entity_type`, `p_after_revision`), `pullSnapshot` calls `sync_pull_snapshot` (`p_owner_id`, `p_entity_type`). A shared `parsePullResponse` validates the envelope (status `ok|cursor_expired`, matching `entity_type`, entities array, each entity's type matches the stream, `server_revision` a non-negative integer, `deleted_at` null or ISO normalized to UTC, live entities have object `fields` normalized via the existing `normalizeFields` for `createdAt`, tombstones have `fields: null`, `high_water_revision` a non-negative integer).
- `FakeSyncRpcAdapter`: adds `pullDeltaRequests` / `pullSnapshotRequests` and `pullDeltaHandler` / `pullSnapshotHandler`. Defaults: delta `{ status: 'ok', entityType, entities: [], highWaterRevision: afterRevision }`; snapshot `{ status: 'ok', entityType, entities: [], highWaterRevision: 0 }`.

### 3. `SyncRepository` — `src/app/services/sync-repository.ts`

```ts
getCursor(ownerId: string, entityType: SyncEntityType): Promise<number>;

applyPull(
    ownerId: string,
    entityType: SyncEntityType,
    entities: readonly SyncRemoteEntity[],
    highWaterRevision: number,
    replaceSnapshot: boolean,
): Promise<void>;
```

- Cursor record in the existing `cursors` store: `{ key: JSON.stringify([ownerId, entityType]), ownerId, entityType, revision }`. `getCursor` returns `revision` or `0`; the existing `claimScope` guest-cursor cleanup already works because `ownerId` is a field.
- `applyPull` runs through the existing private `runTransaction` over `entities`, `outbox`, `cursors`, loading the outbox once into per-entity lookups (pending patch field sets and operations-to-delete), so the whole merge plus cursor advance commits or aborts atomically.

### 4. `SyncEngine` — `src/app/services/sync-engine.ts`

```ts
pull(ownerId: string): Promise<void>;
```

- Guest owner resolves immediately (no adapter calls, no cursor writes).
- Iterates every entity type in `SYNC_ENTITY_GRAPH` order (`profile → bundle → collection → column → entry → entry_value`), pulling each stream independently; a stream that throws is collected and the remaining streams still run, then `pull` rejects (the single error, or an `AggregateError` when several failed).
- Per stream: read cursor → `rpc.pullDelta` → assert the result matches the stream → if `cursor_expired`, call `rpc.pullSnapshot`, assert it, and `applyPull(..., true)`; otherwise reject a delta whose `highWaterRevision` is below the cursor, then `applyPull(..., false)`. Cursor advance lives inside `applyPull`, so a failed/aborted merge never advances it.

## Outcomes

### Server

| Situation | Result |
| --- | --- |
| Delta with `minimum_valid_revision <= after_revision <= high_water_revision` | `ok`; rows owned by caller with `server_revision > after_revision` in `(server_revision, id)` order; live rows carry fields, tombstones carry `deleted_at` and `fields: null`; `high_water_revision` of the stream |
| Delta with `after_revision < minimum_valid_revision` | `cursor_expired`, `entities: []`, current `high_water_revision` |
| Delta with `after_revision > high_water_revision` (future cursor) | `cursor_expired`, `entities: []`, current `high_water_revision` |
| Delta with `after_revision` equal to high water / no newer rows | `ok`, `entities: []`, high water unchanged |
| Snapshot | `ok`; every live row for the owner and type ordered by id, `deleted_at: null`, full fields, current `high_water_revision`; tombstones omitted |
| Profile stream | Snapshot returns the caller's live profile row (even at revision 0); delta returns it once its `server_revision > after_revision` |
| Another owner's rows exist | Never returned (queries filter `owner_id = caller`; profile by `id = caller`) |
| Invalid entity type / null or negative `after_revision` (delta) | Error `invalid entity type` / `invalid revision cursor`; nothing read out |
| Caller mismatch (`p_owner_id != auth.uid()`) | Error `owner unavailable` |
| `anon` | Permission denied (execute not granted) |
| Valid pull | No row written, no receipt, no revision consumed |

### Client pull and merge

| Situation | Result |
| --- | --- |
| Guest owner calls `pull` | Resolves; no adapter call, no cursor change |
| Account owner, delta `ok` with changes | Entities merged and cursor written to `highWaterRevision` in one transaction |
| Second pull with no remote changes | Delta sent with `afterRevision` = stored cursor, returns empty, nothing changes locally |
| Delta `cursor_expired` | Snapshot fetched for that stream, merged with snapshot reconciliation (`replaceSnapshot = true`), cursor set to snapshot high water |
| Delta `highWaterRevision < cursor` | Stream rejected with an error; no merge, cursor unchanged |
| Malformed or mismatched pull response | Adapter/validator throws; no merge, cursor unchanged |
| One stream RPC fails, others succeed | Other streams still merged and advanced; `pull` rejects once at the end |
| Remote live entity not present locally | Local record created with remote fields, remote revision, `deletedLocally: false` |
| Remote live entity present locally | Remote fields merged except fields with a pending local patch operation; `serverRevision = max(local, remote)`; pending patches untouched |
| Remote live entity present locally with a pending local delete (`deletedLocally`) | Local tombstone and delete operation kept; remote fields ignored (delete wins) |
| Remote live entity present locally with `serverRevision > remote.serverRevision` | Local record left untouched (stale remote read must not overwrite an acknowledged newer state) |
| Remote tombstone, local record exists (any state, including pending create/patch) | Local record and **all** its outbox operations removed; nothing retried |
| Remote tombstone, no local record | Nothing to do; cursor still advances |
| Snapshot omits a local acknowledged live record (`serverRevision !== null`, not `deletedLocally`) | Local record and its outbox operations removed |
| Snapshot omits a local pending create (`serverRevision === null`) | Kept (create not yet on server) |
| Snapshot omits a local pending delete (`deletedLocally`) | Kept until the delete operation settles |
| Pending local patch on field F and remote change to F | Local value kept; remote value for other fields still applied |

## Main path

```text
server sync_pull_delta(owner, type, after):
    sync_require_owner(owner)
    validate type in six; after not null and >= 0
    advisory lock (owner, type)
    (highWater, minimumValid) = sync_streams row for update (missing -> invalid entity type)
    if after < minimumValid or after > highWater:
        return { status: 'cursor_expired', entity_type: type, entities: [], high_water_revision: highWater }
    return { status: 'ok', entity_type: type, entities: sync_pull_rows(owner, type, after), high_water_revision: highWater }

server sync_pull_snapshot(owner, type):
    sync_require_owner(owner)
    validate type in six
    advisory lock (owner, type)
    highWater = sync_streams row for update (missing -> invalid entity type)
    return { status: 'ok', entity_type: type, entities: sync_pull_rows(owner, type, null), high_water_revision: highWater }

client SyncEngine.pull(ownerId):
    if ownerId == guest: return
    failures = []
    for type in SYNC_ENTITY_GRAPH order:
        try: pullStream(ownerId, type) catch error: failures.push(error)
    if failures not empty: throw single error or AggregateError

pullStream(ownerId, type):
    cursor = repository.getCursor(ownerId, type)
    delta = rpc.pullDelta({ ownerId, entityType: type, afterRevision: cursor })
    assertPullResult(type, delta, allowExpired = true)
    if delta.status == 'cursor_expired':
        snapshot = rpc.pullSnapshot({ ownerId, entityType: type })
        assertPullResult(type, snapshot, allowExpired = false)
        repository.applyPull(ownerId, type, snapshot.entities, snapshot.highWaterRevision, replaceSnapshot = true)
        return
    if delta.highWaterRevision < cursor: throw 'cursor older than committed revision'
    repository.applyPull(ownerId, type, delta.entities, delta.highWaterRevision, replaceSnapshot = false)

repository.applyPull(ownerId, type, remote, highWater, replaceSnapshot):   # one transaction
    build outbox index by entity from outbox store
    if replaceSnapshot:
        liveRemoteIds = { e.entityId where e.deletedAt == null }
        for local in entities where owner == ownerId and type == type:
            if local.serverRevision != null and not local.deletedLocally and local.id not in liveRemoteIds:
                delete local record and its outbox operations
    for each remote entity:
        local = entities[ownerId, type, remote.entityId]
        if remote.deletedAt != null:
            if local exists: delete local record and all its outbox operations
            continue
        if local exists and local.deletedLocally: continue
        if local exists and local.serverRevision != null and local.serverRevision > remote.serverRevision: continue
        pendingFields = patch fields for this entity in outbox
        fields = clone(local?.fields ?? {})
        for (field, value) of remote.fields:
            if field not in pendingFields: fields[field] = value
        put record { owner, type, id, serverRevision: max(local?.serverRevision ?? 0, remote.serverRevision),
                      deletedLocally: false, fields }
    put cursor { key: [ownerId, type], ownerId, entityType: type, revision: highWater }
```

## Side-effect order and invariants

- **Reads only on the server.** Pull never writes rows or receipts and consumes no revision; the advisory stream lock and `for update` stream read mean one call observes a consistent revision boundary (no half-cascaded state).
- **Cursor and merge are one commit.** `applyPull` writes merged entities, removes retired local records/operations, and stores the new cursor in a single IndexedDB readwrite transaction; any thrown error aborts all of it and leaves the previous cursor in place, so a stream is re-pulled rather than lost.
- **Pending local writes survive a pull.** A field with a pending patch outbox operation is never overwritten by remote data; a pending local delete is never resurrected by a live remote row.
- **Deletes win.** A remote tombstone removes the local record and every pending operation for it (creates, patches, deletes) so nothing retries; a snapshot's absence removes acknowledged local records but never pending creates or pending deletes.
- **Revisions only move forward for a live merge** (`max`); a stale remote row with a lower revision than the local record is ignored; a delta whose high water is below the stored cursor is rejected so the cursor never moves backwards. Snapshot recovery resets the cursor to the snapshot's high water.
- **Pull order follows the descriptor** (parents before children) so a freshly created device receives bundle → collection → column/entry → entry_value in order, mirroring push/claim ordering.
- **Guest scope is untouched.** `pull('guest')` is a no-op; cursors are per owner and are not shared.
- **Push/pull concurrency is safe by transactions.** The push round and pull use the same repository transactions on the same stores; no new coalescing is added here (refresh orchestration owns trigger dedupe and timeouts in the next ticket).

## Internal seams

- **SQL**: `sync_pull_rows(owner, type, after_revision)` owns the six per-table projections and ordering, shared by `sync_pull_delta` and `sync_pull_snapshot`; the public functions own argument validation, stream lock, high water/min-valid read, and the expired check.
- **RPC adapter**: `SupabaseSyncRpcAdapter.pullDelta`/`pullSnapshot` + shared private `parsePullResponse` remain the only place naming pull RPCs and parsing envelopes; `FakeSyncRpcAdapter` is the test double.
- **`SyncRepository`**: `getCursor` and `applyPull` run through the existing `runTransaction`/`SyncTransactionView`; the merge work is a synchronous callback over the loaded `entities`/`outbox`/`cursors` maps, with small private helpers for the cursor key, outbox index, and applying one remote entity.
- **`SyncEngine`**: public `pull`, private `pullStream` and `assertPullResult`; reuses the descriptor for stream order. No new DI tokens or services are introduced; the next ticket's `refreshData()` wraps this method.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Database (`supabase/tests/sync_pull.test.sql`, pgTAP) | local Supabase | delta returns rows above cursor per type with camelCase fields ordered by revision; tombstones included with `deleted_at` and null fields; snapshot returns only live rows ordered by id; profile stream by owner id including revision-0 snapshot; delta at high water returns empty; `cursor_expired` for `after < minimum_valid_revision` (set up by updating stream minimum) and for `after > high_water`; snapshot recovers with full live set and high water; other owner's rows never returned; invalid entity type, negative/null cursor rejected; cross-owner rejected `owner unavailable`; anon denied; no revision or row changes after pull calls |
| RPC adapter (`sync-rpc.spec.ts`) | `SupabaseSyncRpcAdapter` with stubbed client | `pullDelta` calls `sync_pull_delta` with the right params; `pullSnapshot` calls `sync_pull_snapshot`; parses `ok`/`cursor_expired`, normalizes `createdAt`/`deleted_at`, rejects malformed/mismatched entity type, bad revision, missing fields on live entity; `FakeSyncRpcAdapter` records requests and applies handlers/defaults |
| Repository (`sync-repository.spec.ts`) | `SyncRepository` with `fake-indexeddb` | `getCursor` defaults 0 and round-trips; merge creates new records; merge preserves pending patch field and applies other fields; merge sets `serverRevision = max`; `deletedLocally` not resurrected; local higher revision not overwritten; remote tombstone removes record and all outbox ops; snapshot removes absent acknowledged record + ops, keeps pending create and pending delete; cursor advances in same transaction; fault-injection abort leaves entities, outbox, and cursor unchanged |
| Engine (`sync-engine.spec.ts`) | `SyncEngine` with fake repository DB + `FakeSyncRpcAdapter` | guest pull is a no-op; pulls all six streams in descriptor order with stored cursor `afterRevision`; delta merge advances cursor and a second pull sends the new cursor and returns nothing; `cursor_expired` triggers snapshot fallback and snapshot reconciliation; pending-field preservation through `pull`; tombstone removal; snapshot recovery removes stale acknowledged rows; delta `highWater < cursor` and malformed responses fail the stream without advancing the cursor; one failing stream still pulls the rest then rejects |

Plus `npm run typecheck` and `npx vitest run` in `ClientApp`, and `supabase db reset` + `supabase test db` from the repo root.

## Open decisions

None blocking. Two chosen defaults, taken as approved: (1) a future delta cursor (`after_revision > high_water_revision`) also returns `cursor_expired` and recovers via snapshot, matching OurLife; (2) `SyncEngine.pull` pulls every stream even when one fails, then rejects with the failures, so the next ticket's `refreshData()` can report a failure while other streams still caught up.
