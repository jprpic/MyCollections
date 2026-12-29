begin;

select plan(93);

-- The seed includes fresh tombstones for the local collector. Remove them inside
-- this rollback transaction so global prune counts never depend on seed age.
delete from public.collections
where owner_id = '50000000-0000-0000-0000-000000000001'
  and deleted_at is not null;

delete from public.bundles
where owner_id = '50000000-0000-0000-0000-000000000001'
  and deleted_at is not null;

-- ------------------------------------------------------- validation/auth
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '70000000-0000-0000-0000-0000000000a1',
                  true);

select throws_ok(
    $$ select public.sync_prune_tombstones('bundle', interval '1 hour') $$,
    '42501',
    null,
    'authenticated callers cannot prune tombstones'
);
select throws_ok(
    $$ select public.sync_prune_create_operations('bundle', interval '1 hour') $$,
    '42501',
    null,
    'authenticated callers cannot prune create operations'
);

reset role;
set local role anon;

select throws_ok(
    $$ select public.sync_prune_tombstones('bundle', interval '1 hour') $$,
    '42501',
    null,
    'anonymous callers cannot prune tombstones'
);
select throws_ok(
    $$ select public.sync_prune_create_operations('bundle', interval '1 hour') $$,
    '42501',
    null,
    'anonymous callers cannot prune create operations'
);

reset role;
set local role service_role;

select throws_ok(
    $$ select public.sync_prune_tombstones('unknown', interval '1 hour') $$,
    'P0001',
    'invalid entity type',
    'unknown entity types are rejected by tombstone pruning'
);
select throws_ok(
    $$ select public.sync_prune_tombstones(null::text, interval '1 hour') $$,
    'P0001',
    'invalid entity type',
    'a null entity type is rejected by tombstone pruning'
);
select throws_ok(
    $$ select public.sync_prune_tombstones('bundle', interval '-1 hour') $$,
    'P0001',
    'invalid retention interval',
    'negative retention is rejected by tombstone pruning'
);
select throws_ok(
    $$ select public.sync_prune_tombstones('bundle', null::interval) $$,
    'P0001',
    'invalid retention interval',
    'a null retention is rejected by tombstone pruning'
);
select throws_ok(
    $$ select public.sync_prune_create_operations('unknown', interval '1 hour') $$,
    'P0001',
    'invalid entity type',
    'unknown entity types are rejected by create operation pruning'
);
select throws_ok(
    $$ select public.sync_prune_create_operations(null::text, interval '1 hour') $$,
    'P0001',
    'invalid entity type',
    'a null entity type is rejected by create operation pruning'
);
select throws_ok(
    $$ select public.sync_prune_create_operations('bundle', interval '-1 hour') $$,
    'P0001',
    'invalid retention interval',
    'negative retention is rejected by create operation pruning'
);
select throws_ok(
    $$ select public.sync_prune_create_operations('bundle', null::interval) $$,
    'P0001',
    'invalid retention interval',
    'a null retention is rejected by create operation pruning'
);

reset role;

-- --------------------------------------------------------------- fixtures
insert into auth.users (id, email, raw_user_meta_data)
values
    ('70000000-0000-0000-0000-0000000000a1', 'prune-owner-a@example.test', '{}'),
    ('70000000-0000-0000-0000-0000000000b2', 'prune-owner-b@example.test', '{}');

-- Owner A has an expired profile tombstone; owner B has a fresh one.
update public.profiles
set deleted_at = now() - interval '2 hours', server_revision = 4
where id = '70000000-0000-0000-0000-0000000000a1';

update public.profiles
set deleted_at = now() - interval '5 minutes', server_revision = 4
where id = '70000000-0000-0000-0000-0000000000b2';

