# Sync maintenance: tombstone and create-operation pruning

MyCollections sync has two server-side retention concerns: tombstones and
create-operation receipts. Both are `service_role`-only, both are idempotent,
and both are opt-in to schedule. This page documents the retention rules and the
opt-in schedule for each.

## Tombstone pruning

MyCollections sync keeps a tombstone (`deleted_at` plus a `server_revision`) for
every deleted row so an offline device can learn what changed while it was away.
Tombstones are only safe to remove once no device is expected to still be
catching up from before the deletion.

Each owner and entity type has a stream row in `public.sync_streams`:

- `high_water_revision` is the last revision issued for that stream.
- `minimum_valid_revision` is the oldest cursor a delta pull may still use.

Pruning removes only expired tombstones (`deleted_at < now() - retention`) and
never touches live rows. For each owner that actually lost rows, it advances
`minimum_valid_revision` to `high_water_revision` for the affected stream (and
for any cascade child streams, see below). Revision numbering and
`high_water_revision` never change during pruning.

A device whose cursor is below the new minimum receives `cursor_expired` on its
next delta pull and falls back to a full snapshot, which the client already
handles. A device whose cursor is still at or above the minimum keeps receiving
normal deltas. Owners whose tombstones were not purged keep their rows and their
`minimum_valid_revision`.

### Cascade streams

Deleting a tombstoned parent cascades its child rows through the foreign keys,
so child streams are invalidated too even when no child tombstone was
individually expired. Locks for cascade streams are acquired before the parent
delete, in the fixed order `collection` → `column` → `entry` → `entry_value`.

| Pruned tombstone | Rows removed | Locks taken | Streams advanced when rows are purged |
| --- | --- | --- | --- |
| `collection` | collection and FK-cascaded columns, entries, cells | collection, column, entry, entry_value | collection, column, entry, entry_value |
| `column` | column and FK-cascaded cells | column, entry_value | column, entry_value |
| `entry` | entry and FK-cascaded cells | entry, entry_value | entry, entry_value |
| `entry_value` | cell | entry_value | entry_value |
| `bundle` | bundle only (collections were already detached on delete) | bundle | bundle |
| `profile` | profile row (keyed on `id`) | profile | profile |

A `bundle` prune deletes only the bundle row. Any lingering tombstoned
collection reference to it has its position cleared first so the foreign key can
set `bundle_id` to null without violating the bundle-position check constraint;
because tombstones are not in delta fields or snapshots, this has no observable
effect and leaves the collection stream untouched.

### Retention

Retention must be longer than the longest period a device is expected to stay
offline. Devices offline longer than the retention window are still correct;
they just take the full-snapshot path instead of a delta.

A conservative starting point is 30 days. The value is an operator decision, not
a schema setting.

### Running tombstone pruning

Tombstone pruning is a `service_role`-only function and is idempotent. Run it
once per entity type:

```sql
select public.sync_prune_tombstones('bundle', interval '30 days');
select public.sync_prune_tombstones('collection', interval '30 days');
select public.sync_prune_tombstones('column', interval '30 days');
select public.sync_prune_tombstones('entry', interval '30 days');
select public.sync_prune_tombstones('entry_value', interval '30 days');
select public.sync_prune_tombstones('profile', interval '30 days');
```

`collection` pruning removes expired collection tombstones and cascades their
column, entry, and cell rows, so it also invalidates the `column`, `entry`, and
`entry_value` streams for the affected owners. Run the child calls too, because
child tombstones deleted individually (without their parent) have no other
cleanup path.

The function returns the number of tombstones it directly purged; FK-cascaded
child rows are not counted. A second run with the same arguments returns `0`
and changes nothing.

## Create-operation receipts

Every create, patch, and delete stores an idempotency receipt in
`public.sync_create_operations` keyed by owner, entity type, and operation ID.
The receipt makes an uncertain retry answer `idempotent` instead of re-applying.
Receipts are kept indefinitely, so `sync_prune_create_operations` removes the
ones older than the retention window.

The table is shared by creates, patches, and deletes, so one prune call per
entity type covers all three operation kinds. Receipt pruning does **not** touch
`sync_streams`: receipts never appear in delta or snapshot output, so removing
them cannot make a cursor incomplete, and advancing
`minimum_valid_revision` would only force healthy clients into unnecessary
snapshots.

Retention must be longer than the longest period a device's pending outbox may
retry an uncertain operation. Once a receipt is pruned:

- a retried create is no longer answered `idempotent`; because entity ids are
  client-assigned, a create over a live id re-applies as a last-write-wins
  update rather than creating a duplicate (if the entity is gone it is inserted
  again);
- a retried patch re-applies its old field value;
- a retried delete remains naturally idempotent.

Use the same conservative window as tombstones (30 days is a good starting
point).

### Running create-operation pruning

Create-operation pruning is also `service_role`-only and idempotent. Run it once
per entity type:

```sql
select public.sync_prune_create_operations('bundle', interval '30 days');
select public.sync_prune_create_operations('collection', interval '30 days');
select public.sync_prune_create_operations('column', interval '30 days');
select public.sync_prune_create_operations('entry', interval '30 days');
select public.sync_prune_create_operations('entry_value', interval '30 days');
select public.sync_prune_create_operations('profile', interval '30 days');
```

The function returns the number of receipts it purged. A second run with the
same arguments returns `0`.

## Opt-in scheduling

Scheduling is deliberately not part of the schema: local and test databases must
not depend on `pg_cron` being available. Operators who want a recurring job can
install `pg_cron` and schedule one, for example:

```sql
select cron.schedule(
    'maintain-mycollections-sync',
    '0 3 * * *',
    $$
    select public.sync_prune_tombstones('bundle', interval '30 days');
    select public.sync_prune_tombstones('collection', interval '30 days');
    select public.sync_prune_tombstones('column', interval '30 days');
    select public.sync_prune_tombstones('entry', interval '30 days');
    select public.sync_prune_tombstones('entry_value', interval '30 days');
    select public.sync_prune_tombstones('profile', interval '30 days');
    select public.sync_prune_create_operations('bundle', interval '30 days');
    select public.sync_prune_create_operations('collection', interval '30 days');
    select public.sync_prune_create_operations('column', interval '30 days');
    select public.sync_prune_create_operations('entry', interval '30 days');
    select public.sync_prune_create_operations('entry_value', interval '30 days');
    select public.sync_prune_create_operations('profile', interval '30 days');
    $$
);
```

`pg_cron` runs the job as the role that scheduled it; schedule it from a role
that is allowed to execute the functions (`service_role` or a superuser). Check
the result with:

```sql
select jobname, schedule, command from cron.job;
select * from cron.job_run_details order by start_time desc limit 10;
```

## Safety properties

- Both maintenance functions take the same advisory xact lock as the sync RPCs
  for each affected owner and entity type, so a concurrent push or pull in that
  stream serialises against pruning. Cascade child locks are taken before the
  parent delete, in a fixed order, to avoid deadlocks between concurrent prunes.
- Tombstone pruning removes only expired tombstones
  (`deleted_at < now() - retention`); live rows are never touched.
  Create-operation pruning removes only expired receipts
  (`created_at < now() - retention`).
- Owners and streams with nothing purged keep their rows, tombstones, and
  `minimum_valid_revision`.
- Each owner is an independent unit of work inside the caller's transaction, so
  neither function writes receipts or consumes revisions, and both are safe to
  retry after a failure (a failed call rolls back as a unit).
- Both functions validate the entity type and retention interval null-safely
  and are executable only by `service_role`.
