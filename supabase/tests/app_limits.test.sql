begin;

select plan(46);

insert into auth.users (id, email, raw_user_meta_data)
values
    ('51000000-0000-0000-0000-0000000000b1', 'limits-bundles@example.test', '{}'),
    ('51000000-0000-0000-0000-0000000000c1', 'limits-collections@example.test', '{}'),
    ('51000000-0000-0000-0000-0000000000d1', 'limits-columns@example.test', '{}'),
    ('51000000-0000-0000-0000-0000000000e1', 'limits-entries@example.test', '{}');

-- ------------------------------------------------------------------ table & seed
select has_table('public', 'app_limits', 'app_limits config table exists');

select is(
    (select value from public.app_limits where key = 'max_entries_per_collection'),
    10000,
    'max_entries_per_collection is seeded to 10000'
);
select is(
    (select value from public.app_limits where key = 'max_columns_per_collection'),
    10,
    'max_columns_per_collection is seeded to 10'
);
select is(
    (select value from public.app_limits where key = 'max_collections_per_bundle'),
    10,
    'max_collections_per_bundle is seeded to 10'
);
select is(
    (select value from public.app_limits where key = 'max_bundles_per_user'),
    10,
    'max_bundles_per_user is seeded to 10'
);

-- ------------------------------------------------------------------ role grants
set local role anon;

select is(
    (select count(*)::integer from public.app_limits),
    4,
    'the anonymous role can select app_limits'
);
select throws_ok(
    $$ insert into public.app_limits (key, value) values ('max_bundles_per_user', 5) $$,
    '42501',
    null,
    'the anonymous role cannot insert app_limits'
);
select throws_ok(
    $$ update public.app_limits set value = 5 where key = 'max_bundles_per_user' $$,
    '42501',
    null,
    'the anonymous role cannot update app_limits'
);
select throws_ok(
    $$ delete from public.app_limits where key = 'max_bundles_per_user' $$,
    '42501',
    null,
    'the anonymous role cannot delete app_limits'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '51000000-0000-0000-0000-0000000000b1', true);

select is(
    (select count(*)::integer from public.app_limits),
    4,
    'an authenticated role can select app_limits'
);
select throws_ok(
    $$ insert into public.app_limits (key, value) values ('max_bundles_per_user', 5) $$,
    '42501',
    null,
    'an authenticated role cannot insert app_limits'
);
select throws_ok(
    $$ update public.app_limits set value = 5 where key = 'max_bundles_per_user' $$,
    '42501',
    null,
    'an authenticated role cannot update app_limits'
);
select throws_ok(
    $$ delete from public.app_limits where key = 'max_bundles_per_user' $$,
    '42501',
    null,
    'an authenticated role cannot delete app_limits'
);
select throws_ok(
    $$ select public.sync_require_below_limit('max_bundles_per_user', 0) $$,
    '42501',
    null,
    'an authenticated role cannot execute the internal limit helper'
);

-- ------------------------------------------------------------------ fixtures and lowered limits
reset role;

update public.app_limits
set value = 2
where key in (
    'max_entries_per_collection',
    'max_columns_per_collection',
    'max_collections_per_bundle',
    'max_bundles_per_user'
);

-- Tombstoned rows for every limited type must not count toward a cap.
insert into public.bundles (id, owner_id, name, visibility, created_at, deleted_at)
values (
    '52000000-0000-0000-0000-0000000000b0',
    '51000000-0000-0000-0000-0000000000b1',
    'Tombstoned bundle',
    'private',
    '2026-12-27T10:00:00Z',
    now()
);

insert into public.bundles (id, owner_id, name, visibility, created_at)
values (
    '52000000-0000-0000-0000-0000000000c1',
    '51000000-0000-0000-0000-0000000000c1',
    'Bundle C',
    'private',
    '2026-12-27T10:00:00Z'
);
insert into public.collections (
    id, owner_id, name, visibility, bundle_id, bundle_position, created_at, deleted_at
)
values (
    '53000000-0000-0000-0000-0000000000c0',
    '51000000-0000-0000-0000-0000000000c1',
    'Tombstoned collection',
    'private',
    '52000000-0000-0000-0000-0000000000c1',
    1,
    '2026-12-27T10:00:00Z',
    now()
);

insert into public.collections (id, owner_id, name, visibility, created_at)
values (
    '53000000-0000-0000-0000-0000000000d1',
    '51000000-0000-0000-0000-0000000000d1',
    'Collection D',
    'private',
    '2026-12-27T10:00:00Z'
);
insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values,
    created_at, deleted_at
)
values (
    '54000000-0000-0000-0000-0000000000d0',
    '51000000-0000-0000-0000-0000000000d1',
    '53000000-0000-0000-0000-0000000000d1',
    'Tombstoned column',
    'text',
    1,
    null,
    '2026-12-27T10:00:00Z',
    now()
);