-- Bundles: live, expired tombstone, fresh tombstone, and another owner's fresh.
insert into public.bundles (
    id, owner_id, name, description, visibility, created_at, deleted_at, server_revision
)
values
    (
        '71000000-0000-0000-0000-000000000001',
        '70000000-0000-0000-0000-0000000000a1',
        'Live bundle', null, 'private', '2026-12-27T10:00:00Z', null, 1
    ),
    (
        '71000000-0000-0000-0000-000000000002',
        '70000000-0000-0000-0000-0000000000a1',
        'Expired bundle', null, 'private', '2026-12-27T10:01:00Z',
        now() - interval '2 hours', 3
    ),
    (
        '71000000-0000-0000-0000-000000000003',
        '70000000-0000-0000-0000-0000000000a1',
        'Fresh bundle', null, 'private', '2026-12-27T10:02:00Z',
        now() - interval '5 minutes', 4
    ),
    (
        '71000000-0000-0000-0000-0000000000b4',
        '70000000-0000-0000-0000-0000000000b2',
        'Other owner bundle', null, 'private', '2026-12-27T10:03:00Z',
        now() - interval '5 minutes', 5
    );

-- Collections: live, expired and fresh tombstones, a lingering reference to the
-- expired bundle, and another owner's fresh tombstone.
insert into public.collections (
    id, owner_id, name, description, visibility, bundle_id, bundle_position,
    created_at, deleted_at, server_revision
)
values
    (
        '72000000-0000-0000-0000-000000000001',
        '70000000-0000-0000-0000-0000000000a1',
        'Live collection', null, 'private', null, null,
        '2026-12-27T10:00:00Z', null, 1
    ),
    (
        '72000000-0000-0000-0000-000000000002',
        '70000000-0000-0000-0000-0000000000a1',
        'Expired collection', null, 'private', null, null,
        '2026-12-27T10:01:00Z', now() - interval '2 hours', 5
    ),
    (
        '72000000-0000-0000-0000-000000000003',
        '70000000-0000-0000-0000-0000000000a1',
        'Fresh collection', null, 'private', null, null,
        '2026-12-27T10:02:00Z', now() - interval '5 minutes', 6
    ),
    (
        '72000000-0000-0000-0000-000000000009',
        '70000000-0000-0000-0000-0000000000a1',
        'Tombstone in expired bundle', null, 'private',
        '71000000-0000-0000-0000-000000000002', 1,
        '2026-12-27T10:03:00Z', now() - interval '2 hours', 2
    ),
    (
        '72000000-0000-0000-0000-0000000000b2',
        '70000000-0000-0000-0000-0000000000b2',
        'Other owner collection', null, 'private', null, null,
        '2026-12-27T10:04:00Z', now() - interval '5 minutes', 5
    );

-- Columns: one live, expired column and entry tombstones under the live
-- collection, fresh child tombstones, another owner's fresh column, and a
-- column cascaded by the expired collection.
insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values,
    created_at, deleted_at, server_revision
)
values
    (
        '73000000-0000-0000-0000-000000000001',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000001',
        'Name', 'text', 1, null, '2026-12-27T10:00:00Z', null, 1
    ),
    (
        '73000000-0000-0000-0000-000000000002',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000001',
        'Old column', 'text', 2, null, '2026-12-27T10:00:00Z',
        now() - interval '2 hours', 4
    ),
    (
        '73000000-0000-0000-0000-000000000003',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000002',
        'Cascaded column', 'text', 1, null, '2026-12-27T10:00:00Z',
        now() - interval '2 hours', 4
    ),
    (
        '73000000-0000-0000-0000-000000000004',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000003',
        'Fresh column', 'text', 1, null, '2026-12-27T10:00:00Z',
        now() - interval '5 minutes', 3
    ),
    (
        '73000000-0000-0000-0000-0000000000b2',
        '70000000-0000-0000-0000-0000000000b2',
        '72000000-0000-0000-0000-0000000000b2',
        'Other owner column', 'text', 1, null, '2026-12-27T10:00:00Z',
        now() - interval '5 minutes', 3
    );

-- Entries.
insert into public.entries (
    id, owner_id, collection_id, created_at, deleted_at, server_revision
)
values
    (
        '74000000-0000-0000-0000-000000000001',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000001',
        '2026-12-27T10:00:00Z', null, 1
    ),
    (
        '74000000-0000-0000-0000-000000000002',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000001',
        '2026-12-27T10:01:00Z', now() - interval '2 hours', 4
    ),
    (
        '74000000-0000-0000-0000-000000000003',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000002',
        '2026-12-27T10:01:00Z', now() - interval '2 hours', 4
    ),
    (
        '74000000-0000-0000-0000-000000000004',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000003',
        '2026-12-27T10:02:00Z', now() - interval '5 minutes', 3
    ),
    (
        '74000000-0000-0000-0000-0000000000b2',
        '70000000-0000-0000-0000-0000000000b2',
        '72000000-0000-0000-0000-0000000000b2',
        '2026-12-27T10:02:00Z', now() - interval '5 minutes', 3
    );

