begin;

select plan(120);

insert into auth.users (id, email, raw_user_meta_data)
values
    ('30000000-0000-0000-0000-0000000000a1', 'create-owner-a@example.test', '{}'),
    ('30000000-0000-0000-0000-0000000000b2', 'create-owner-b@example.test', '{}'),
    ('30000000-0000-0000-0000-0000000000c3', 'create-owner-c@example.test', '{}');

-- Owner B fixtures for cross-owner checks.
insert into public.bundles (id, owner_id, name, visibility, created_at)
values (
    '31000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000b2',
    'Owner B bundle',
    'private',
    '2026-12-27T10:00:00Z'
);

insert into public.collections (
    id, owner_id, name, visibility, bundle_id, bundle_position, created_at
)
values (
    '32000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000b2',
    'Owner B collection',
    'private',
    '31000000-0000-0000-0000-0000000000b1',
    1,
    '2026-12-27T10:00:00Z'
);

insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values, created_at
)
values (
    '33000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000b2',
    '32000000-0000-0000-0000-0000000000b1',
    'Name',
    'text',
    1,
    null,
    '2026-12-27T10:00:00Z'
);

insert into public.entries (id, owner_id, collection_id, created_at)
values (
    '34000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000b2',
    '32000000-0000-0000-0000-0000000000b1',
    '2026-12-27T10:00:00Z'
);

-- Owner A tombstoned fixtures.
insert into public.bundles (
    id, owner_id, name, visibility, created_at, deleted_at
)
values (
    '31000000-0000-0000-0000-000000000004',
    '30000000-0000-0000-0000-0000000000a1',
    'Gone',
    'private',
    '2026-12-27T10:00:00Z',
    now()
);

insert into public.collections (
    id, owner_id, name, visibility, created_at, deleted_at
)
values (
    '32000000-0000-0000-0000-000000000004',
    '30000000-0000-0000-0000-0000000000a1',
    'Gone collection',
    'private',
    '2026-12-27T10:00:00Z',
    now()
);

-- Owner C starts without a profile row so the create path inserts one.
delete from public.profiles
where id = '30000000-0000-0000-0000-0000000000c3';

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '30000000-0000-0000-0000-0000000000a1',
                  true);

create temp table sync_results (
    label text primary key,
    result jsonb
);

-- ---------------------------------------------------------------- bundle
insert into sync_results (label, result)
values (
    'bundle1',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000001',
        '{"name":"  Vinyls  ","description":"  Records  ","visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'bundle1'),
    'created',
    'a valid bundle create returns created'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'bundle1'),
    1::bigint,
    'a bundle create gets revision 1 on its stream'
);
select ok(
    (
        select result->'fields'->>'name' = 'Vinyls'
            and result->'fields'->>'description' = 'Records'
            and result->'fields'->>'visibility' = 'private'
        from sync_results
        where label = 'bundle1'
    ),
    'bundle fields are trimmed and canonical'
);
select is(
    (select count(*)::integer
     from public.bundles
     where id = '31000000-0000-0000-0000-000000000001'
       and owner_id = '30000000-0000-0000-0000-0000000000a1'),
    1,
    'the bundle row is stored for the owner'
);

insert into sync_results (label, result)
values (
    'bundle1_retry',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000001',
        '{"name":"  Vinyls  ","description":"  Records  ","visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'bundle1_retry'),
    'idempotent',
    'an identical retry with the same operation id is idempotent'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'bundle1_retry'),
    1::bigint,
    'an idempotent retry returns the stored revision'
);
select is(
    (select result->'fields'->>'name' from sync_results where label = 'bundle1_retry'),
    'Vinyls',
    'an idempotent retry returns the stored entity fields'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000001',
           '{"name":"Changed","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'operation id reused with changed payload',
    'reusing an operation id with changed fields is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000099',
           '40000000-0000-0000-0000-000000000001',
           '{"name":"  Vinyls  ","description":"  Records  ","visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'operation id reused with changed payload',
    'reusing an operation id with a different entity id is rejected'
);

