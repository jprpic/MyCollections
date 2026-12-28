# Implementation Design: Sync edits and deletes

Source ticket: [Sync edits and deletes](./tickets.md#sync-edits-and-deletes)

## Context

Creates already travel end-to-end: `sync_create_entity`, the `SYNC_RPC` adapter seam, and `SyncEngine` processing `kind: 'create'` outbox operations in `SYNC_ENTITY_GRAPH` order. Local writes already queue per-field `patch` operations and `delete` operations, and local deletes already tombstone the entity, cascade-purge live children, and cancel unsubmitted creates.

What is missing is the edit/delete half of the protocol and engine:

- No `sync_patch_entity` or `sync_delete_entity` RPCs, so patches and deletes never reach Supabase.
- `SyncEngine` ignores patch/delete outbox operations entirely.
- Patch outbox operations are queued with `operationId: null`; only creates and deletes have operation ids.
- There is a latent create/delete interaction: an entity tombstoned locally still holding a submitted create operation makes `processCreate` see `getLive === null` and call `retireEntity`, which would drop the queued delete and let the server keep the entity.

This ticket adds the edit and delete server functions, extends the RPC adapter seam with `patch` and `delete`, teaches the engine to send patches then deletes with the same operation id on retry and to retire local pending writes answered `dropped`, and makes failed patch/delete operations mark the entity's outbox state failed until a retry succeeds.

## Module interface

### 1. Database migration — `supabase/migrations/20261228030000_sync_patch_delete_entity.sql`

Internal receipt helpers (security definer, fixed `search_path`, revoked from `public, anon, authenticated`), reusing the existing `sync_create_operations` table as the shared idempotency receipt log:

- `sync_find_operation(p_owner_id, p_entity_type, p_operation_id, p_payload_hash) returns uuid`
  - Returns the recorded `entity_id` when the operation id exists with the same payload hash; raises `operation id reused with changed payload` (P0001) when the hash differs; returns `NULL` when the operation id is unknown.
- `sync_record_operation(p_owner_id, p_entity_type, p_operation_id, p_payload_hash, p_entity_id)`
  - Inserts the receipt row.

Reuse existing helpers: `sync_require_owner`, `sync_next_revision`, `sync_parse_uuid`, `sync_parse_positive_integer`, `sync_validate_enum_values`, `sync_validate_cell_value`, `sync_entity_response`, `sync_dropped_response`.

```sql
public.sync_patch_entity(
    p_owner_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_operation_id uuid,
    p_field_name text,
    p_field_value jsonb
) returns jsonb

public.sync_delete_entity(
    p_owner_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_operation_id uuid
) returns jsonb
```

Both are security definer, `search_path = pg_catalog, extensions, pg_temp`, `revoke execute` from `public, anon`, `grant execute` to `authenticated`.

**`sync_patch_entity` contract**

- Payload hash: `sha256(owner:type:entityId:'patch':field:value-jsonb-text)`.
- Response envelope matches `sync_create_entity`:
  - `patched` — field updated, next stream revision assigned, receipt recorded, `fields` are the canonical entity fields from `sync_entity_response`.
  - `idempotent` — receipt matched the same operation id and payload hash; returns the stored entity state and revision with no write and no revision.
  - `dropped` — no write, no receipt, no revision; used when the target row is missing or tombstoned, or (for `column`/`entry`) its collection is missing/tombstoned, or (for `entry_value`) its collection, entry, or column is missing/tombstoned.
  - Errors (P0001, nothing written): `owner unavailable`; `invalid entity type`; `entity unavailable` (id exists for another owner, or a profile id differs from the owner); `invalid field` (unknown or immutable field); `invalid field value` / `invalid cell value`.
- Patchable fields and normalization:
  - `bundle`: `name` (trim, non-blank), `description` (null/trim, blank → null), `visibility` (`private` | `public`).
  - `collection`: `name`, `description`, `visibility`; `bundleId` (nullable uuid — non-null must name a live owned bundle, otherwise both `bundleId` and `bundlePosition` normalize to null); `bundlePosition` (nullable positive integer — non-null with no live bundle normalizes to null). Patching `bundleId` to null also clears `bundlePosition`. `createdAt` is immutable.
  - `column`: `label` (trim, non-blank), `position` (positive integer), `enumValues` (only on an `enum` column, validated via `sync_validate_enum_values`). `dataType`, `collectionId`, `createdAt` are immutable.
  - `entry`: no patchable fields (`collectionId`, `createdAt` rejected as `invalid field`).
  - `entry_value`: `value` only, validated with `sync_validate_cell_value` against the stored column's current `data_type` and `enum_values`.
  - `profile`: `displayName` (trim, non-blank); `entity_id` must equal `p_owner_id`.
- SQL receives JSON `null` either as SQL `NULL` or `'null'::jsonb`; handle both.

**`sync_delete_entity` contract**

- Payload hash: `sha256(owner:type:entityId:'delete')`.
- Statuses: `deleted` (fresh tombstone), `idempotent` (receipt match, or entity already tombstoned with a different operation id), `dropped` (row missing entirely, no write/receipt/revision). Errors: `owner unavailable`, `invalid entity type`, `entity unavailable`.
- Fresh delete writes `deleted_at = now()`, assigns the next stream revision, records the receipt, then cascades over **live** descendants only:
  - `collection` → each live column (column stream revision), each live entry (entry stream revision), each live cell with that `collection_id` (entry_value stream revision).
  - `column` → each live cell with that `column_id` (entry_value stream revision).
  - `entry` → each live cell with that `entry_id` (entry_value stream revision).
  - `bundle` → each live collection with that `bundle_id` gets `bundle_id = null`, `bundle_position = null`, and a new collection stream revision.
  - `entry_value`, `profile` → own tombstone only.
- Already-tombstoned children/members are skipped and consume no revision.
- Stream-lock order stays ascending in descriptor order (bundle → collection → column → entry → entry_value): a delete holds its own stream lock first, then takes cascade stream locks via `sync_next_revision` in that order.

### 2. Client RPC seam — `ClientApp/src/app/services/sync-rpc.ts`

```ts
export type SyncPatchStatus = 'patched' | 'idempotent' | 'dropped';
export type SyncDeleteStatus = 'deleted' | 'idempotent' | 'dropped';

export interface SyncPatchRequest {
    ownerId: string;
    entityType: SyncEntityType;
    entityId: string;
    operationId: string;
    field: string;
    value: unknown;
}

export interface SyncPatchResult {
    status: SyncPatchStatus;
    entityType: SyncEntityType;
    entityId: string;
    serverRevision: number | null; // null only when dropped
    fields: Record<string, unknown> | null; // null only when dropped
}

export interface SyncDeleteRequest {
    ownerId: string;
    entityType: SyncEntityType;
    entityId: string;
    operationId: string;
}

export interface SyncDeleteResult {
    status: SyncDeleteStatus;
    entityType: SyncEntityType;
    entityId: string;
    serverRevision: number | null; // null only when dropped
}

export interface SyncRpcAdapter {
    create(request: SyncCreateRequest): Promise<SyncCreateResult>;
    patch(request: SyncPatchRequest): Promise<SyncPatchResult>;
    delete(request: SyncDeleteRequest): Promise<SyncDeleteResult>;
}
```

- `SupabaseSyncRpcAdapter`:
  - `patch` calls `sync_patch_entity` with `p_owner_id`, `p_entity_type`, `p_entity_id`, `p_operation_id`, `p_field_name`, `p_field_value`; parses the envelope (status in `patched|idempotent|dropped`, matching entity type/id, revision and object fields required unless `dropped`), and normalizes `fields.createdAt` with the shared field normalizer.
  - `delete` calls `sync_delete_entity` with `p_owner_id`, `p_entity_type`, `p_entity_id`, `p_operation_id`; parses `deleted|idempotent|dropped`, matching entity type/id, revision required unless `dropped`; ignores `fields` and `deleted_at` in this ticket.
- `FakeSyncRpcAdapter` (`sync-rpc.fake.ts`): keeps `requests`/`handler` for creates, adds `patchRequests`/`patchHandler` and `deleteRequests`/`deleteHandler`. Default patch result is `{ status: 'patched', entityType, entityId, serverRevision: 1, fields: { [request.field]: request.value } }`; default delete result is `{ status: 'deleted', entityType, entityId, serverRevision: 1 }`.

### 3. `SyncRepository` — `ClientApp/src/app/services/sync-repository.ts`

Public interface additions/changes (all routed through the existing private transaction runner and transaction view):

```ts
getRecord(ownerId: string, entityType: SyncEntityType, id: string): Promise<EntityRecord | null>;

/** Replaces markCreateSubmitted: sets submitted=true, failed=false and returns the
 *  current operation, or null when absent/other owner. */
markOperationSubmitted(ownerId: string, operationKey: string): Promise<OutboxOperation | null>;

/** Removes one outbox operation, leaving the entity and other operations alone. */
retireOperation(ownerId: string, operationKey: string): Promise<void>;

acknowledgePatch(
    ownerId: string,
    entityType: SyncEntityType,
    entityId: string,
    field: string,
    version: number,
    result: SyncPatchResult,
): Promise<void>;
```

- `getRecord`: returns the record (live or tombstoned) for that owner/type/id; `getLive` remains the live-only read.
- `markOperationSubmitted`: same work as today's `markCreateSubmitted` but returns the updated operation, so the engine sends the operation's current field/value/version/operationId even if a local write coalesced while the round was running.
- `apply` operation-id rules:
  - New or coalesced `patch`: `version` increments as today, and each queued version gets a fresh `operationId = crypto.randomUUID()` (a changed payload is a new idempotent operation; a retry without local change reuses it).
  - `delete`: when a delete operation already exists for the entity, preserve it (operation id, submitted, failed, createdAt, version) instead of replacing it; otherwise create one with a fresh operation id as today. Remove patch ops as today; keep the create op as today.
- `acknowledgePatch` (one transaction over the entity key and outbox):
  - If the current patch operation for `(entityType, entityId, field)` has `version === version`, delete it; a newer version is left queued.
  - If the entity record exists and is not tombstoned: compute the remaining pending patch fields for that entity, merge `result.fields` into the entity fields except those pending fields, and set `serverRevision = max(current ?? 0, result.serverRevision ?? 0)`.
  - Return value is `void`; the engine handles `dropped` by calling `retireEntity`.

### 4. `SyncEngine` — `ClientApp/src/app/services/sync-engine.ts`

- `runRound` runs three phases in order: **creates → patches → deletes**. Each phase re-reads `listOutbox(ownerId)` at its start so retirements/coalesces from earlier phases are observed; within a phase operations are sorted by `SYNC_ENTITY_GRAPH[type].order`, then `createdAt`, then `key` (existing `compareOperations`).
- **Create phase change:** load `getRecord` instead of `getLive`.
  - `record === null`: retire the orphan create as today.
  - `record.deletedLocally`: skip the create entirely (the pending delete operation owns the outcome; do not retire it). This lets a local delete win over an unacknowledged create.
  - Live record: existing dependency gating and create send/ack flow.
- **Patch phase:**
  1. `getLive`; if null, `retireOperation(ownerId, operation.key)` (patch for an orphan or tombstoned entity is dropped; never retire a tombstoned entity with a pending delete).
  2. If `entity.serverRevision === null`, defer (not marked failed).
  3. Run the same descriptor parent gate as creates on `entity.fields`: `missing` → `retireEntity`; `unacknowledged` → defer. This defers a cell patch until its entry/column/collection creates are acknowledged, a column patch until its collection is acknowledged, and a collection `bundleId`/`bundlePosition` patch while its live bundle is unacknowledged.
  4. `markOperationSubmitted`; if null skip. Missing `field` or `operationId` → `markOperationFailed`.
  5. Call `rpc.patch` with the submitted operation's field, value, and operation id.
  6. On throw or mismatched/malformed result → `markOperationFailed`.
  7. `dropped` → `retireEntity`.
  8. `patched` / `idempotent` → `acknowledgePatch(..., submitted.field, submitted.version, result)`.
- **Delete phase:**
  1. `markOperationSubmitted`; if null skip. Missing `operationId` → `markOperationFailed`.
  2. Call `rpc.delete` with owner, type, entity id, and operation id.
  3. On throw or mismatched/malformed result → `markOperationFailed`.
  4. Any valid result (`deleted`, `idempotent`, `dropped`) → `retireEntity(ownerId, entityType, entityId)`, removing the local tombstone and all remaining operations for it.
  - Deletes are not gated on create acknowledgment: if the create is still pending/failed, the delete still follows in the same or next round; a server `dropped` then retires both operations.

## Outcomes

### Server — `sync_patch_entity`

| Situation | Result |
| --- | --- |
| Valid patch on a live owned entity | Field normalized and stored; next revision on that entity type's stream; receipt recorded; response `patched` with canonical fields and revision |
| Same operation id with identical field/value retried | Response `idempotent` with stored entity state and revision; no write, no receipt, no revision |
| Same operation id with different field/value/entity id | Error `operation id reused with changed payload`; nothing changed |
| Target row missing, or tombstoned | Response `dropped`; no write, receipt, or revision |
| Target column/entry whose collection is missing/tombstoned, or cell whose collection/entry/column is missing/tombstoned | Response `dropped`; no write, receipt, or revision |
| Target row belongs to another owner | Error `entity unavailable`; nothing changed |
| Unknown, immutable, or non-patchable field for the entity type | Error `invalid field`; nothing written |
| Invalid value (wrong JSON type, blank name/label/displayName, invalid visibility, non-positive position, invalid enum values, invalid cell value for the column's current type/enum membership) | Error `invalid field value` or `invalid cell value`; nothing written |
| Patch `collection.bundleId` to null | `bundleId` and `bundlePosition` become null; `patched` |
| Patch `collection.bundleId` to a live owned bundle | `bundleId` stored, existing position retained; `patched` |
| Patch `collection.bundleId` to a missing/deleted/foreign bundle | Membership dropped: `bundleId` and `bundlePosition` stored as null; `patched` with canonical fields showing nulls |
| Patch `collection.bundlePosition` while the collection has no live bundle | Stored as null; `patched` |
| Patch `column.enumValues` on an `enum` column | Validated, stored, next revision; `patched` |
| Patch `column.enumValues` on a non-enum column | Error `invalid field value`; nothing written |
| Patch `profile.displayName` with `entity_id = owner` | Profile updated, profile stream revision; `patched` |
| Patch `profile` whose row is missing/tombstoned | `dropped` (same profile ownership rule: `entity_id` must equal owner else `entity unavailable`) |
| `anon`, or `p_owner_id != auth.uid()` | Permission denied / `owner unavailable` |

### Server — `sync_delete_entity`

| Situation | Result |
| --- | --- |
| Delete live owned entity | Own row tombstoned (`deleted_at = now()`), next revision, receipt; response `deleted` |
| Retry with same operation id and payload | Response `idempotent` with stored tombstone revision; no change |
| Same operation id with a changed payload (different entity id) | Error `operation id reused with changed payload` |
| Delete an already-tombstoned entity with another operation id | Response `idempotent` with existing tombstone revision; no cascade or revision |
| Delete a missing row | Response `dropped`; no write, receipt, or revision |
| Delete a row owned by another owner | Error `entity unavailable` |
| Delete a collection | Collection tombstoned; every live column, entry, and cell is tombstoned with its own stream revision; already-tombstoned children skipped |
| Delete a column | Column and every live cell of that column tombstoned |
| Delete an entry | Entry and every live cell of that entry tombstoned |
| Delete a bundle | Bundle tombstoned; every live member collection detached (`bundleId: null`, `bundlePosition: null`, own collection stream revision) |
| Delete `entry_value` or `profile` | Own tombstone only (profile id must equal owner) |
| `anon`, or owner mismatch | Permission denied / `owner unavailable` |

### Client engine

| Situation | Result |
| --- | --- |
| Outbox has creates, patches, deletes | Adapter receives creates (descriptor order), then patches (descriptor order), then deletes (descriptor order); ties by `createdAt`, then key |
| Patch on live entity whose own create is not acknowledged (`serverRevision === null`) | Deferred; operation remains unsubmitted/unfailed |
| Patch on entity whose required/optional parent is live but unacknowledged | Deferred; operation remains unsubmitted/unfailed |
| Patch on entity whose required parent is missing locally | Entity and its operations retired without calling the adapter |
| Patch operation whose entity is missing or tombstoned | Only that operation removed (`retireOperation`); no adapter call |
| Patch sent | Request carries only that field, its value, and the operation id; operation marked submitted first |
| Patch response `patched` / `idempotent` | Matching-version patch operation removed; canonical fields merged (pending patch fields preserved); revision advanced |
| Patch response `dropped` | Local entity and all its outbox operations retired; not retried |
| Patch RPC error or malformed/mismatched response | Operation marked `failed: true` and retained; retry uses the same operation id; other operations still attempted |
| Local patch coalesced while a previous attempt is in flight | New version gets a fresh operation id; acknowledgement for the old version does not remove the newer operation |
| Delete sent | Request carries entity type/id and the operation id; operation marked submitted first |
| Delete response `deleted` / `idempotent` / `dropped` | Local tombstoned entity and all its remaining outbox operations retired |
| Delete RPC error or malformed/mismatched response | Operation marked `failed: true` and retained; retry uses the same operation id |
| Local delete of a collection with live children, or entry/column with cells | Outbox contains only the parent delete (children and their ops already purged locally); engine sends only that delete |
| Entity tombstoned locally while its create operation is still pending | Create phase skips the create; delete phase sends the delete; server `dropped` retires the remaining ops |
| Local delete of an unsubmitted create | Existing local cancel: no create or delete operation reaches the engine |
| Create; local edit; delete on the same entity before acknowledgement | Patches removed locally on delete; create skipped (if tombstoned); delete sent last; a server answer of any kind retires the entity |
| Failed operation then retry succeeds | Failure state (`failed: true`) is on the outbox operation until the retry succeeds, at which point the operation is removed |
| Guest owner | No adapter calls; unchanged |
| Overlapping `requestSync` calls | Existing coalescing unchanged |

## Main path

```text
server sync_patch_entity(owner, type, entityId, operationId, field, value):
    sync_require_owner(owner)
    validate type in six; entityId, operationId not null
    lock stream (owner, type)
    payloadHash = sha256(owner:type:entityId:'patch':field:valueText)

    existing = sync_find_operation(owner, type, operationId, payloadHash)
    if existing is not null:                         # same hash verified by helper
        return sync_entity_response(owner, type, existing, 'idempotent')

    target = select row by entityId (all six tables)
    if row exists and row.owner_id != owner: raise 'entity unavailable'
    if row missing or row.deleted_at is not null: return dropped
    if type needs parents:
        required rows (collection; or collection+entry+column for cell) must be live and owned
        else return dropped

    validate field is patchable for type (else 'invalid field')
    normalize value for type:
        text/description/visibility/position/enumValues: scalar validation
        collection bundleId/bundlePosition: reference checks -> normalize nulls
        entry_value value: sync_validate_cell_value(column.data_type, column.enum_values, value)
        profile displayName
    revision = sync_next_revision(owner, type)
    update row with normalized column(s), server_revision = revision
        (bundleId null/dropped reference also sets bundle_position = null)
    sync_record_operation(owner, type, operationId, payloadHash, entityId)
    return sync_entity_response(owner, type, entityId, 'patched')

server sync_delete_entity(owner, type, entityId, operationId):
    sync_require_owner(owner)
    validate type; entityId, operationId not null; profile id must equal owner
    lock stream (owner, type)
    payloadHash = sha256(owner:type:entityId:'delete')

    existing = sync_find_operation(owner, type, operationId, payloadHash)
    if existing is not null:
        return sync_entity_response(owner, type, existing, 'idempotent')

    row = select id, owner_id, deleted_at by entityId
    if row.owner_id != owner: raise 'entity unavailable'
    if row missing: return dropped
    if row.deleted_at is not null:
        return sync_entity_response(owner, type, entityId, 'idempotent')

    deletedAt = now()
    revision = sync_next_revision(owner, type)
    update own row set deleted_at = deletedAt, server_revision = revision
        where owner_id = owner and id = entityId and deleted_at is null

    cascade (only rows with deleted_at is null):
        collection:
            for each live column: rev = next('column'); tombstone column
            for each live entry:  rev = next('entry');  tombstone entry
            for each live cell where collection_id = entityId: rev = next('entry_value'); tombstone
        column:
            for each live cell where column_id = entityId: rev = next('entry_value'); tombstone
        entry:
            for each live cell where entry_id = entityId: rev = next('entry_value'); tombstone
        bundle:
            for each live collection where bundle_id = entityId:
                rev = next('collection'); set bundle_id = null, bundle_position = null

    sync_record_operation(owner, type, operationId, payloadHash, entityId)
    return sync_entity_response(owner, type, entityId, 'deleted')
```

```text
client SyncEngine.runRound(ownerId):
    processCreates(ownerId)
    processPatches(ownerId)
    processDeletes(ownerId)

processCreates(ownerId):
    for create in listOutbox(ownerId) where kind == 'create' sorted by compareOperations:
        record = getRecord(ownerId, type, id)
        if record is null: retireEntity; continue
        if record.deletedLocally: continue             # delete wins
        ... existing dependency gate, markOperationSubmitted, rpc.create, acknowledgeCreate ...
        # markOperationSubmitted now returns the operation or null

processPatches(ownerId):
    for patch in listOutbox(ownerId) where kind == 'patch' sorted by compareOperations:
        entity = getLive(ownerId, type, id)
        if entity is null: retireOperation(ownerId, patch.key); continue
        if entity.serverRevision is null: continue     # create not acknowledged
        dependency = checkDependencies(ownerId, type, entity.fields)
        if dependency == 'missing': retireEntity(ownerId, type, id); continue
        if dependency == 'unacknowledged': continue
        submitted = markOperationSubmitted(ownerId, patch.key)
        if submitted is null: continue
        if submitted.field is null or submitted.operationId is null:
            markOperationFailed(ownerId, patch.key); continue
        request = { ownerId, entityType, entityId, operationId: submitted.operationId,
                    field: submitted.field, value: submitted.value }
        try:
            result = await rpc.patch(request)
            assertPatchResult(request, result)
        catch:
            markOperationFailed(ownerId, patch.key); continue
        if result.status == 'dropped': retireEntity(ownerId, type, id)
        else: acknowledgePatch(ownerId, type, id, submitted.field, submitted.version, result)

processDeletes(ownerId):
    for deletion in listOutbox(ownerId) where kind == 'delete' sorted by compareOperations:
        submitted = markOperationSubmitted(ownerId, deletion.key)
        if submitted is null: continue
        if submitted.operationId is null:
            markOperationFailed(ownerId, deletion.key); continue
        request = { ownerId, entityType, entityId, operationId: submitted.operationId }
        try:
            result = await rpc.delete(request)
            assertDeleteResult(request, result)
        catch:
            markOperationFailed(ownerId, deletion.key); continue
        retireEntity(ownerId, entityType, entityId)     # deleted, idempotent, or dropped
```

## Side-effect order and invariants

- **Creates → patches → deletes.** Global phase order preserves dependency order and guarantees an entity's create is attempted before its patches/deletes; each phase re-reads the outbox so retirements from earlier phases are never acted on.
- **Submitted before external call, acknowledgement after.** Every patch/delete is marked submitted (persisting its operation id) before the RPC; a lost response leaves the identical operation retryable with the same operation id, and the server returns `idempotent`.
- **Operation ids are stable per payload.** A patch/delete operation id is assigned when queued and reused on every retry; coalescing a patch into a new version assigns a new operation id, and a delete operation already queued keeps its id.
- **Server write is atomic under the stream lock.** Receipt lookup, validation, reference/ancestor checks, revision assignment, row update, cascade, and receipt insert happen in one function call; errors and `dropped` write nothing and consume no revision.
- **Deletes win.** A patch never resurrects or modifies a tombstoned entity/column/collection; create skips tombstoned records; a repeated delete is idempotent; local delete removes pending patches and the engine never sends a create for a tombstoned record; a bundle delete detaches live collections server-side and a `bundleId` patch targeting a deleted bundle normalizes to null.
- **Cascade is live-only and per-stream.** Every live child/member tombstone or detach gets its own stream revision; already-tombstoned rows are skipped; stream locks are acquired in ascending descriptor order.
- **Dropped retires locally.** A `dropped` patch or delete removes the local entity and all its outbox operations, so nothing retries forever. An orphan patch only removes that operation, never a tombstoned entity that still has a pending delete.
- **Acknowledged patches converge local fields.** Canonical server fields merge except fields with a remaining pending patch, and revisions only move forward; an acknowledgement for a stale patch version removes no newer operation.
- **Failure state lives on the outbox operation.** A failed patch/delete sets `failed: true`; a retry clears it on submission and sets it again if it fails; success removes the operation (the later Refresh-data ticket derives the collection marker from these flags).
- **Pull, refresh orchestration, limits, and public RLS are out of scope** for this ticket.

## Internal seams

- **SQL receipt helpers** — `sync_find_operation` / `sync_record_operation` (private, revoked) own operation-id lookup, payload-hash mismatch rejection, and receipt insertion for patch/delete; create keeps its existing inline logic.
- **SQL per-type patch validation and normalization** inside `sync_patch_entity` reuses `sync_validate_cell_value`, `sync_validate_enum_values`, and the existing parsers; `sync_delete_entity` owns its own cascade block, reusing `sync_next_revision`.
- **`SyncRpcAdapter` seam** — `patch`/`delete` extend the existing create seam; `SupabaseSyncRpcAdapter` is still the only place that names the RPCs and parses envelopes; `FakeSyncRpcAdapter` is the test double.
- **`SyncEngine` private phases** — `processCreates`, `processPatches`, `processDeletes`, shared `checkDependencies`/`compareOperations`, and per-kind result assertions. No persistence or Supabase details.
- **`SyncRepository` internal transaction work** — `markOperationSubmitted`, `retireOperation`, `getRecord`, `acknowledgePatch`, plus `apply`'s operation-id rules; all run through the existing `runTransaction`/`SyncTransactionView`.
- No new DI tokens; `SyncWrites` and its triggers are unchanged (patches/deletes already go through `writes.apply`).

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Database schema/RLS + RPCs (pgTAP, new `supabase/tests/sync_patch_delete.test.sql`) | local Supabase | patch valid fields for each type; trimming; blank name/label/displayName; description null/blank; invalid visibility; immutable/unknown fields; column position; enumValues on enum and non-enum; cell value validation across types and enum membership; bundleId reference drop/null clears position; bundlePosition without bundle normalizes null; patch on deleted entity/column/entry/collection → dropped with no write/revision/receipt; patch over live id bumps revision; idempotent retry; payload-hash reuse rejection; cross-owner rejected; anon denied. Delete fresh tombstone; collection/column/entry cascades and bundle detach with per-stream revisions; already-tombstoned children skipped; repeat delete same op id and different op id idempotent with unchanged revisions; missing delete dropped; cross-owner rejected; profile/entry_value delete; anon denied |
| `SyncRpcAdapter` (Vitest, fake `AuthService.client.rpc`) | extend `sync-rpc.spec.ts` | adapter calls `sync_patch_entity`/`sync_delete_entity` with exact params; parses patched/deleted/idempotent/dropped; normalizes patch `fields.createdAt`; throws Supabase errors; rejects mismatched or malformed envelopes; Fake adapter records patch/delete requests and honours handlers |
| `SyncRepository` (Vitest + `fake-indexeddb`) | extend `sync-repository.spec.ts` | patch operations get operation ids; coalescing bumps version and changes operation id; delete operation id preserved on repeated delete; `markOperationSubmitted` returns the updated op and `null` for absent/other-owner (replaces `markCreateSubmitted` specs); `getRecord` returns tombstoned records; `retireOperation` removes one op only; `acknowledgePatch` deletes the matching version, preserves newer versions, bumps revision, merges canonical fields and preserves pending patch fields; abort during new writes leaves no partial change |
| `SyncEngine` (Vitest + `fake-indexeddb` + `FakeSyncRpcAdapter`) | extend `sync-engine.spec.ts` | creates → patches → deletes ordering; minimal per-field patch request; retry reuses operation id; patch deferred while entity/parent unacknowledged; patch dropped retires entity/ops; patch failure marks failed and later retry succeeds; stale patch ack preserves newer op; delete sent with operation id; delete dropped and success retire tombstone/ops; delete retry reuses operation id; delete failure marks failed; collection delete with local cascade sends only collection delete; tombstoned entity with pending create/delete sends delete not create; existing create specs updated where they assumed patches were ignored |
| `LibraryService` integration | existing `library.service.spec.ts` | existing write/delete specs stay green; patch outbox expectation updated from `operationId: null` to an operation id |
| Project checks | `ClientApp/` + `supabase/` | `npm run typecheck`, `npx vitest run`, `npx --yes supabase db reset`, `npx --yes supabase test db` |

## Resolved decisions

Confirmed 2026-12-28:

1. **Operation ids on patch/delete RPCs.** The spec's RPC signatures omit `p_operation_id`, but the ticket requires retries to reuse the operation id and both functions to be idempotent. Both RPCs take `p_operation_id`, and `sync_create_operations` is reused as the shared receipt log (payload hash includes the operation kind). The table name stays for compatibility with the existing schema contract and pruning ticket; pruning will apply to all receipt rows.
2. **`dropped` patch retirement scope.** A `dropped` patch means the target entity or one of its required ancestors is deleted server-side, so the local entity and all its outbox operations are retired (same as a dropped create). An orphan patch with no live record only removes its own operation so a pending delete is never lost.
3. **Bundle reference patches.** `collection.bundleId` is always patchable; a non-null value naming a missing/deleted/foreign bundle normalizes membership to `null` (with `bundlePosition` cleared) and returns `patched` with canonical fields — consistent with create's reference drop and with bundle-delete detaching collections — rather than returning `dropped`.
4. **No `CONTEXT.md` change.** The glossary's `Conflict` entry (later write wins per field, delete wins over concurrent edit, a write to a deleted column is dropped) already describes the domain rules this design implements; no canonical term or business rule changes.