-- Entry values: live cell, cells cascaded by column and entry pruning, a
-- standalone expired cell, fresh child cells, and another owner's fresh cell.
insert into public.entry_values (
    id, owner_id, collection_id, entry_id, column_id, value,
    created_at, deleted_at, server_revision
)
values
    (
        '75000000-0000-0000-0000-000000000001',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000001',
        '74000000-0000-0000-0000-000000000001',
        '73000000-0000-0000-0000-000000000001',
        '"Live"'::jsonb,
        '2026-12-27T10:00:00Z', null, 1
    ),
    (
        '75000000-0000-0000-0000-000000000002',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000001',
        '74000000-0000-0000-0000-000000000001',
        '73000000-0000-0000-0000-000000000002',
        '"Old column cell"'::jsonb,
        '2026-12-27T10:01:00Z', now() - interval '2 hours', 4
    ),
    (
        '75000000-0000-0000-0000-000000000003',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000001',
        '74000000-0000-0000-0000-000000000002',
        '73000000-0000-0000-0000-000000000001',
        '"Old entry cell"'::jsonb,
        '2026-12-27T10:02:00Z', now() - interval '2 hours', 4
    ),
    (
        '75000000-0000-0000-0000-000000000004',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000001',
        '74000000-0000-0000-0000-000000000001',
        '73000000-0000-0000-0000-000000000001',
        '"Standalone cell"'::jsonb,
        '2026-12-27T10:03:00Z', now() - interval '2 hours', 4
    ),
    (
        '75000000-0000-0000-0000-000000000005',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000002',
        '74000000-0000-0000-0000-000000000003',
        '73000000-0000-0000-0000-000000000003',
        '"Cascaded cell"'::jsonb,
        '2026-12-27T10:04:00Z', now() - interval '2 hours', 5
    ),
    (
        '75000000-0000-0000-0000-000000000006',
        '70000000-0000-0000-0000-0000000000a1',
        '72000000-0000-0000-0000-000000000003',
        '74000000-0000-0000-0000-000000000004',
        '73000000-0000-0000-0000-000000000004',
        '"Fresh cell"'::jsonb,
        '2026-12-27T10:05:00Z', now() - interval '5 minutes', 4
    ),
    (
        '75000000-0000-0000-0000-0000000000b2',
        '70000000-0000-0000-0000-0000000000b2',
        '72000000-0000-0000-0000-0000000000b2',
        '74000000-0000-0000-0000-0000000000b2',
        '73000000-0000-0000-0000-0000000000b2',
        '"Other owner cell"'::jsonb,
        '2026-12-27T10:05:00Z', now() - interval '5 minutes', 4
    );

-- Sync streams for both owners.
insert into public.sync_streams (
    owner_id, entity_type, high_water_revision, minimum_valid_revision
)
values
    ('70000000-0000-0000-0000-0000000000a1', 'bundle', 10, 0),
    ('70000000-0000-0000-0000-0000000000a1', 'collection', 10, 0),
    ('70000000-0000-0000-0000-0000000000a1', 'column', 10, 0),
    ('70000000-0000-0000-0000-0000000000a1', 'entry', 10, 0),
    ('70000000-0000-0000-0000-0000000000a1', 'entry_value', 10, 0),
    ('70000000-0000-0000-0000-0000000000a1', 'profile', 10, 0),
    ('70000000-0000-0000-0000-0000000000b2', 'bundle', 20, 1),
    ('70000000-0000-0000-0000-0000000000b2', 'collection', 20, 1),
    ('70000000-0000-0000-0000-0000000000b2', 'column', 20, 1),
    ('70000000-0000-0000-0000-0000000000b2', 'entry', 20, 1),
    ('70000000-0000-0000-0000-0000000000b2', 'entry_value', 20, 1),
    ('70000000-0000-0000-0000-0000000000b2', 'profile', 20, 1)