insert into sync_results (label, result)
values (
    'bundle2',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000002',
        '40000000-0000-0000-0000-000000000002',
        '{"name":"Second","description":null,"visibility":"public","createdAt":"2026-12-27T10:05:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'bundle2'),
    'created',
    'a second bundle create succeeds'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'bundle2'),
    2::bigint,
    'idempotent retries and rejected operations do not consume revisions'
);

insert into sync_results (label, result)
values (
    'bundle_future',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000003',
        '40000000-0000-0000-0000-000000000003',
        '{"name":"Future","description":null,"visibility":"private","createdAt":"2999-01-01T00:00:00.000Z"}'::jsonb
    )
);

select ok(
    (
        select created_at <= now() and created_at >= now() - interval '1 minute'
        from public.bundles
        where id = '31000000-0000-0000-0000-000000000003'
    ),
    'a future createdAt is clamped to the server time'
);

insert into sync_results (label, result)
values (
    'bundle_update_created',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000005',
        '40000000-0000-0000-0000-000000000004',
        '{"name":"Original","description":null,"visibility":"private","createdAt":"2026-12-27T10:06:00.000Z"}'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'bundle_update_updated',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000005',
        '40000000-0000-0000-0000-000000000005',
        '{"name":"Renamed","description":"Now described","visibility":"public","createdAt":"2026-12-27T10:07:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'bundle_update_updated'),
    'updated',
    'a create over an existing live id reports updated'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'bundle_update_updated'),
    5::bigint,
    'a create over an existing live id takes the next revision'
);
select is(
    (select name from public.bundles where id = '31000000-0000-0000-0000-000000000005'),
    'Renamed',
    'a create over an existing live id applies last-write-wins fields'
);

insert into sync_results (label, result)
values (
    'bundle_tombstoned',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000004',
        '40000000-0000-0000-0000-000000000006',
        '{"name":"Resurrect","description":null,"visibility":"private","createdAt":"2026-12-27T10:08:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'bundle_tombstoned'),
    'dropped',
    'a create over a tombstoned id is dropped'
);
select ok(
    (
        select (result->'server_revision') = 'null'::jsonb
            and (result->'fields') = 'null'::jsonb
        from sync_results
        where label = 'bundle_tombstoned'
    ),
    'a dropped response carries a null revision and null fields'
);
select ok(
    (
        select deleted_at is not null
        from public.bundles
        where id = '31000000-0000-0000-0000-000000000004'
    ),
    'a dropped create does not resurrect a tombstoned row'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-0000000000b1',
           '40000000-0000-0000-0000-000000000007',
           '{"name":"Hijack","description":null,"visibility":"private","createdAt":"2026-12-27T10:09:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'entity unavailable',
    'a create over another owner''s entity id is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000b2',
           'bundle',
           '31000000-0000-0000-0000-000000000010',
           '40000000-0000-0000-0000-000000000008',
           '{"name":"Wrong owner","description":null,"visibility":"private","createdAt":"2026-12-27T10:09:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'owner unavailable',
    'a create for a different owner than auth.uid() is rejected'
);

-- ------------------------------------------------------------ collection
insert into sync_results (label, result)
values (
    'collection1',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000009',
        '{"name":"Records","description":null,"visibility":"private","bundleId":"31000000-0000-0000-0000-000000000001","bundlePosition":1,"createdAt":"2026-12-27T10:10:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'collection1'),
    'created',
    'a valid collection create returns created'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'collection1'),
    1::bigint,
    'collection revisions are independent of bundle revisions'
);
select ok(
    (
        select result->'fields'->>'bundleId' = '31000000-0000-0000-0000-000000000001'
            and (result->'fields'->>'bundlePosition')::integer = 1
        from sync_results
        where label = 'collection1'
    ),
    'a collection create keeps a live bundle membership'
);

insert into sync_results (label, result)
values (
    'collection_missing_bundle',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000005',
        '40000000-0000-0000-0000-000000000010',
        '{"name":"Missing bundle","description":null,"visibility":"private","bundleId":"31000000-0000-0000-0000-000000009999","bundlePosition":2,"createdAt":"2026-12-27T10:11:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'collection_missing_bundle'),
    'created',
    'a collection whose bundle is missing is still created'
);
select ok(
    (
        select result->'fields'->'bundleId' = 'null'::jsonb
            and result->'fields'->'bundlePosition' = 'null'::jsonb
        from sync_results
        where label = 'collection_missing_bundle'
    ),
    'a missing bundle reference is dropped from the collection fields'
);

