# Implementation Design: Prune tombstones

Source ticket: [Prune tombstones](./tickets.md#prune-tombstones)

## Context

Every delete is a soft tombstone (`deleted_at` + `server_revision`) so an offline device can still learn what was deleted, and every create, patch, and delete idempotency receipt accumulates in `public.sync_create_operations`. Neither table has a retention path yet. The pull side (`sync_pull_delta` / `sync_pull_snapshot`, `SyncEngine.pull`) is already shipped and already falls back to a snapshot on `cursor_expired`, so this ticket is server-only: two `service_role` maintenance functions, a pgTAP test file, and an operations write-up. No client code changes and no schema changes.

## Module interface

### New migration — `supabase/migrations/20261228070000_sync_prune.sql`

(The `20261228060000` slot is reserved for the earlier-approved `public_read_rls` migration; use the next free timestamp if another migration lands first.)

Two `security definer` functions with fixed `search_path = pg_catalog, pg_temp`, `revoke execute` from `public, anon, authenticated`, `grant execute` to `service_role` (matching OurLife's signatures):

```sql
public.sync_prune_tombstones(p_entity_type text, p_retention interval) returns bigint
public.sync_prune_create_operations(p_entity_type text, p_retention interval) returns bigint
```

- Valid entity types are the six stream types: `bundle`, `collection`, `column`, `entry`, `entry_value`, `profile`. Validation is null-safe: `p_entity_type is null or p_entity_type not in (...)` → `P0001` `invalid entity type`; `p_retention is null or p_retention < interval '0 seconds'` → `P0001` `invalid retention interval`.
- Cutoff is `now() - p_retention`.
- Both discover owners with eligible rows for the given type, then loop owners. Per owner they take the same advisory xact lock as the sync RPCs (`hashtextextended(owner::text || ':' || entity_type, 0)`), so a concurrent push/pull in that stream serialises against pruning. `sync_prune_create_operations` takes no other locks.
- `sync_prune_tombstones` deletes only rows where `deleted_at is not null and deleted_at < cutoff` from the table for the type (`profile` keys on `id`, others on `owner_id`). Row count is captured via `get diagnostics`. If an owner lost at least one row (`> 0`):
  - target stream: `minimum_valid_revision = high_water_revision`;
  - cascade child streams (see table below) also advanced to their `high_water_revision`.
  - Owners/streams with nothing purged keep their `minimum_valid_revision` and rows.
- Cascade locks are taken **before** the parent delete, in a fixed order for the owner (`collection` → `column` → `entry` → `entry_value`), so a child pull cannot observe cascaded rows disappearing while its cursor is still valid:

| Pruned tombstone | Rows removed | Locks taken (all) | Streams advanced (when purged > 0) |
| --- | --- | --- | --- |
| `collection` | collection + FK-cascade of its columns, entries, cells | collection, column, entry, entry_value | collection, column, entry, entry_value |
| `column` | column + FK-cascade of its cells | column, entry_value | column, entry_value |
| `entry` | entry + FK-cascade of its cells | entry, entry_value | entry, entry_value |
| `entry_value` | cell | entry_value | entry_value |
| `bundle` | bundle (collections were already detached on delete) | bundle | bundle |
| `profile` | profile row | profile | profile |

- `sync_prune_create_operations` deletes `sync_create_operations` rows for the type and owner older than `created_at < cutoff`; it does **not** touch `sync_streams`. Receipts never appear in delta or snapshot output, so removing them cannot make a cursor incomplete, and advancing `minimum_valid_revision` would only force healthy clients into unnecessary snapshots. This matches OurLife's `20261208030000_prune_create_operations.sql`.
- Both return the number of rows directly deleted (FK-cascaded child rows are not counted, same as OurLife). Both are idempotent: a second run with the same arguments returns `0` and changes nothing.
- No new indexes; operator-run maintenance scans are bounded by app scale.

### Operations write-up — `docs/operations/tombstone-pruning.md` (new)

Documents the pruning rule (only `deleted_at < now() - retention`, behind the stream's advanced `minimum_valid_revision`), the cascade stream invalidation, the receipt window and retry trade-off, what a stale client sees (`cursor_expired` → snapshot fallback; current cursor still `ok`), usage SQL for all six types, opt-in `pg_cron` example (not part of the schema), and safety properties (locks, service-role only, idempotent, per-owner isolation). Starting retention is 30 days (operator decision, not a schema setting).

Receipt pruning prerequisites to state in the doc:

- The receipts table (`sync_create_operations`) is shared by creates, patches, and deletes (`sync_find_operation` / `sync_record_operation` reuse it), so one prune call per entity type covers all three operation kinds.
- Once a receipt is pruned, retrying the same operation id is no longer answered `idempotent`: a create over a live id re-applies as a last-write-wins update (ids are client-assigned, so no duplicate row), a patch re-applies its old field value, and a delete stays naturally idempotent. The window must therefore exceed the longest a device's pending outbox might retry.

## Outcomes

### `sync_prune_tombstones`

| Situation | Result |
| --- | --- |
| Unknown or null entity type | `P0001` `invalid entity type`; nothing changed |
| Null or negative retention | `P0001` `invalid retention interval`; nothing changed |
| Called by `authenticated` or `anon` | `42501` permission denied |
| No eligible tombstones | Returns `0`; rows and stream minimums unchanged |
| Expired tombstone (`deleted_at < now() - retention`) | Row deleted and counted; owner's target stream minimum advanced to its high water |
| Fresh tombstone (`deleted_at >= cutoff`) | Retained; its stream minimum unchanged if nothing else purged |
| Live row | Never deleted |
| Another owner's rows or streams | Untouched (including their tombstones and minimums) |
| Other entity streams for the same owner (non-cascade) | Untouched |
| Collection tombstone purged | Its column/entry/cell rows also removed by FK cascade (they are tombstones by server invariant); column, entry, and entry_value stream minimums advanced for that owner |
| Column or entry tombstone purged | Its cell rows also removed; entry_value stream minimum advanced |
| Bundle tombstone purged | Bundle deleted only; any lingering tombstoned collection reference is silently set null by FK with no delta effect; collection stream untouched |
| Profile tombstone purged | Profile row deleted; profile stream minimum advanced |
| Repeated call | Returns `0`; current cursors remain valid |
| Delta pull with cursor below the advanced minimum | `cursor_expired` |
| Delta pull with cursor equal to current high water | `ok`, no rows |
| Snapshot after pruning | Same live rows as before pruning; tombstones were never in snapshots |

### `sync_prune_create_operations`

| Situation | Result |
| --- | --- |
| Invalid type/null | `P0001` `invalid entity type` |
| Null or negative retention | `P0001` `invalid retention interval` |
| `authenticated` / `anon` caller | `42501` permission denied |
| Receipt older than window (`created_at < cutoff`) | Deleted and counted |
| Fresh receipt, other type, or other owner | Retained |
| After pruning | No `sync_streams` row changes; delta cursors stay valid; live entities and snapshots unchanged |
| Retrying an operation whose receipt was pruned | Create no longer returns `idempotent`: re-applies over a live entity id as an update (or inserts again if the entity is gone); patch re-applies; delete remains naturally idempotent |
| Repeated call | Returns `0`; nothing changed |

## Main path

```text
sync_prune_tombstones(type, retention):
    validate type in six (null-safe); validate retention non-null and >= 0
    cutoff = now() - retention
    owners = distinct owner_id of rows in <type table> where deleted_at not null and deleted_at < cutoff
    purged = 0
    for each owner in owners:
        lock owner:targetType (and, in fixed order, child stream locks for cascade types)
        delete expired tombstones of type for owner
        n = deleted row count
        purged += n
        if n > 0:
            set target stream minimum_valid_revision = high_water_revision
            if type == collection: advance column, entry, entry_value stream minimums for owner
            if type in (column, entry): advance entry_value stream minimum for owner
    return purged

sync_prune_create_operations(type, retention):
    validate type in six (null-safe); validate retention non-null and >= 0
    cutoff = now() - retention
    owners = distinct owner_id in sync_create_operations for type with created_at < cutoff
    purged = 0
    for each owner in owners:
        lock owner:type
        delete sync_create_operations rows for owner/type with created_at < cutoff
        purged += deleted row count
    return purged
```

## Side-effect order and invariants

- Nothing is written outside the database; both functions run in the caller's transaction and write no receipts, consume no revisions, and never change `high_water_revision` or revision numbering.
- The advisory lock for each `(owner, stream)` is identical to the write and pull RPC lock, so no pull can read a half-pruned stream. Cascade child locks are acquired before the parent delete; lock acquisition follows a fixed order to avoid deadlock between concurrent prunes.
- Only expired tombstones (`deleted_at is not null and deleted_at < cutoff`) are deleted; live rows are never touched.
- Every pruned tombstone's `server_revision` is at or behind the stream's advanced `minimum_valid_revision` after the call, so no valid cursor (`cursor >= minimum_valid_revision`) could have received it; a cursor below the new minimum gets `cursor_expired` and recovers by snapshot.
- Server invariant that makes FK cascade safe: a tombstoned parent cannot gain new children and its live children were tombstoned in the same delete transaction, so a tombstoned parent has only tombstoned children with `deleted_at <= parent.deleted_at`; cascades therefore remove only tombstones, all expired at or before the parent's cutoff.
- Stream minimums only advance, and only for owners/streams whose rows were purged (or whose parent cascade may have purged rows).
- Create-operation receipts are not part of delta/snapshot output; pruning them never invalidates a cursor.
- Both functions are idempotent and safe to retry after failure (a failed call rolls back as a unit).

## Internal seams

No client seams and no new helper functions. Each SQL function owns its phases inline: validation → owner discovery → per-owner locked work → stream advance (tombstones only). The per-type delete stays visible next to the stream-advance rule in `sync_prune_tombstones`; the cascade/stream mapping is one `if/elsif` block on `p_entity_type`.

## Test seam and matrix

Highest seam: Postgres via pgTAP — new `supabase/tests/sync_prune.test.sql`, run with `npx supabase db reset` and `npx supabase test db`. Client `cursor_expired` → snapshot recovery is already covered by `sync-engine.spec.ts` ("falls back to a snapshot when a delta cursor expires and reconciles stale rows"), so no client test changes are needed.

Scenarios:

- **Validation/authorization**: unknown type, null type, negative retention, null retention (both functions); `authenticated` and `anon` calls rejected `42501`.
- **Tombstone eligibility**: fresh tombstones retained, expired purged and counted, live rows untouched; repeat prune returns `0` and leaves a current cursor valid.
- **Owner/stream isolation**: affected owner's target stream minimum equals high water; untouched owner keeps tombstone and minimum; unrelated entity streams of the same owner unchanged.
- **Cascade**: collection prune removes child column/entry/cell rows and advances column/entry/entry_value minimums; column prune removes cells and advances entry_value minimum; entry prune removes cells and advances entry_value minimum; bundle prune removes only the bundle; profile prune removes only the profile.
- **Stale cursor recovery**: delta from a pre-prune cursor returns `cursor_expired`; delta from current high water returns `ok` with no rows; snapshot returns the unchanged live set.
- **Create-operation pruning**: expired receipt removed and counted, fresh receipt and other owner/type retained; `sync_streams` minimums unchanged; live entity and snapshot unchanged; retry with a pruned receipt re-applies instead of returning idempotent; repeat returns `0`.

## Resolved decisions

1. **Create-operation pruning and streams** — `sync_prune_create_operations` leaves `minimum_valid_revision` untouched because receipts are never in pull output; only tombstone pruning advances stream minimums. This matches OurLife and avoids forcing healthy clients into snapshots.
2. **Scope and surface** — both functions accept all six entity types (including `profile`, keyed on `id`), are `service_role`-only operator SQL, and have no client action or built-in schedule; scheduling is the opt-in `pg_cron` example in the operations doc.