on conflict (owner_id, entity_type) do update
set
    high_water_revision = excluded.high_water_revision,
    minimum_valid_revision = excluded.minimum_valid_revision;

-- Create-operation receipts: expired and fresh for owner A, an expired receipt
-- for another type, and a fresh receipt for owner B.
insert into public.sync_create_operations (
    owner_id, entity_type, operation_id, payload_hash, entity_id, created_at
)
values
    (
        '70000000-0000-0000-0000-0000000000a1', 'bundle',
        '76000000-0000-0000-0000-000000000001', 'hash-expired',
        '79000000-0000-0000-0000-000000000001', now() - interval '2 hours'
    ),
    (
        '70000000-0000-0000-0000-0000000000a1', 'bundle',
        '76000000-0000-0000-0000-000000000002', 'hash-fresh',
        '79000000-0000-0000-0000-000000000002', now() - interval '5 minutes'
    ),
    (
        '70000000-0000-0000-0000-0000000000a1', 'collection',
        '76000000-0000-0000-0000-000000000003', 'hash-collection',
        '79000000-0000-0000-0000-000000000003', now() - interval '2 hours'
    ),
    (
        '70000000-0000-0000-0000-0000000000b2', 'bundle',
        '76000000-0000-0000-0000-0000000000b4', 'hash-other-owner',
        '79000000-0000-0000-0000-0000000000b4', now() - interval '5 minutes'
    );

-- ------------------------------------------------ no-op prunes keep rows
set local role service_role;

select is(
    (select public.sync_prune_tombstones('bundle', interval '3 hours')),
    0::bigint,
    'tombstones newer than the retention window are not pruned'
);

reset role;
select is(
    (select count(*)::integer from public.bundles
     where id = '71000000-0000-0000-0000-000000000002'),
    1,
    'nothing is deleted by a no-op tombstone prune'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'),
    0::bigint,
    'a no-op tombstone prune leaves stream minimums unchanged'
);

set local role service_role;
select is(
    (select public.sync_prune_create_operations('bundle', interval '3 hours')),
    0::bigint,
    'create operation receipts newer than the retention window are not pruned'
);

reset role;
select is(
    (select count(*)::integer from public.sync_create_operations
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'),
    2,
    'a no-op receipt prune keeps receipts'
);

-- ---------------------------------------------------- bundle tombstone prune
set local role service_role;
select is(
    (select public.sync_prune_tombstones('bundle', interval '1 hour')),
    1::bigint,
    'the expired bundle tombstone is pruned'
);

reset role;
select is(
    (select count(*)::integer from public.bundles
     where id = '71000000-0000-0000-0000-000000000002'),
    0,
    'the expired bundle tombstone is removed'
);
select is(
    (select count(*)::integer from public.bundles
     where id = '71000000-0000-0000-0000-000000000003'),
    1,
    'the fresh bundle tombstone is retained'
);
select is(
    (select count(*)::integer from public.bundles
     where id = '71000000-0000-0000-0000-0000000000b4'),
    1,
    'another owner''s fresh bundle tombstone is retained'
);
select is(
    (select count(*)::integer from public.bundles
     where id = '71000000-0000-0000-0000-000000000001'),
    1,
    'the live bundle is untouched'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'),
    10::bigint,
    'the affected bundle stream advances to its high water'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'collection'),
    0::bigint,
    'unrelated streams of the same owner keep their minimum'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000b2'
       and entity_type = 'bundle'),
    1::bigint,
    'an unaffected owner keeps its bundle minimum'
);
select is(
    (select bundle_id from public.collections
     where id = '72000000-0000-0000-0000-000000000009'),
    null::uuid,
    'a lingering tombstoned collection reference is cleared'
);
select is(
    (select bundle_position from public.collections
     where id = '72000000-0000-0000-0000-000000000009'),
    null::integer,
    'the lingering reference position is cleared with it'
);

set local role service_role;
select is(
    (select public.sync_prune_tombstones('bundle', interval '1 hour')),
    0::bigint,
    'repeating bundle pruning is idempotent'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '70000000-0000-0000-0000-0000000000a1',
                  true);