insert into sync_results (label, result)
values (
    'collection_foreign_bundle',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000006',
        '40000000-0000-0000-0000-000000000011',
        '{"name":"Foreign bundle","description":null,"visibility":"private","bundleId":"31000000-0000-0000-0000-0000000000b1","bundlePosition":1,"createdAt":"2026-12-27T10:12:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'collection_foreign_bundle'),
    'created',
    'a collection whose bundle belongs to another owner is still created'
);
select ok(
    (
        select result->'fields'->'bundleId' = 'null'::jsonb
            and result->'fields'->'bundlePosition' = 'null'::jsonb
        from sync_results
        where label = 'collection_foreign_bundle'
    ),
    'a foreign bundle reference is dropped from the collection fields'
);

insert into sync_results (label, result)
values (
    'collection2',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000002',
        '40000000-0000-0000-0000-000000000012',
        '{"name":"Second","description":null,"visibility":"private","bundleId":null,"bundlePosition":null,"createdAt":"2026-12-27T10:13:00.000Z"}'::jsonb
    )
);

select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'collection2'),
    4::bigint,
    'later collection creates continue the independent collection stream'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'collection',
           '32000000-0000-0000-0000-000000000099',
           '40000000-0000-0000-0000-000000000013',
           '{"name":"Bad position","description":null,"visibility":"private","bundleId":null,"bundlePosition":2,"createdAt":"2026-12-27T10:14:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a bundle position without a bundle is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'collection',
           '32000000-0000-0000-0000-000000000099',
           '40000000-0000-0000-0000-000000000014',
           '{"name":"Bad bundle","description":null,"visibility":"private","bundleId":"not-a-uuid","bundlePosition":1,"createdAt":"2026-12-27T10:14:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a malformed bundle id is rejected'
);

-- Tombstoned column and entry for child/cell drop checks.
reset role;
insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values,
    created_at, deleted_at
)
values (
    '33000000-0000-0000-0000-000000000009',
    '30000000-0000-0000-0000-0000000000a1',
    '32000000-0000-0000-0000-000000000001',
    'Gone column',
    'text',
    50,
    null,
    '2026-12-27T10:14:00Z',
    now()
);
insert into public.entries (id, owner_id, collection_id, created_at, deleted_at)
values (
    '34000000-0000-0000-0000-000000000003',
    '30000000-0000-0000-0000-0000000000a1',
    '32000000-0000-0000-0000-000000000001',
    '2026-12-27T10:14:00Z',
    now()
);
set local role authenticated;

-- ---------------------------------------------------------------- column
insert into sync_results (label, result)
values (
    'column_text',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000015',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Name","dataType":"text","position":1,"enumValues":null,"createdAt":"2026-12-27T10:15:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'column_text'),
    'created',
    'a valid column create returns created'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'column_text'),
    1::bigint,
    'column revisions start at 1 on their own stream'
);

insert into sync_results (label, result)
values
    (
        'column_number',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'column',
            '33000000-0000-0000-0000-000000000002',
            '40000000-0000-0000-0000-000000000016',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Year","dataType":"number","position":2,"enumValues":null,"createdAt":"2026-12-27T10:16:00.000Z"}'::jsonb
        )
    ),
    (
        'column_decimal',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'column',
            '33000000-0000-0000-0000-000000000003',
            '40000000-0000-0000-0000-000000000017',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Value","dataType":"decimal","position":3,"enumValues":null,"createdAt":"2026-12-27T10:17:00.000Z"}'::jsonb
        )
    ),
    (
        'column_date',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'column',
            '33000000-0000-0000-0000-000000000004',
            '40000000-0000-0000-0000-000000000018',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Made","dataType":"date","position":4,"enumValues":null,"createdAt":"2026-12-27T10:18:00.000Z"}'::jsonb
        )
    ),
    (
        'column_bool',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'column',
            '33000000-0000-0000-0000-000000000005',
            '40000000-0000-0000-0000-000000000019',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Owned","dataType":"bool","position":5,"enumValues":null,"createdAt":"2026-12-27T10:19:00.000Z"}'::jsonb
        )
    ),
    (
        'column_enum',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'column',
            '33000000-0000-0000-0000-000000000006',
            '40000000-0000-0000-0000-000000000020',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Condition","dataType":"enum","position":6,"enumValues":[{"id":" m ","label":" Mint "},{"id":"vg","label":"VG"}],"createdAt":"2026-12-27T10:20:00.000Z"}'::jsonb
        )
    );