insert into public.collections (id, owner_id, name, visibility, created_at)
values (
    '53000000-0000-0000-0000-0000000000e1',
    '51000000-0000-0000-0000-0000000000e1',
    'Collection E',
    'private',
    '2026-12-27T10:00:00Z'
);
insert into public.entries (id, owner_id, collection_id, created_at, deleted_at)
values (
    '54000000-0000-0000-0000-0000000000e0',
    '51000000-0000-0000-0000-0000000000e1',
    '53000000-0000-0000-0000-0000000000e1',
    '2026-12-27T10:00:00Z',
    now()
);

set local role authenticated;

-- ------------------------------------------------------------------ bundles per user
select set_config('request.jwt.claim.sub', '51000000-0000-0000-0000-0000000000b1', true);

create temp table limit_results (
    label text primary key,
    result jsonb
);

insert into limit_results (label, result)
values (
    'bundle1',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000b1',
        'bundle',
        '55000000-0000-0000-0000-0000000000b1',
        '56000000-0000-0000-0000-000000000001',
        '{"name":"Bundle 1","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'bundle1'),
    'created',
    'a bundle create below the bundles-per-user cap succeeds'
);

insert into limit_results (label, result)
values (
    'bundle2',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000b1',
        'bundle',
        '55000000-0000-0000-0000-0000000000b2',
        '56000000-0000-0000-0000-000000000002',
        '{"name":"Bundle 2","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'bundle2'),
    'created',
    'a bundle create up to the cap succeeds and a tombstoned bundle is not counted'
);

insert into limit_results (label, result)
values (
    'bundle2_retry',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000b1',
        'bundle',
        '55000000-0000-0000-0000-0000000000b2',
        '56000000-0000-0000-0000-000000000002',
        '{"name":"Bundle 2","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'bundle2_retry'),
    'idempotent',
    'an identical idempotent retry at the cap returns the receipt without a limit check'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '51000000-0000-0000-0000-0000000000b1',
           'bundle',
           '55000000-0000-0000-0000-0000000000b3',
           '56000000-0000-0000-0000-000000000003',
           '{"name":"Bundle 3","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'bundle limit reached: 2 bundles per user',
    'a bundle create at the bundles-per-user cap is rejected with the configured value'
);
select is(
    (select count(*)::integer
     from public.bundles
     where owner_id = '51000000-0000-0000-0000-0000000000b1'
       and deleted_at is null),
    2,
    'the rejected bundle create leaves no live bundle row'
);
reset role;
select is(
    (select count(*)::integer
     from public.sync_create_operations
     where owner_id = '51000000-0000-0000-0000-0000000000b1'
       and entity_id = '55000000-0000-0000-0000-0000000000b3'),
    0,
    'the rejected bundle create leaves no operation receipt'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '51000000-0000-0000-0000-0000000000b1', true);

insert into limit_results (label, result)
values (
    'bundle2_update',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000b1',
        'bundle',
        '55000000-0000-0000-0000-0000000000b2',
        '56000000-0000-0000-0000-000000000004',
        '{"name":"Bundle 2 updated","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'bundle2_update'),
    'updated',
    'a create over an existing live bundle id at the cap succeeds as an update'
);
select is(
    (select result->'fields'->>'name' from limit_results where label = 'bundle2_update'),
    'Bundle 2 updated',
    'the create-over-live-id path updates the bundle fields at the cap'
);

-- ------------------------------------------------------------------ collections per bundle
select set_config('request.jwt.claim.sub', '51000000-0000-0000-0000-0000000000c1', true);

insert into limit_results (label, result)
values (
    'collection1',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000c1',
        'collection',
        '55000000-0000-0000-0000-0000000000c1',
        '56000000-0000-0000-0000-000000000011',
        '{"name":"C1","description":null,"visibility":"private","bundleId":"52000000-0000-0000-0000-0000000000c1","bundlePosition":1,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'collection1'),
    'created',
    'a collection create in a bundle below the member cap succeeds'
);