select is(
    (select public.sync_pull_delta(
        '70000000-0000-0000-0000-0000000000a1', 'bundle', 0
    )->>'status'),
    'cursor_expired',
    'a cursor below the advanced minimum receives cursor_expired'
);
select is(
    (select public.sync_pull_delta(
        '70000000-0000-0000-0000-0000000000a1', 'bundle', 10
    )->>'status'),
    'ok',
    'a current cursor remains valid after pruning'
);
select is(
    (select jsonb_array_length(
        public.sync_pull_delta(
            '70000000-0000-0000-0000-0000000000a1', 'bundle', 10
        )->'entities'
    )),
    0,
    'a current cursor receives no pruned rows'
);
select is(
    (select jsonb_array_length(
        public.sync_pull_snapshot(
            '70000000-0000-0000-0000-0000000000a1', 'bundle'
        )->'entities'
    )),
    1,
    'a snapshot returns the unchanged live bundle set'
);

reset role;

-- ------------------------------------------------- collection tombstone prune
set local role service_role;
select is(
    (select public.sync_prune_tombstones('collection', interval '1 hour')),
    2::bigint,
    'expired collection tombstones are pruned'
);

reset role;
select is(
    (select count(*)::integer from public.collections
     where id = '72000000-0000-0000-0000-000000000002'),
    0,
    'the expired collection tombstone is removed'
);
select is(
    (select count(*)::integer from public.columns
     where id = '73000000-0000-0000-0000-000000000003'),
    0,
    'the collection tombstone cascades its column rows'
);
select is(
    (select count(*)::integer from public.entries
     where id = '74000000-0000-0000-0000-000000000003'),
    0,
    'the collection tombstone cascades its entry rows'
);
select is(
    (select count(*)::integer from public.entry_values
     where id = '75000000-0000-0000-0000-000000000005'),
    0,
    'the collection tombstone cascades its cell rows'
);
select is(
    (select count(*)::integer from public.collections
     where id = '72000000-0000-0000-0000-000000000003'),
    1,
    'the fresh collection tombstone is retained'
);
select is(
    (select count(*)::integer from public.columns
     where id = '73000000-0000-0000-0000-000000000004'),
    1,
    'a fresh child column tombstone is retained'
);
select is(
    (select count(*)::integer from public.collections
     where id = '72000000-0000-0000-0000-0000000000b2'),
    1,
    'another owner''s collection tombstone is retained'
);
select is(
    (select count(*)::integer from public.columns
     where id = '73000000-0000-0000-0000-0000000000b2'),
    1,
    'another owner''s child column tombstone is retained'
);
select is(
    (select count(*)::integer from public.collections
     where id = '72000000-0000-0000-0000-000000000001'),
    1,
    'the live collection is untouched'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'collection'),
    10::bigint,
    'the collection stream advances to its high water'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'column'),
    10::bigint,
    'the cascaded column stream advances'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry'),
    10::bigint,
    'the cascaded entry stream advances'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry_value'),
    10::bigint,
    'the cascaded entry_value stream advances'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'profile'),
    0::bigint,
    'a non-cascade stream keeps its minimum'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000b2'
       and entity_type = 'collection'),
    1::bigint,
    'an unaffected owner keeps its collection minimum'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000b2'
       and entity_type = 'column'),
    1::bigint,
    'an unaffected owner keeps its column minimum'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '70000000-0000-0000-0000-0000000000a1',
                  true);
select is(
    (select jsonb_array_length(
        public.sync_pull_snapshot(
            '70000000-0000-0000-0000-0000000000a1', 'collection'
        )->'entities'
    )),
    1,
    'the collection snapshot is unchanged after pruning'
);
select is(
    (select jsonb_array_length(
        public.sync_pull_snapshot(
            '70000000-0000-0000-0000-0000000000a1', 'column'
        )->'entities'
    )),
    1,
    'the column snapshot is unchanged after pruning'
);
select is(
    (select jsonb_array_length(
        public.sync_pull_snapshot(
            '70000000-0000-0000-0000-0000000000a1', 'entry'
        )->'entities'
    )),
    1,
    'the entry snapshot is unchanged after pruning'
);
select is(
    (select jsonb_array_length(
        public.sync_pull_snapshot(
            '70000000-0000-0000-0000-0000000000a1', 'entry_value'
        )->'entities'
    )),
    1,
    'the entry_value snapshot is unchanged after pruning'
);