select is(
    (select result->>'status' from sync_results where label = 'column_number'),
    'created',
    'a number column create succeeds'
);
select is(
    (select result->>'status' from sync_results where label = 'column_decimal'),
    'created',
    'a decimal column create succeeds'
);
select is(
    (select result->>'status' from sync_results where label = 'column_date'),
    'created',
    'a date column create succeeds'
);
select is(
    (select result->>'status' from sync_results where label = 'column_bool'),
    'created',
    'a bool column create succeeds'
);
select is(
    (select result->>'status' from sync_results where label = 'column_enum'),
    'created',
    'an enum column create succeeds'
);
select is(
    (select enum_values from public.columns where id = '33000000-0000-0000-0000-000000000006'),
    '[{"id":"m","label":"Mint"},{"id":"vg","label":"VG"}]'::jsonb,
    'enum values are stored trimmed and in order'
);

insert into sync_results (label, result)
values (
    'column_dropped',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-000000000010',
        '40000000-0000-0000-0000-000000000021',
        '{"collectionId":"32000000-0000-0000-0000-000000000004","label":"Dropped","dataType":"text","position":1,"enumValues":null,"createdAt":"2026-12-27T10:21:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'column_dropped'),
    'dropped',
    'a column whose collection is tombstoned is dropped'
);
select ok(
    not exists (
        select 1 from public.columns
        where id = '33000000-0000-0000-0000-000000000010'
    ),
    'a dropped column create writes no column row'
);

insert into sync_results (label, result)
values (
    'column_a2',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-000000000007',
        '40000000-0000-0000-0000-000000000022',
        '{"collectionId":"32000000-0000-0000-0000-000000000002","label":"Second name","dataType":"text","position":1,"enumValues":null,"createdAt":"2026-12-27T10:22:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'column_a2'),
    'created',
    'a column create in another owned collection succeeds'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'column_a2'),
    7::bigint,
    'dropped column creates do not consume column revisions'
);

insert into sync_results (label, result)
values
    (
        'column_foreign',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'column',
            '33000000-0000-0000-0000-000000000011',
            '40000000-0000-0000-0000-000000000023',
            '{"collectionId":"32000000-0000-0000-0000-0000000000b1","label":"Foreign","dataType":"text","position":1,"enumValues":null,"createdAt":"2026-12-27T10:23:00.000Z"}'::jsonb
        )
    ),
    (
        'column_missing',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'column',
            '33000000-0000-0000-0000-000000000012',
            '40000000-0000-0000-0000-000000000024',
            '{"collectionId":"32000000-0000-0000-0000-000000009999","label":"Missing","dataType":"text","position":1,"enumValues":null,"createdAt":"2026-12-27T10:23:00.000Z"}'::jsonb
        )
    );

select is(
    (select result->>'status' from sync_results where label = 'column_foreign'),
    'dropped',
    'a column referencing another owner''s collection is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'column_missing'),
    'dropped',
    'a column referencing a missing collection is dropped'
);

-- ----------------------------------------------------------------- entry
insert into sync_results (label, result)
values (
    'entry1',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry',
        '34000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000025',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","createdAt":"2026-12-27T10:24:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'entry1'),
    'created',
    'a valid entry create returns created'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'entry1'),
    1::bigint,
    'entry revisions start at 1 on their own stream'
);