insert into limit_results (label, result)
values (
    'collection2',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000c1',
        'collection',
        '55000000-0000-0000-0000-0000000000c2',
        '56000000-0000-0000-0000-000000000012',
        '{"name":"C2","description":null,"visibility":"private","bundleId":"52000000-0000-0000-0000-0000000000c1","bundlePosition":2,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'collection2'),
    'created',
    'a collection create up to the member cap succeeds and a tombstoned member is not counted'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '51000000-0000-0000-0000-0000000000c1',
           'collection',
           '55000000-0000-0000-0000-0000000000c3',
           '56000000-0000-0000-0000-000000000013',
           '{"name":"C3","description":null,"visibility":"private","bundleId":"52000000-0000-0000-0000-0000000000c1","bundlePosition":3,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'bundle collection limit reached: 2 collections per bundle',
    'a collection create at the member cap is rejected with the configured value'
);
select is(
    (select count(*)::integer
     from public.collections
     where bundle_id = '52000000-0000-0000-0000-0000000000c1'
       and deleted_at is null),
    2,
    'the rejected collection create leaves no live member row'
);

insert into limit_results (label, result)
values (
    'collection2_update',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000c1',
        'collection',
        '55000000-0000-0000-0000-0000000000c2',
        '56000000-0000-0000-0000-000000000014',
        '{"name":"C2 updated","description":null,"visibility":"private","bundleId":"52000000-0000-0000-0000-0000000000c1","bundlePosition":2,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'collection2_update'),
    'updated',
    'a create over an existing live member id at the cap succeeds as an update'
);

insert into limit_results (label, result)
values (
    'collection_standalone',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000c1',
        'collection',
        '55000000-0000-0000-0000-0000000000c4',
        '56000000-0000-0000-0000-000000000015',
        '{"name":"Standalone","description":null,"visibility":"private","bundleId":null,"bundlePosition":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'collection_standalone'),
    'created',
    'a standalone collection is not restricted by the bundle member cap'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '51000000-0000-0000-0000-0000000000c1',
           'collection',
           '55000000-0000-0000-0000-0000000000c4',
           '56000000-0000-0000-0000-000000000016',
           'bundleId',
           '"52000000-0000-0000-0000-0000000000c1"'::jsonb
       ) $$,
    'P0001',
    'bundle collection limit reached: 2 collections per bundle',
    'a patch moving a collection into a full bundle is rejected with the configured value'
);
select is(
    (select bundle_id
     from public.collections
     where id = '55000000-0000-0000-0000-0000000000c4'),
    null,
    'the rejected membership patch leaves the collection standalone'
);
select is(
    public.sync_patch_entity(
        '51000000-0000-0000-0000-0000000000c1',
        'collection',
        '55000000-0000-0000-0000-0000000000c1',
        '56000000-0000-0000-0000-000000000017',
        'bundleId',
        '"52000000-0000-0000-0000-0000000000c1"'::jsonb
    )->>'status',
    'patched',
    'a patch that leaves bundle membership unchanged succeeds at the cap'
);

-- ------------------------------------------------------------------ columns per collection
select set_config('request.jwt.claim.sub', '51000000-0000-0000-0000-0000000000d1', true);

insert into limit_results (label, result)
values (
    'column1',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000d1',
        'column',
        '55000000-0000-0000-0000-0000000000d1',
        '56000000-0000-0000-0000-000000000021',
        '{"collectionId":"53000000-0000-0000-0000-0000000000d1","label":"K1","dataType":"text","position":1,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'column1'),
    'created',
    'a column create below the column cap succeeds'
);

insert into limit_results (label, result)
values (
    'column2',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000d1',
        'column',
        '55000000-0000-0000-0000-0000000000d2',
        '56000000-0000-0000-0000-000000000022',
        '{"collectionId":"53000000-0000-0000-0000-0000000000d1","label":"K2","dataType":"text","position":2,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'column2'),
    'created',
    'a column create up to the column cap succeeds and a tombstoned column is not counted'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '51000000-0000-0000-0000-0000000000d1',
           'column',
           '55000000-0000-0000-0000-0000000000d3',
           '56000000-0000-0000-0000-000000000023',
           '{"collectionId":"53000000-0000-0000-0000-0000000000d1","label":"K3","dataType":"text","position":3,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'collection column limit reached: 2 columns per collection',
    'a column create at the column cap is rejected with the configured value'
);
select is(
    (select count(*)::integer
     from public.columns
     where collection_id = '53000000-0000-0000-0000-0000000000d1'
       and deleted_at is null),
    2,
    'the rejected column create leaves no live column row'
);

insert into limit_results (label, result)
values (
    'column2_update',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000d1',
        'column',
        '55000000-0000-0000-0000-0000000000d2',
        '56000000-0000-0000-0000-000000000024',
        '{"collectionId":"53000000-0000-0000-0000-0000000000d1","label":"K2 updated","dataType":"text","position":2,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'column2_update'),
    'updated',
    'a create over an existing live column id at the cap succeeds as an update'
);