reset role;

-- --------------------------------------------------- column tombstone prune
set local role service_role;
select is(
    (select public.sync_prune_tombstones('column', interval '1 hour')),
    1::bigint,
    'the expired column tombstone is pruned'
);

reset role;
select is(
    (select count(*)::integer from public.columns
     where id = '73000000-0000-0000-0000-000000000002'),
    0,
    'the expired column tombstone is removed'
);
select is(
    (select count(*)::integer from public.entry_values
     where id = '75000000-0000-0000-0000-000000000002'),
    0,
    'the column tombstone cascades its cell rows'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'column'),
    10::bigint,
    'the column stream stays at its high water'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry_value'),
    10::bigint,
    'the cascaded entry_value stream stays at its high water'
);
select is(
    (select count(*)::integer from public.columns
     where id = '73000000-0000-0000-0000-000000000004'),
    1,
    'fresh column tombstones are retained'
);

-- ---------------------------------------------------- entry tombstone prune
set local role service_role;
select is(
    (select public.sync_prune_tombstones('entry', interval '1 hour')),
    1::bigint,
    'the expired entry tombstone is pruned'
);

reset role;
select is(
    (select count(*)::integer from public.entries
     where id = '74000000-0000-0000-0000-000000000002'),
    0,
    'the expired entry tombstone is removed'
);
select is(
    (select count(*)::integer from public.entry_values
     where id = '75000000-0000-0000-0000-000000000003'),
    0,
    'the entry tombstone cascades its cell rows'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry'),
    10::bigint,
    'the entry stream stays at its high water'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry_value'),
    10::bigint,
    'the entry cascade keeps entry_value at its high water'
);

-- ---------------------------------------------- entry_value tombstone prune
set local role service_role;
select is(
    (select public.sync_prune_tombstones('entry_value', interval '1 hour')),
    1::bigint,
    'the expired entry value tombstone is pruned'
);

reset role;
select is(
    (select count(*)::integer from public.entry_values
     where id = '75000000-0000-0000-0000-000000000004'),
    0,
    'the expired entry value tombstone is removed'
);
select is(
    (select count(*)::integer from public.entry_values
     where id = '75000000-0000-0000-0000-000000000001'),
    1,
    'the live entry value is untouched'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry_value'),
    10::bigint,
    'the entry_value stream stays at its high water'
);

set local role service_role;
select is(
    (select public.sync_prune_tombstones('entry_value', interval '1 hour')),
    0::bigint,
    'repeating entry value pruning is idempotent'
);

-- -------------------------------------------------- profile tombstone prune
select is(
    (select public.sync_prune_tombstones('profile', interval '1 hour')),
    1::bigint,
    'the expired profile tombstone is pruned'
);

reset role;
select is(
    (select count(*)::integer from public.profiles
     where id = '70000000-0000-0000-0000-0000000000a1'),
    0,
    'the expired profile tombstone is removed'
);
select is(
    (select count(*)::integer from public.profiles
     where id = '70000000-0000-0000-0000-0000000000b2'),
    1,
    'the fresh profile tombstone is retained'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'profile'),
    10::bigint,
    'the profile stream advances to its high water'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000b2'
       and entity_type = 'profile'),
    1::bigint,
    'an unaffected owner keeps its profile minimum'
);

-- ----------------------------------------------------- live rows untouched
select is(
    (select count(*)::integer from public.bundles
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and deleted_at is null),
    1,
    'live bundles are never pruned'
);
select is(
    (select count(*)::integer from public.collections
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and deleted_at is null),
    1,
    'live collections are never pruned'
);
select is(
    (select count(*)::integer from public.columns
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and deleted_at is null),
    1,
    'live columns are never pruned'
);
select is(
    (select count(*)::integer from public.entries
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and deleted_at is null),
    1,
    'live entries are never pruned'
);
select is(
    (select count(*)::integer from public.entry_values
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and deleted_at is null),
    1,
    'live entry values are never pruned'
);