insert into sync_results (label, result)
values (
    'entry_dropped',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry',
        '34000000-0000-0000-0000-000000000004',
        '40000000-0000-0000-0000-000000000026',
        '{"collectionId":"32000000-0000-0000-0000-000000000004","createdAt":"2026-12-27T10:25:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'entry_dropped'),
    'dropped',
    'an entry whose collection is tombstoned is dropped'
);
select ok(
    not exists (
        select 1 from public.entries
        where id = '34000000-0000-0000-0000-000000000004'
    ),
    'a dropped entry create writes no entry row'
);

insert into sync_results (label, result)
values (
    'entry2',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry',
        '34000000-0000-0000-0000-000000000002',
        '40000000-0000-0000-0000-000000000027',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","createdAt":"2026-12-27T10:26:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'entry2'),
    'created',
    'a second entry create succeeds'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'entry2'),
    2::bigint,
    'dropped entry creates do not consume entry revisions'
);

insert into sync_results (label, result)
values
    (
        'entry_other',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry',
            '34000000-0000-0000-0000-000000000005',
            '40000000-0000-0000-0000-000000000028',
            '{"collectionId":"32000000-0000-0000-0000-000000000002","createdAt":"2026-12-27T10:27:00.000Z"}'::jsonb
        )
    ),
    (
        'entry_foreign',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry',
            '34000000-0000-0000-0000-000000000006',
            '40000000-0000-0000-0000-000000000029',
            '{"collectionId":"32000000-0000-0000-0000-0000000000b1","createdAt":"2026-12-27T10:27:00.000Z"}'::jsonb
        )
    );

select is(
    (select result->>'status' from sync_results where label = 'entry_other'),
    'created',
    'an entry create in another owned collection succeeds'
);
select is(
    (select result->>'status' from sync_results where label = 'entry_foreign'),
    'dropped',
    'an entry referencing another owner''s collection is dropped'
);

-- ---------------------------------------------------------- entry_value
insert into sync_results (label, result)
values (
    'cell_text',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000030',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000001","value":"  Hello  "}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_text'),
    'created',
    'a valid text cell create returns created'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'cell_text'),
    1::bigint,
    'entry value revisions start at 1 on their own stream'
);
select is(
    (select result->'fields'->>'value' from sync_results where label = 'cell_text'),
    'Hello',
    'a text cell value is trimmed in the response'
);
select is(
    (select value from public.entry_values where id = '35000000-0000-0000-0000-000000000001'),
    to_jsonb('Hello'::text),
    'a text cell value is stored trimmed'
);

insert into sync_results (label, result)
values
    (
        'cell_missing_entry',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-000000000011',
            '40000000-0000-0000-0000-000000000031',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000009999","columnId":"33000000-0000-0000-0000-000000000001","value":"x"}'::jsonb
        )
    ),
    (
        'cell_tomb_entry',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-000000000012',
            '40000000-0000-0000-0000-000000000032',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000003","columnId":"33000000-0000-0000-0000-000000000001","value":"x"}'::jsonb
        )
    ),
    (
        'cell_tomb_column',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-000000000013',
            '40000000-0000-0000-0000-000000000033',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000009","value":"x"}'::jsonb
        )
    ),
    (
        'cell_other_column_collection',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-000000000014',
            '40000000-0000-0000-0000-000000000034',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000007","value":"x"}'::jsonb
        )
    ),
    (
        'cell_other_entry_collection',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-000000000015',
            '40000000-0000-0000-0000-000000000035',
            '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000005","columnId":"33000000-0000-0000-0000-000000000001","value":"x"}'::jsonb
        )
    ),
    (
        'cell_foreign',
        public.sync_create_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-000000000016',
            '40000000-0000-0000-0000-000000000036',
            '{"collectionId":"32000000-0000-0000-0000-0000000000b1","entryId":"34000000-0000-0000-0000-0000000000b1","columnId":"33000000-0000-0000-0000-0000000000b1","value":"x"}'::jsonb
        )
    );