insert into limit_results (label, result)
values (
    'column_missing_parent',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000d1',
        'column',
        '55000000-0000-0000-0000-0000000000d4',
        '56000000-0000-0000-0000-000000000025',
        '{"collectionId":"59999999-0000-0000-0000-000000000001","label":"K4","dataType":"text","position":1,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'column_missing_parent'),
    'dropped',
    'a column create with a missing parent returns dropped instead of a limit error'
);

-- ------------------------------------------------------------------ entries per collection
select set_config('request.jwt.claim.sub', '51000000-0000-0000-0000-0000000000e1', true);

insert into limit_results (label, result)
values (
    'entry1',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000e1',
        'entry',
        '55000000-0000-0000-0000-0000000000e1',
        '56000000-0000-0000-0000-000000000031',
        '{"collectionId":"53000000-0000-0000-0000-0000000000e1","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'entry1'),
    'created',
    'an entry create below the entry cap succeeds'
);

insert into limit_results (label, result)
values (
    'entry2',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000e1',
        'entry',
        '55000000-0000-0000-0000-0000000000e2',
        '56000000-0000-0000-0000-000000000032',
        '{"collectionId":"53000000-0000-0000-0000-0000000000e1","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'entry2'),
    'created',
    'an entry create up to the entry cap succeeds and a tombstoned entry is not counted'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '51000000-0000-0000-0000-0000000000e1',
           'entry',
           '55000000-0000-0000-0000-0000000000e3',
           '56000000-0000-0000-0000-000000000033',
           '{"collectionId":"53000000-0000-0000-0000-0000000000e1","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'collection entry limit reached: 2 entries per collection',
    'an entry create at the entry cap is rejected with the configured value'
);
select is(
    (select count(*)::integer
     from public.entries
     where collection_id = '53000000-0000-0000-0000-0000000000e1'
       and deleted_at is null),
    2,
    'the rejected entry create leaves no live entry row'
);

insert into limit_results (label, result)
values (
    'entry2_update',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000e1',
        'entry',
        '55000000-0000-0000-0000-0000000000e2',
        '56000000-0000-0000-0000-000000000034',
        '{"collectionId":"53000000-0000-0000-0000-0000000000e1","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'entry2_update'),
    'updated',
    'a create over an existing live entry id at the cap succeeds as an update'
);

insert into limit_results (label, result)
values (
    'entry_missing_parent',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000e1',
        'entry',
        '55000000-0000-0000-0000-0000000000e4',
        '56000000-0000-0000-0000-000000000035',
        '{"collectionId":"59999999-0000-0000-0000-000000000001","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'entry_missing_parent'),
    'dropped',
    'an entry create with a missing parent returns dropped instead of a limit error'
);

-- ------------------------------------------------------------------ changed limit value
reset role;
update public.app_limits set value = 3 where key = 'max_bundles_per_user';
set local role authenticated;
select set_config('request.jwt.claim.sub', '51000000-0000-0000-0000-0000000000b1', true);

insert into limit_results (label, result)
values (
    'bundle4',
    public.sync_create_entity(
        '51000000-0000-0000-0000-0000000000b1',
        'bundle',
        '55000000-0000-0000-0000-0000000000b4',
        '56000000-0000-0000-0000-000000000005',
        '{"name":"Bundle 4","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);
select is(
    (select result->>'status' from limit_results where label = 'bundle4'),
    'created',
    'raising the configured bundle limit allows a create that was previously blocked'
);
select throws_ok(
    $$ select public.sync_create_entity(
           '51000000-0000-0000-0000-0000000000b1',
           'bundle',
           '55000000-0000-0000-0000-0000000000b5',
           '56000000-0000-0000-0000-000000000006',
           '{"name":"Bundle 5","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'bundle limit reached: 3 bundles per user',
    'the rejection message uses the updated configured bundle limit'
);

-- ------------------------------------------------------------------ missing config row
reset role;
delete from public.app_limits where key = 'max_entries_per_collection';
set local role authenticated;
select set_config('request.jwt.claim.sub', '51000000-0000-0000-0000-0000000000e1', true);

select throws_ok(
    $$ select public.sync_create_entity(
           '51000000-0000-0000-0000-0000000000e1',
           'entry',
           '55000000-0000-0000-0000-0000000000e5',
           '56000000-0000-0000-0000-000000000036',
           '{"collectionId":"53000000-0000-0000-0000-0000000000e1","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'limit not configured: max_entries_per_collection',
    'a missing app_limits row fails closed with a clear error'
);

select * from finish();
rollback;