-- --------------------------------------------- create-operation receipt prune
set local role service_role;
select is(
    (select public.sync_prune_create_operations('bundle', interval '1 hour')),
    1::bigint,
    'the expired bundle create receipt is pruned'
);

reset role;
select is(
    (select count(*)::integer from public.sync_create_operations
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'
       and operation_id = '76000000-0000-0000-0000-000000000001'),
    0,
    'the expired receipt is removed'
);
select is(
    (select count(*)::integer from public.sync_create_operations
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'
       and operation_id = '76000000-0000-0000-0000-000000000002'),
    1,
    'the fresh receipt is retained'
);
select is(
    (select count(*)::integer from public.sync_create_operations
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'collection'
       and operation_id = '76000000-0000-0000-0000-000000000003'),
    1,
    'a receipt for another entity type is retained'
);
select is(
    (select count(*)::integer from public.sync_create_operations
     where owner_id = '70000000-0000-0000-0000-0000000000b2'
       and entity_type = 'bundle'
       and operation_id = '76000000-0000-0000-0000-0000000000b4'),
    1,
    'another owner keeps its receipt'
);
select is(
    (select minimum_valid_revision from public.sync_streams
     where owner_id = '70000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'),
    10::bigint,
    'receipt pruning leaves the stream minimum unchanged'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '70000000-0000-0000-0000-0000000000a1',
                  true);
select is(
    (select jsonb_array_length(
        public.sync_pull_snapshot(
            '70000000-0000-0000-0000-0000000000a1', 'bundle'
        )->'entities'
    )),
    1,
    'receipt pruning leaves live entities unchanged'
);

reset role;
set local role service_role;
select is(
    (select public.sync_prune_create_operations('bundle', interval '1 hour')),
    0::bigint,
    'repeating receipt pruning is idempotent'
);

-- ------------------------------------------ retry with a pruned receipt
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '70000000-0000-0000-0000-0000000000a1',
                  true);

select is(
    (select public.sync_create_entity(
        '70000000-0000-0000-0000-0000000000a1',
        'bundle',
        '71000000-0000-0000-0000-0000000000c1',
        '76000000-0000-0000-0000-0000000000c1',
        '{"name":"Retry bundle","description":null,"visibility":"private","createdAt":"2026-12-28T10:00:00Z"}'::jsonb
    )->>'status'),
    'created',
    'a create stores a receipt and creates the bundle'
);
select is(
    (select public.sync_create_entity(
        '70000000-0000-0000-0000-0000000000a1',
        'bundle',
        '71000000-0000-0000-0000-0000000000c1',
        '76000000-0000-0000-0000-0000000000c1',
        '{"name":"Retry bundle","description":null,"visibility":"private","createdAt":"2026-12-28T10:00:00Z"}'::jsonb
    )->>'status'),
    'idempotent',
    'an immediate retry with a retained receipt returns idempotent'
);

reset role;
update public.sync_create_operations
set created_at = now() - interval '2 hours'
where owner_id = '70000000-0000-0000-0000-0000000000a1'
  and entity_type = 'bundle'
  and operation_id = '76000000-0000-0000-0000-0000000000c1';

set local role service_role;
select is(
    (select public.sync_prune_create_operations('bundle', interval '1 hour')),
    1::bigint,
    'the backdated receipt is pruned'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '70000000-0000-0000-0000-0000000000a1',
                  true);

select is(
    (select public.sync_create_entity(
        '70000000-0000-0000-0000-0000000000a1',
        'bundle',
        '71000000-0000-0000-0000-0000000000c1',
        '76000000-0000-0000-0000-0000000000c1',
        '{"name":"Retry bundle","description":null,"visibility":"private","createdAt":"2026-12-28T10:00:00Z"}'::jsonb
    )->>'status'),
    'updated',
    'a retry after receipt pruning re-applies over the live id as an update'
);

reset role;
select is(
    (select count(*)::integer from public.bundles
     where id = '71000000-0000-0000-0000-0000000000c1'),
    1,
    'the pruned-receipt retry does not duplicate the bundle'
);

set local role service_role;
select is(
    (select public.sync_prune_create_operations('bundle', interval '1 hour')),
    0::bigint,
    'a final receipt prune is idempotent'
);

reset role;

select * from finish();
rollback;