select is(
    (select result->>'status' from sync_results where label = 'cell_missing_entry'),
    'dropped',
    'a cell whose entry is missing is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_tomb_entry'),
    'dropped',
    'a cell whose entry is deleted is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_tomb_column'),
    'dropped',
    'a cell whose column is deleted is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_other_column_collection'),
    'dropped',
    'a cell whose column belongs to another collection is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_other_entry_collection'),
    'dropped',
    'a cell whose entry belongs to another collection is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_foreign'),
    'dropped',
    'a cell referencing another owner''s collection is dropped'
);
select ok(
    not exists (
        select 1 from public.entry_values
        where id in (
            '35000000-0000-0000-0000-000000000011',
            '35000000-0000-0000-0000-000000000012',
            '35000000-0000-0000-0000-000000000013',
            '35000000-0000-0000-0000-000000000014',
            '35000000-0000-0000-0000-000000000015',
            '35000000-0000-0000-0000-000000000016'
        )
    ),
    'dropped cell creates write no entry value rows'
);

insert into sync_results (label, result)
values (
    'cell_number',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000000003',
        '40000000-0000-0000-0000-000000000037',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000002","value":42}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_number'),
    'created',
    'a whole number cell create succeeds'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'cell_number'),
    2::bigint,
    'dropped cell creates do not consume entry value revisions'
);
select is(
    (select value from public.entry_values where id = '35000000-0000-0000-0000-000000000003'),
    '42'::jsonb,
    'a whole number cell value is stored as a number'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-000000000021',
           '40000000-0000-0000-0000-000000000038',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000002","value":42.5}'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a fractional number cell value is rejected'
);
select ok(
    not exists (
        select 1 from public.entry_values
        where id = '35000000-0000-0000-0000-000000000021'
    ),
    'an invalid cell value writes nothing'
);

insert into sync_results (label, result)
values (
    'cell_decimal',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000000004',
        '40000000-0000-0000-0000-000000000039',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000003","value":12.5}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_decimal'),
    'created',
    'a decimal cell create succeeds'
);
select is(
    (select value from public.entry_values where id = '35000000-0000-0000-0000-000000000004'),
    '12.5'::jsonb,
    'a decimal cell value is stored as a number'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-000000000022',
           '40000000-0000-0000-0000-000000000040',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000003","value":12.1234567}'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a decimal with more than six decimal places is rejected'
);

insert into sync_results (label, result)
values (
    'cell_date',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000000005',
        '40000000-0000-0000-0000-000000000041',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000004","value":"2026-02-28"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_date'),
    'created',
    'a calendar date cell create succeeds'
);
select is(
    (select value from public.entry_values where id = '35000000-0000-0000-0000-000000000005'),
    '"2026-02-28"'::jsonb,
    'a calendar date cell value is stored as a date string'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-000000000023',
           '40000000-0000-0000-0000-000000000042',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000004","value":"2026-02-30"}'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'an impossible calendar date is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-000000000024',
           '40000000-0000-0000-0000-000000000043',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000004","value":"2026-2-3"}'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a date not in YYYY-MM-DD form is rejected'
);

insert into sync_results (label, result)
values (
    'cell_bool',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000000006',
        '40000000-0000-0000-0000-000000000044',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000005","value":true}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_bool'),
    'created',
    'a bool cell create succeeds'
);
select is(
    (select value from public.entry_values where id = '35000000-0000-0000-0000-000000000006'),
    'true'::jsonb,
    'a bool cell value is stored as a boolean'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-000000000025',
           '40000000-0000-0000-0000-000000000045',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000005","value":"true"}'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a string in a bool column is rejected'
);

insert into sync_results (label, result)
values (
    'cell_enum',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000000007',
        '40000000-0000-0000-0000-000000000046',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000006","value":"vg"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_enum'),
    'created',
    'an enum cell create succeeds'
);
select is(
    (select value from public.entry_values where id = '35000000-0000-0000-0000-000000000007'),
    '"vg"'::jsonb,
    'an enum cell value is stored by value id'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-000000000026',
           '40000000-0000-0000-0000-000000000047',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000006","value":"unknown"}'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'an enum value outside the column definition is rejected'
);

insert into sync_results (label, result)
values (
    'cell_empty',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000000008',
        '40000000-0000-0000-0000-000000000048',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000001","value":null}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_empty'),
    'created',
    'an empty null cell create succeeds'
);
select ok(
    (
        select value is null
        from public.entry_values
        where id = '35000000-0000-0000-0000-000000000008'
    ),
    'an empty cell value is stored as null'
);

insert into sync_results (label, result)
values (
    'cell_blank_text',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000000002',
        '40000000-0000-0000-0000-000000000049',
        '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000001","value":"   "}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_blank_text'),
    'created',
    'a blank text cell create succeeds'
);
select ok(
    (
        select value is null
        from public.entry_values
        where id = '35000000-0000-0000-0000-000000000002'
    ),
    'a blank text cell value is normalized to null'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-000000000027',
           '40000000-0000-0000-0000-000000000050',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000001","value":5}'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a number in a text column is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-000000000028',
           '40000000-0000-0000-0000-000000000051',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","entryId":"34000000-0000-0000-0000-000000000001","columnId":"33000000-0000-0000-0000-000000000001"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a cell create without a value key is rejected'
);

-- --------------------------------------------------------------- profile
insert into sync_results (label, result)
values (
    'profile_a',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'profile',
        '30000000-0000-0000-0000-0000000000a1',
        '40000000-0000-0000-0000-000000000052',
        '{"displayName":"  Ada  "}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'profile_a'),
    'updated',
    'a profile create updates the trigger-created profile'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'profile_a'),
    2::bigint,
    'a profile create gets the next revision after the sign-up profile row'
);
select is(
    (select display_name
     from public.profiles
     where id = '30000000-0000-0000-0000-0000000000a1'),
    'Ada',
    'the profile display name is trimmed and stored'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'profile',
           '30000000-0000-0000-0000-0000000000b2',
           '40000000-0000-0000-0000-000000000053',
           '{"displayName":"Not mine"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a profile create for another user id is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'profile',
           '30000000-0000-0000-0000-0000000000a1',
           '40000000-0000-0000-0000-000000000054',
           '{"displayName":"   "}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a profile create with a blank display name is rejected'
);

select set_config('request.jwt.claim.sub',
                  '30000000-0000-0000-0000-0000000000c3',
                  true);
insert into sync_results (label, result)
values (
    'profile_c',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000c3',
        'profile',
        '30000000-0000-0000-0000-0000000000c3',
        '40000000-0000-0000-0000-000000000055',
        '{"displayName":"Cara"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'profile_c'),
    'created',
    'a profile create inserts a profile when the row is absent'
);
select is(
    (select display_name
     from public.profiles
     where id = '30000000-0000-0000-0000-0000000000c3'),
    'Cara',
    'the absent profile row is created with the display name'
);

select set_config('request.jwt.claim.sub',
                  '30000000-0000-0000-0000-0000000000a1',
                  true);

-- ------------------------------------------------------ field validation
select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'widget',
           '36000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000071',
           '{}'::jsonb
       ) $$,
    'P0001',
    'invalid entity type',
    'an unknown entity type is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '36000000-0000-0000-0000-000000000002',
           '40000000-0000-0000-0000-000000000072',
           '[]'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'non-object fields are rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '36000000-0000-0000-0000-000000000003',
           '40000000-0000-0000-0000-000000000056',
           '{"name":"Vinyls","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z","extra":1}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'an unknown bundle field is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '36000000-0000-0000-0000-000000000004',
           '40000000-0000-0000-0000-000000000057',
           '{"name":"   ","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a blank bundle name is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '36000000-0000-0000-0000-000000000005',
           '40000000-0000-0000-0000-000000000058',
           '{"description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a missing bundle name is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '36000000-0000-0000-0000-000000000006',
           '40000000-0000-0000-0000-000000000059',
           '{"name":"Vinyls","description":null,"visibility":"shared","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'an invalid visibility is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '36000000-0000-0000-0000-000000000007',
           '40000000-0000-0000-0000-000000000060',
           '{"name":"Vinyls","description":null,"visibility":"private"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a missing createdAt is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '36000000-0000-0000-0000-000000000008',
           '40000000-0000-0000-0000-000000000061',
           '{"name":"Vinyls","description":null,"visibility":"private","createdAt":"yesterday"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a malformed createdAt is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '36000000-0000-0000-0000-000000000009',
           '40000000-0000-0000-0000-000000000062',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Bad","dataType":"text","position":0,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a column position below 1 is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '36000000-0000-0000-0000-000000000010',
           '40000000-0000-0000-0000-000000000063',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Bad","dataType":"widget","position":1,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'an unknown column data type is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '36000000-0000-0000-0000-000000000011',
           '40000000-0000-0000-0000-000000000064',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Bad","dataType":"enum","position":1,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'an enum column without enum values is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '36000000-0000-0000-0000-000000000012',
           '40000000-0000-0000-0000-000000000065',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Bad","dataType":"enum","position":1,"enumValues":[{"id":"dup","label":"One"},{"id":"dup","label":"Two"}],"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'duplicate enum value ids are rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '36000000-0000-0000-0000-000000000013',
           '40000000-0000-0000-0000-000000000066',
           '{"collectionId":"32000000-0000-0000-0000-000000000001","label":"Bad","dataType":"text","position":1,"enumValues":[{"id":"a","label":"A"}],"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'enum values on a non-enum column are rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '36000000-0000-0000-0000-000000000014',
           '40000000-0000-0000-0000-000000000067',
           '{"collectionId":"nope","label":"Bad","dataType":"text","position":1,"enumValues":null,"createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'invalid create fields',
    'a malformed collection id is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           null::uuid,
           '40000000-0000-0000-0000-000000000068',
           '{"name":"Vinyls","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'entity id required',
    'a missing entity id is rejected'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '36000000-0000-0000-0000-000000000016',
           null::uuid,
           '{"name":"Vinyls","description":null,"visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    'P0001',
    'operation id required',
    'a missing operation id is rejected'
);

select set_config('request.jwt.claim.sub',
                  '30000000-0000-0000-0000-0000000000b2',
                  true);
insert into sync_results (label, result)
values (
    'bundle_b',
    public.sync_create_entity(
        '30000000-0000-0000-0000-0000000000b2',
        'bundle',
        '31000000-0000-0000-0000-0000000000b2',
        '40000000-0000-0000-0000-000000000073',
        '{"name":"Owner B second","description":null,"visibility":"private","createdAt":"2026-12-27T10:30:00.000Z"}'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'bundle_b'),
    'created',
    'another owner can create a bundle'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'bundle_b'),
    1::bigint,
    'revisions are independent per owner'
);

reset role;

select is(
    (select count(*)::integer
     from public.sync_create_operations
     where operation_id in (
         '40000000-0000-0000-0000-000000000006',
         '40000000-0000-0000-0000-000000000021',
         '40000000-0000-0000-0000-000000000023',
         '40000000-0000-0000-0000-000000000024',
         '40000000-0000-0000-0000-000000000026',
         '40000000-0000-0000-0000-000000000029',
         '40000000-0000-0000-0000-000000000031',
         '40000000-0000-0000-0000-000000000032',
         '40000000-0000-0000-0000-000000000033',
         '40000000-0000-0000-0000-000000000034',
         '40000000-0000-0000-0000-000000000035',
         '40000000-0000-0000-0000-000000000036'
     )),
    0,
    'dropped creates store no create-operation receipts'
);

select is(
    (select name from public.bundles where id = '31000000-0000-0000-0000-0000000000b1'),
    'Owner B bundle',
    'a rejected cross-owner collision leaves the other owner''s row unchanged'
);

select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'),
    5::bigint,
    'the owner bundle stream counts only created and updated entities'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'collection'),
    4::bigint,
    'the owner collection stream counts only created entities'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'column'),
    7::bigint,
    'the owner column stream counts only created entities'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry'),
    3::bigint,
    'the owner entry stream counts only created entities'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry_value'),
    8::bigint,
    'the owner entry value stream counts only created entities'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'profile'),
    2::bigint,
    'the owner profile stream counts the sign-up profile and the profile create'
);

select * from finish();
rollback;
