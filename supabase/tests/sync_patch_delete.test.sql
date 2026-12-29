begin;

select plan(138);

insert into auth.users (id, email, raw_user_meta_data)
values
    ('30000000-0000-0000-0000-0000000000a1', 'patch-owner-a@example.test', '{}'),
    ('30000000-0000-0000-0000-0000000000b2', 'patch-owner-b@example.test', '{}'),
    ('30000000-0000-0000-0000-0000000000c3', 'patch-owner-c@example.test', '{}');

-- Owner C has no profile row so the missing-profile paths are exercised.
delete from public.profiles
where id = '30000000-0000-0000-0000-0000000000c3';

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

insert into public.entry_values (
    id, owner_id, collection_id, entry_id, column_id, value
)
values (
    '35000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000b2',
    '32000000-0000-0000-0000-0000000000b1',
    '34000000-0000-0000-0000-0000000000b1',
    '33000000-0000-0000-0000-0000000000b1',
    '"Owner B cell"'
);

-- Owner A patch fixtures: bundles and a collection.
insert into public.bundles (id, owner_id, name, description, visibility, created_at)
values
    (
        '31000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-0000000000a1',
        'Lock',
        'Keep',
        'private',
        '2026-12-27T10:00:00Z'
    ),
    (
        '31000000-0000-0000-0000-000000000002',
        '30000000-0000-0000-0000-0000000000a1',
        'Second',
        null,
        'private',
        '2026-12-27T10:00:00Z'
    ),
    (
        '31000000-0000-0000-0000-0000000000d1',
        '30000000-0000-0000-0000-0000000000a1',
        'Delete bundle',
        null,
        'private',
        '2026-12-27T10:00:00Z'
    );

insert into public.bundles (
    id, owner_id, name, visibility, created_at, deleted_at, server_revision
)
values (
    '31000000-0000-0000-0000-0000000000f9',
    '30000000-0000-0000-0000-0000000000a1',
    'Tombstoned bundle',
    'private',
    '2026-12-27T10:00:00Z',
    now(),
    6
);

insert into public.collections (
    id, owner_id, name, visibility, bundle_id, bundle_position, created_at
)
values
    (
        '32000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-0000000000a1',
        'Locked collection',
        'private',
        '31000000-0000-0000-0000-000000000002',
        1,
        '2026-12-27T10:00:00Z'
    ),
    (
        '32000000-0000-0000-0000-0000000000e1',
        '30000000-0000-0000-0000-0000000000a1',
        'Patch lab',
        'private',
        null,
        null,
        '2026-12-27T10:00:00Z'
    ),
    (
        '32000000-0000-0000-0000-0000000000d1',
        '30000000-0000-0000-0000-0000000000a1',
        'Delete collection',
        'private',
        '31000000-0000-0000-0000-0000000000d1',
        1,
        '2026-12-27T10:00:00Z'
    ),
    (
        '32000000-0000-0000-0000-0000000000d2',
        '30000000-0000-0000-0000-0000000000a1',
        'Detached collection',
        'private',
        '31000000-0000-0000-0000-0000000000d1',
        2,
        '2026-12-27T10:00:00Z'
    );

insert into public.collections (
    id, owner_id, name, visibility, created_at, deleted_at, server_revision
)
values (
    '32000000-0000-0000-0000-0000000000f1',
    '30000000-0000-0000-0000-0000000000a1',
    'Tombstoned collection',
    'private',
    '2026-12-27T10:00:00Z',
    now(),
    4
);

-- Owner A columns.
insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values, created_at
)
values
    (
        '33000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-000000000001',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T10:00:00Z'
    ),
    (
        '33000000-0000-0000-0000-0000000000e1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        'Col A',
        'text',
        1,
        null,
        '2026-12-27T10:00:00Z'
    ),
    (
        '33000000-0000-0000-0000-0000000000e2',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        'Condition',
        'enum',
        2,
        '[{"id":"m","label":"M"},{"id":"vg","label":"VG"}]'::jsonb,
        '2026-12-27T10:00:00Z'
    ),
    (
        '33000000-0000-0000-0000-0000000000e3',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        'Year',
        'number',
        3,
        null,
        '2026-12-27T10:00:00Z'
    ),
    (
        '33000000-0000-0000-0000-0000000000f1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000f1',
        'Gone child column',
        'text',
        1,
        null,
        '2026-12-27T10:00:00Z'
    ),
    (
        '33000000-0000-0000-0000-0000000000d1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        'D1',
        'text',
        1,
        null,
        '2026-12-27T10:00:00Z'
    ),
    (
        '33000000-0000-0000-0000-0000000000d2',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        'D2',
        'text',
        2,
        null,
        '2026-12-27T10:00:00Z'
    );

insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values,
    created_at, deleted_at
)
values (
    '33000000-0000-0000-0000-0000000000e4',
    '30000000-0000-0000-0000-0000000000a1',
    '32000000-0000-0000-0000-0000000000e1',
    'Tombstoned column',
    'text',
    4,
    null,
    '2026-12-27T10:00:00Z',
    now()
);

-- Owner A entries.
insert into public.entries (id, owner_id, collection_id, created_at)
values
    (
        '34000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-000000000001',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000e1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000e2',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000e3',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000e4',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000e5',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000a1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000f1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000f1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000d1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '34000000-0000-0000-0000-0000000000d2',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        '2026-12-27T10:00:00Z'
    );

insert into public.entries (
    id, owner_id, collection_id, created_at, deleted_at, server_revision
)
values
    (
        '34000000-0000-0000-0000-0000000000f2',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '2026-12-27T10:00:00Z',
        now(),
        8
    ),
    (
        '34000000-0000-0000-0000-0000000000d3',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        '2026-12-27T10:00:00Z',
        now(),
        5
    );

-- Owner A cell values.
insert into public.entry_values (
    id, owner_id, collection_id, entry_id, column_id, value
)
values
    (
        '35000000-0000-0000-0000-0000000000e1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e1',
        '33000000-0000-0000-0000-0000000000e1',
        '"Hello"'
    ),
    (
        '35000000-0000-0000-0000-0000000000e2',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e2',
        '33000000-0000-0000-0000-0000000000e1',
        '"B"'
    ),
    (
        '35000000-0000-0000-0000-0000000000e3',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e3',
        '33000000-0000-0000-0000-0000000000e2',
        '"vg"'
    ),
    (
        '35000000-0000-0000-0000-0000000000e4',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e4',
        '33000000-0000-0000-0000-0000000000e4',
        '"x"'
    ),
    (
        '35000000-0000-0000-0000-0000000000e5',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e1',
        '33000000-0000-0000-0000-0000000000e2',
        '"m"'
    ),
    (
        '35000000-0000-0000-0000-0000000000e6',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e1',
        '33000000-0000-0000-0000-0000000000e3',
        '42'
    ),
    (
        '35000000-0000-0000-0000-0000000000e8',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e5',
        '33000000-0000-0000-0000-0000000000e1',
        '"G"'
    ),
    (
        '35000000-0000-0000-0000-0000000000a1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000a1',
        '33000000-0000-0000-0000-0000000000e3',
        '7'
    ),
    (
        '35000000-0000-0000-0000-0000000000f2',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000f2',
        '33000000-0000-0000-0000-0000000000e1',
        '"T5"'
    ),
    (
        '35000000-0000-0000-0000-0000000000f3',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000f1',
        '34000000-0000-0000-0000-0000000000f1',
        '33000000-0000-0000-0000-0000000000f1',
        '"T6"'
    ),
    (
        '35000000-0000-0000-0000-0000000000d1',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        '34000000-0000-0000-0000-0000000000d1',
        '33000000-0000-0000-0000-0000000000d1',
        '"D11"'
    ),
    (
        '35000000-0000-0000-0000-0000000000d2',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        '34000000-0000-0000-0000-0000000000d1',
        '33000000-0000-0000-0000-0000000000d1',
        '"D12"'
    ),
    (
        '35000000-0000-0000-0000-0000000000d3',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        '34000000-0000-0000-0000-0000000000d2',
        '33000000-0000-0000-0000-0000000000d1',
        '"D21"'
    ),
    (
        '35000000-0000-0000-0000-0000000000d4',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        '34000000-0000-0000-0000-0000000000d2',
        '33000000-0000-0000-0000-0000000000d1',
        '"D22"'
    );

insert into public.entry_values (
    id, owner_id, collection_id, entry_id, column_id, value, deleted_at, server_revision
)
values
    (
        '35000000-0000-0000-0000-0000000000e7',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e3',
        '33000000-0000-0000-0000-0000000000e2',
        '"m"',
        now(),
        4
    ),
    (
        '35000000-0000-0000-0000-0000000000e9',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000e1',
        '34000000-0000-0000-0000-0000000000e2',
        '33000000-0000-0000-0000-0000000000e1',
        '"Gone"',
        now(),
        9
    ),
    (
        '35000000-0000-0000-0000-0000000000d5',
        '30000000-0000-0000-0000-0000000000a1',
        '32000000-0000-0000-0000-0000000000d1',
        '34000000-0000-0000-0000-0000000000d3',
        '33000000-0000-0000-0000-0000000000d1',
        '"Dt"',
        now(),
        7
    );

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '30000000-0000-0000-0000-0000000000a1',
                  true);

create temp table sync_results (
    label text primary key,
    result jsonb
);

-- ---------------------------------------------------------------- bundle patch
insert into sync_results (label, result)
values (
    'bundle_name',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000001',
        'name',
        '"  Renamed  "'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'bundle_name'),
    'patched',
    'a valid bundle name patch returns patched'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'bundle_name'),
    1::bigint,
    'a bundle patch takes the next revision on its stream'
);
select ok(
    (
        select result->'fields'->>'name' = 'Renamed'
            and result->'fields'->>'description' = 'Keep'
            and result->'fields'->>'visibility' = 'private'
        from sync_results
        where label = 'bundle_name'
    ),
    'bundle patch fields are trimmed and canonical'
);

insert into sync_results (label, result)
values (
    'bundle_desc',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000002',
        'description',
        '"  Desc  "'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'bundle_blank_desc',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000003',
        'description',
        '"   "'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'bundle_visibility',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000004',
        'visibility',
        '"public"'::jsonb
    )
);

select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'bundle_desc'),
    2::bigint,
    'a second bundle patch bumps the stream revision'
);
select is(
    (select result->'fields'->>'description' from sync_results where label = 'bundle_desc'),
    'Desc',
    'a bundle description patch is trimmed'
);
select ok(
    (
        select (result->>'server_revision')::bigint = 3
            and result->'fields'->'description' = 'null'::jsonb
        from sync_results
        where label = 'bundle_blank_desc'
    ),
    'a blank bundle description normalizes to null'
);
select ok(
    (
        select (result->>'server_revision')::bigint = 4
            and result->'fields'->>'visibility' = 'public'
        from sync_results
        where label = 'bundle_visibility'
    ),
    'a bundle visibility patch stores the new visibility'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000005',
           'description',
           '5'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a non-string bundle description is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000006',
           'visibility',
           '"shared"'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'an invalid visibility patch is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000007',
           'name',
           '"   "'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a blank bundle name patch is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000008',
           'extra',
           '"x"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'an unknown bundle field is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000009',
           'createdAt',
           '"2026-12-27T10:00:00.000Z"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'patching createdAt is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-00000000000a',
           'name',
           '7'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a number bundle name patch is rejected'
);

insert into sync_results (label, result)
values (
    'bundle_name_retry',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000001',
        'name',
        '"  Renamed  "'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'bundle_name_retry'),
    'idempotent',
    'a retry with the same operation id and payload is idempotent'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'bundle_name_retry'),
    4::bigint,
    'an idempotent patch returns the stored revision without consuming a new one'
);
select is(
    (select result->'fields'->>'name' from sync_results where label = 'bundle_name_retry'),
    'Renamed',
    'an idempotent patch returns the stored entity fields'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000001',
           'name',
           '"Other"'::jsonb
       ) $$,
    'P0001',
    'operation id reused with changed payload',
    'reusing a patch operation id with a changed value is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000001',
           'visibility',
           '"  Renamed  "'::jsonb
       ) $$,
    'P0001',
    'operation id reused with changed payload',
    'reusing a patch operation id with a changed field is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000002',
           '40000000-0000-0000-0000-000000000001',
           'name',
           '"  Renamed  "'::jsonb
       ) $$,
    'P0001',
    'operation id reused with changed payload',
    'reusing a patch operation id with a different entity id is rejected'
);
select is(
    (select name from public.bundles where id = '31000000-0000-0000-0000-000000000001'),
    'Renamed',
    'the bundle row stores the patched name'
);
select ok(
    (
        select server_revision = 4
        from public.bundles
        where id = '31000000-0000-0000-0000-000000000001'
    ),
    'the bundle row stores the latest revision'
);

-- ------------------------------------------------------------ collection patch
insert into sync_results (label, result)
values (
    'collection_name',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-00000000000c',
        'name',
        '"  Records  "'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'collection_unbundle',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-00000000000d',
        'bundleId',
        null::jsonb
    )
);
insert into sync_results (label, result)
values (
    'collection_bundle_live',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-00000000000e',
        'bundleId',
        '"31000000-0000-0000-0000-000000000001"'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'collection_bundle_position',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-00000000000f',
        'bundlePosition',
        '2'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'collection_bundle_missing',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000010',
        'bundleId',
        '"31000000-0000-0000-0000-000000009999"'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'collection_position_without_bundle',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000011',
        'bundlePosition',
        '5'::jsonb
    )
);

select ok(
    (
        select result->>'status' = 'patched'
            and result->'fields'->>'name' = 'Records'
            and (result->>'server_revision')::bigint = 1
        from sync_results
        where label = 'collection_name'
    ),
    'a collection name patch is trimmed and takes revision 1 on its stream'
);
select ok(
    (
        select (result->>'server_revision')::bigint = 2
            and result->'fields'->'bundleId' = 'null'::jsonb
            and result->'fields'->'bundlePosition' = 'null'::jsonb
        from sync_results
        where label = 'collection_unbundle'
    ),
    'patching bundleId to null clears the bundle position too'
);
select ok(
    (
        select (result->>'server_revision')::bigint = 3
            and result->'fields'->>'bundleId' = '31000000-0000-0000-0000-000000000001'
            and result->'fields'->'bundlePosition' = 'null'::jsonb
        from sync_results
        where label = 'collection_bundle_live'
    ),
    'patching bundleId to a live owned bundle keeps its existing position'
);
select ok(
    (
        select (result->>'server_revision')::bigint = 4
            and (result->'fields'->>'bundlePosition')::integer = 2
        from sync_results
        where label = 'collection_bundle_position'
    ),
    'patching bundlePosition with a live bundle stores the position'
);
select ok(
    (
        select result->>'status' = 'patched'
            and (result->>'server_revision')::bigint = 5
            and result->'fields'->'bundleId' = 'null'::jsonb
            and result->'fields'->'bundlePosition' = 'null'::jsonb
        from sync_results
        where label = 'collection_bundle_missing'
    ),
    'patching bundleId to a missing bundle normalizes membership to null'
);
select ok(
    (
        select result->>'status' = 'patched'
            and (result->>'server_revision')::bigint = 6
            and result->'fields'->'bundlePosition' = 'null'::jsonb
        from sync_results
        where label = 'collection_position_without_bundle'
    ),
    'patching bundlePosition without a live bundle normalizes to null'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'collection',
           '32000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000012',
           'name',
           '"   "'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a blank collection name patch is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'collection',
           '32000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000013',
           'visibility',
           '"shared"'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'an invalid collection visibility patch is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'collection',
           '32000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000014',
           'createdAt',
           '"2026-12-27T10:00:00.000Z"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'patching a collection createdAt is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'collection',
           '32000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000015',
           'bundleId',
           '"not-a-uuid"'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a malformed bundle id patch is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'collection',
           '32000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000016',
           'bundlePosition',
           '"abc"'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a non-numeric bundle position patch is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'collection',
           '32000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000017',
           'nope',
           '"x"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'an unknown collection field is rejected'
);

-- ---------------------------------------------------------------- column patch
insert into sync_results (label, result)
values (
    'column_label',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-0000000000e1',
        '40000000-0000-0000-0000-000000000018',
        'label',
        '"  Title  "'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'column_position',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-0000000000e1',
        '40000000-0000-0000-0000-000000000019',
        'position',
        '4'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'column_enum_add',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-0000000000e2',
        '40000000-0000-0000-0000-00000000001a',
        'enumValues',
        '[{"id":"m","label":"M"},{"id":"vg","label":"VG"},{"id":"g","label":"G"}]'::jsonb
    )
);

select ok(
    (
        select result->>'status' = 'patched'
            and result->'fields'->>'label' = 'Title'
            and (result->>'server_revision')::bigint = 1
        from sync_results
        where label = 'column_label'
    ),
    'a column label patch is trimmed and takes revision 1 on its stream'
);
select ok(
    (
        select (result->>'server_revision')::bigint = 2
            and (result->'fields'->>'position')::integer = 4
        from sync_results
        where label = 'column_position'
    ),
    'a column position patch stores the positive integer'
);
select ok(
    (
        select result->>'status' = 'patched'
            and (result->>'server_revision')::bigint = 3
            and result->'fields'->'enumValues' =
                '[{"id":"m","label":"M"},{"id":"vg","label":"VG"},{"id":"g","label":"G"}]'::jsonb
        from sync_results
        where label = 'column_enum_add'
    ),
    'an enum column enumValues patch stores the validated array'
);

insert into sync_results (label, result)
values (
    'cell_enum_g',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-0000000000e5',
        '40000000-0000-0000-0000-00000000001b',
        'value',
        '"g"'::jsonb
    )
);

select ok(
    (
        select result->>'status' = 'patched'
            and (result->>'server_revision')::bigint = 1
            and result->'fields'->>'value' = 'g'
        from sync_results
        where label = 'cell_enum_g'
    ),
    'an enum cell accepts a value id from the current enum column definition'
);

insert into sync_results (label, result)
values (
    'column_enum_remove',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-0000000000e2',
        '40000000-0000-0000-0000-00000000001c',
        'enumValues',
        '[{"id":"m","label":"M"},{"id":"vg","label":"VG"}]'::jsonb
    )
);

select ok(
    (
        select result->>'status' = 'patched'
            and (result->>'server_revision')::bigint = 4
            and result->'fields'->'enumValues' =
                '[{"id":"m","label":"M"},{"id":"vg","label":"VG"}]'::jsonb
        from sync_results
        where label = 'column_enum_remove'
    ),
    'a second enumValues patch replaces the array whole'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-00000000001d',
           'dataType',
           '"number"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'patching a column dataType is rejected as immutable'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-00000000001e',
           'collectionId',
           '"32000000-0000-0000-0000-0000000000e1"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'patching a column collectionId is rejected as immutable'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-00000000001f',
           'createdAt',
           '"2026-12-27T10:00:00.000Z"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'patching a column createdAt is rejected as immutable'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-000000000020',
           'position',
           '0'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a column position below 1 is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-000000000021',
           'position',
           '1.5'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a fractional column position is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-000000000022',
           'label',
           '"   "'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a blank column label patch is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e3',
           '40000000-0000-0000-0000-000000000023',
           'enumValues',
           '[{"id":"m","label":"M"}]'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'patching enumValues on a non-enum column is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e2',
           '40000000-0000-0000-0000-000000000024',
           'enumValues',
           '[{"id":"m","label":"M"},{"id":"m","label":"Other"}]'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'duplicate enum value ids in a patch are rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'column',
           '33000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-000000000025',
           'enum_values',
           '[]'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'an unknown column field is rejected'
);

insert into sync_results (label, result)
values (
    'column_tombstoned_collection',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-0000000000f1',
        '40000000-0000-0000-0000-000000000026',
        'label',
        '"Zombie"'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'column_tombstoned_collection'),
    'dropped',
    'a column patch whose collection is tombstoned is dropped'
);

-- ------------------------------------------------------ entry and cell patches
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry',
           '34000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-000000000027',
           'collectionId',
           '"32000000-0000-0000-0000-0000000000e1"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'patching an entry collectionId is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry',
           '34000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-000000000028',
           'createdAt',
           '"2026-12-27T10:00:00.000Z"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'patching an entry createdAt is rejected'
);

insert into sync_results (label, result)
values (
    'entry_tombstoned_collection',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry',
        '34000000-0000-0000-0000-0000000000f1',
        '40000000-0000-0000-0000-000000000029',
        'collectionId',
        '"32000000-0000-0000-0000-0000000000f1"'::jsonb
    )
);

select is(
    (select result->>'status' from sync_results where label = 'entry_tombstoned_collection'),
    'dropped',
    'an entry patch whose collection is tombstoned is dropped'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-0000000000e5',
           '40000000-0000-0000-0000-00000000002a',
           'value',
           '"g"'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'an enum cell value outside the current definition is rejected'
);

insert into sync_results (label, result)
values (
    'cell_enum_vg',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-0000000000e5',
        '40000000-0000-0000-0000-00000000002b',
        'value',
        '"vg"'::jsonb
    )
);
insert into sync_results (label, result)
values (
    'cell_text',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-0000000000e1',
        '40000000-0000-0000-0000-00000000002c',
        'value',
        '"  World  "'::jsonb
    )
);

select ok(
    (
        select result->>'status' = 'patched'
            and (result->>'server_revision')::bigint = 2
            and result->'fields'->>'value' = 'vg'
        from sync_results
        where label = 'cell_enum_vg'
    ),
    'a cell patch against a live column takes the next entry_value revision'
);
select ok(
    (
        select result->>'status' = 'patched'
            and (result->>'server_revision')::bigint = 3
            and result->'fields'->>'value' = 'World'
        from sync_results
        where label = 'cell_text'
    ),
    'a text cell patch is trimmed and stored'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-0000000000e6',
           '40000000-0000-0000-0000-00000000002d',
           'value',
           '42.5'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a fractional value for a number column is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-0000000000e6',
           '40000000-0000-0000-0000-00000000002e',
           'value',
           '"42"'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a string value for a number column is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-0000000000e1',
           '40000000-0000-0000-0000-00000000002f',
           'value',
           '5'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a number value for a text column is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-0000000000e5',
           '40000000-0000-0000-0000-000000000030',
           'value',
           '7'::jsonb
       ) $$,
    'P0001',
    'invalid cell value',
    'a number value for an enum column is rejected'
);

insert into sync_results (label, result)
values
    (
        'cell_tombstoned_column',
        public.sync_patch_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-0000000000e4',
            '40000000-0000-0000-0000-000000000031',
            'value',
            '"y"'::jsonb
        )
    ),
    (
        'cell_tombstoned_entry',
        public.sync_patch_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-0000000000f2',
            '40000000-0000-0000-0000-000000000032',
            'value',
            '"y"'::jsonb
        )
    ),
    (
        'cell_tombstoned_collection',
        public.sync_patch_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-0000000000f3',
            '40000000-0000-0000-0000-000000000033',
            'value',
            '"y"'::jsonb
        )
    ),
    (
        'cell_missing',
        public.sync_patch_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'entry_value',
            '35000000-0000-0000-0000-000000009999',
            '40000000-0000-0000-0000-000000000034',
            'value',
            '"y"'::jsonb
        )
    );

select is(
    (select result->>'status' from sync_results where label = 'cell_tombstoned_column'),
    'dropped',
    'a cell patch whose column is tombstoned is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_tombstoned_entry'),
    'dropped',
    'a cell patch whose entry is tombstoned is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_tombstoned_collection'),
    'dropped',
    'a cell patch whose collection is tombstoned is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_missing'),
    'dropped',
    'a patch on a missing cell is dropped'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-0000000000b1',
           '40000000-0000-0000-0000-000000000035',
           'value',
           '"Hijack"'::jsonb
       ) $$,
    'P0001',
    'entity unavailable',
    'a patch on another owner''s entity is rejected'
);

insert into sync_results (label, result)
values
    (
        'bundle_tombstoned',
        public.sync_patch_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'bundle',
            '31000000-0000-0000-0000-0000000000f9',
            '40000000-0000-0000-0000-000000000036',
            'name',
            '"Resurrect"'::jsonb
        )
    ),
    (
        'collection_tombstoned',
        public.sync_patch_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'collection',
            '32000000-0000-0000-0000-0000000000f1',
            '40000000-0000-0000-0000-000000000037',
            'name',
            '"Resurrect"'::jsonb
        )
    ),
    (
        'bundle_missing',
        public.sync_patch_entity(
            '30000000-0000-0000-0000-0000000000a1',
            'bundle',
            '31000000-0000-0000-0000-000000009998',
            '40000000-0000-0000-0000-000000000038',
            'name',
            '"Ghost"'::jsonb
        )
    );

select is(
    (select result->>'status' from sync_results where label = 'bundle_tombstoned'),
    'dropped',
    'a patch on a tombstoned bundle is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'collection_tombstoned'),
    'dropped',
    'a patch on a tombstoned collection is dropped'
);
select is(
    (select result->>'status' from sync_results where label = 'bundle_missing'),
    'dropped',
    'a patch on a missing bundle is dropped'
);

select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000b2',
           'bundle',
           '31000000-0000-0000-0000-0000000000b1',
           '40000000-0000-0000-0000-000000000039',
           'name',
           '"Wrong owner"'::jsonb
       ) $$,
    'P0001',
    'owner unavailable',
    'a patch for a different owner than auth.uid() is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'widget',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-00000000003a',
           'name',
           '"x"'::jsonb
       ) $$,
    'P0001',
    'invalid entity type',
    'an unknown entity type is rejected by patch'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           null::uuid,
           'name',
           '"x"'::jsonb
       ) $$,
    'P0001',
    'operation id required',
    'a missing patch operation id is rejected'
);

-- --------------------------------------------------------------- profile patch
insert into sync_results (label, result)
values (
    'profile_a',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'profile',
        '30000000-0000-0000-0000-0000000000a1',
        '40000000-0000-0000-0000-00000000003b',
        'displayName',
        '"  Ada  "'::jsonb
    )
);

select ok(
    (
        select result->>'status' = 'patched'
            and (result->>'server_revision')::bigint = 2
            and result->'fields'->>'displayName' = 'Ada'
        from sync_results
        where label = 'profile_a'
    ),
    'a profile displayName patch is trimmed and takes the next revision on its stream'
);
select is(
    (select display_name from public.profiles
     where id = '30000000-0000-0000-0000-0000000000a1'),
    'Ada',
    'the profile row stores the patched display name'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'profile',
           '30000000-0000-0000-0000-0000000000a1',
           '40000000-0000-0000-0000-00000000003c',
           'displayName',
           '"   "'::jsonb
       ) $$,
    'P0001',
    'invalid field value',
    'a blank profile display name patch is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'profile',
           '30000000-0000-0000-0000-0000000000a1',
           '40000000-0000-0000-0000-00000000003d',
           'name',
           '"Ada"'::jsonb
       ) $$,
    'P0001',
    'invalid field',
    'an unknown profile field is rejected'
);
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'profile',
           '30000000-0000-0000-0000-0000000000b2',
           '40000000-0000-0000-0000-00000000003e',
           'displayName',
           '"Not mine"'::jsonb
       ) $$,
    'P0001',
    'entity unavailable',
    'a patch for another user''s profile id is rejected'
);

select set_config('request.jwt.claim.sub',
                  '30000000-0000-0000-0000-0000000000c3',
                  true);
insert into sync_results (label, result)
values (
    'profile_missing',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000c3',
        'profile',
        '30000000-0000-0000-0000-0000000000c3',
        '40000000-0000-0000-0000-00000000003f',
        'displayName',
        '"Cara"'::jsonb
    )
);
select is(
    (select result->>'status' from sync_results where label = 'profile_missing'),
    'dropped',
    'a patch on a missing profile row is dropped'
);
select set_config('request.jwt.claim.sub',
                  '30000000-0000-0000-0000-0000000000a1',
                  true);

-- Patches for error and dropped calls record no receipts.
reset role;
select is(
    (select count(*)::integer
     from public.sync_create_operations
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and operation_id in (
           '40000000-0000-0000-0000-000000000005',
           '40000000-0000-0000-0000-000000000026',
           '40000000-0000-0000-0000-000000000031',
           '40000000-0000-0000-0000-000000000036'
       )),
    0,
    'rejected and dropped patches store no operation receipts'
);
set local role authenticated;

-- anon cannot execute the patch RPC.
set local role anon;
select throws_ok(
    $$ select public.sync_patch_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000040',
           'name',
           '"Anon"'::jsonb
       ) $$,
    '42501',
    null,
    'the anonymous role cannot execute sync_patch_entity'
);
set local role authenticated;

-- --------------------------------------------------------------- delete entity
insert into sync_results (label, result)
values (
    'cell_delete',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-0000000000a1',
        '50000000-0000-0000-0000-000000000001'
    )
);

select is(
    (select result->>'status' from sync_results where label = 'cell_delete'),
    'deleted',
    'deleting a live cell returns deleted'
);
select is(
    (select (result->>'server_revision')::bigint from sync_results where label = 'cell_delete'),
    4::bigint,
    'a fresh delete takes the next revision on its stream'
);
select ok(
    (
        select deleted_at is not null
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000a1'
    ),
    'a deleted cell is tombstoned'
);

insert into sync_results (label, result)
values (
    'cell_delete_retry',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-0000000000a1',
        '50000000-0000-0000-0000-000000000001'
    )
);
insert into sync_results (label, result)
values (
    'cell_delete_again',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-0000000000a1',
        '50000000-0000-0000-0000-000000000002'
    )
);
insert into sync_results (label, result)
values (
    'cell_delete_missing',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry_value',
        '35000000-0000-0000-0000-000000009999',
        '50000000-0000-0000-0000-000000000003'
    )
);

select ok(
    (
        select result->>'status' = 'idempotent'
            and (result->>'server_revision')::bigint = 4
        from sync_results
        where label = 'cell_delete_retry'
    ),
    'retrying a delete with the same operation id is idempotent'
);
select ok(
    (
        select result->>'status' = 'idempotent'
            and (result->>'server_revision')::bigint = 4
        from sync_results
        where label = 'cell_delete_again'
    ),
    'deleting an already-tombstoned entity with a new operation id is idempotent'
);
select is(
    (select result->>'status' from sync_results where label = 'cell_delete_missing'),
    'dropped',
    'deleting a missing row is dropped'
);

select throws_ok(
    $$ select public.sync_delete_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-0000000000e5',
           '50000000-0000-0000-0000-000000000001'
       ) $$,
    'P0001',
    'operation id reused with changed payload',
    'reusing a delete operation id for a different entity is rejected'
);
select throws_ok(
    $$ select public.sync_delete_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'entry_value',
           '35000000-0000-0000-0000-0000000000b1',
           '50000000-0000-0000-0000-000000000004'
       ) $$,
    'P0001',
    'entity unavailable',
    'deleting another owner''s entity is rejected'
);
select throws_ok(
    $$ select public.sync_delete_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'widget',
           '35000000-0000-0000-0000-0000000000a1',
           '50000000-0000-0000-0000-000000000005'
       ) $$,
    'P0001',
    'invalid entity type',
    'an unknown entity type is rejected by delete'
);
select throws_ok(
    $$ select public.sync_delete_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           null::uuid
       ) $$,
    'P0001',
    'operation id required',
    'a missing delete operation id is rejected'
);

-- --------------------------------------------------------- column delete cascade
insert into sync_results (label, result)
values (
    'column_delete',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'column',
        '33000000-0000-0000-0000-0000000000e1',
        '50000000-0000-0000-0000-000000000006'
    )
);

select ok(
    (
        select result->>'status' = 'deleted'
            and (result->>'server_revision')::bigint = 5
        from sync_results
        where label = 'column_delete'
    ),
    'deleting a column tombstones it with the next column revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 5
        from public.columns
        where id = '33000000-0000-0000-0000-0000000000e1'
    ),
    'the deleted column row is tombstoned'
);
select ok(
    (
        select bool_and(deleted_at is not null)
        from public.entry_values
        where id in (
            '35000000-0000-0000-0000-0000000000e1',
            '35000000-0000-0000-0000-0000000000e2',
            '35000000-0000-0000-0000-0000000000e8'
        )
    ),
    'deleting a column tombstones its live cells'
);
select ok(
    (
        select server_revision = 5
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000e1'
    ),
    'the first cascaded cell takes the next entry value revision'
);
select ok(
    (
        select server_revision = 6
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000e2'
    ),
    'the second cascaded cell takes the following entry value revision'
);
select ok(
    (
        select server_revision = 7
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000e8'
    ),
    'the third cascaded cell takes the following entry value revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 8
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000f2'
    ),
    'a live cell of a tombstoned entry still cascades with the deleted column'
);
select ok(
    (
        select deleted_at is not null and server_revision = 9
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000e9'
    ),
    'an already-tombstoned cell is skipped by the cascade'
);
select ok(
    (
        select bool_and(deleted_at is null)
        from public.entry_values
        where id in (
            '35000000-0000-0000-0000-0000000000e5',
            '35000000-0000-0000-0000-0000000000e6'
        )
    ),
    'cells of other columns stay live'
);
select ok(
    (
        select deleted_at is null
        from public.columns
        where id = '33000000-0000-0000-0000-0000000000e2'
    ),
    'sibling columns stay live'
);

-- ---------------------------------------------------------- entry delete cascade
insert into sync_results (label, result)
values (
    'entry_delete',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'entry',
        '34000000-0000-0000-0000-0000000000e3',
        '50000000-0000-0000-0000-000000000007'
    )
);

select ok(
    (
        select result->>'status' = 'deleted'
            and (result->>'server_revision')::bigint = 1
        from sync_results
        where label = 'entry_delete'
    ),
    'deleting an entry tombstones it with the next entry revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 1
        from public.entries
        where id = '34000000-0000-0000-0000-0000000000e3'
    ),
    'the deleted entry row is tombstoned'
);
select ok(
    (
        select deleted_at is not null and server_revision = 9
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000e3'
    ),
    'deleting an entry tombstones its live cells with the next entry value revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 4
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000e7'
    ),
    'an already-tombstoned cell of the entry is skipped by the cascade'
);
select ok(
    (
        select deleted_at is null
        from public.entries
        where id = '34000000-0000-0000-0000-0000000000e2'
    ),
    'sibling entries stay live'
);

-- ----------------------------------------------------- collection delete cascade
insert into sync_results (label, result)
values (
    'collection_delete',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'collection',
        '32000000-0000-0000-0000-0000000000d1',
        '50000000-0000-0000-0000-000000000008'
    )
);

select ok(
    (
        select result->>'status' = 'deleted'
            and (result->>'server_revision')::bigint = 7
        from sync_results
        where label = 'collection_delete'
    ),
    'deleting a collection tombstones it with the next collection revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 7
        from public.collections
        where id = '32000000-0000-0000-0000-0000000000d1'
    ),
    'the deleted collection row is tombstoned'
);
select ok(
    (
        select bool_and(deleted_at is not null)
        from public.columns
        where id in (
            '33000000-0000-0000-0000-0000000000d1',
            '33000000-0000-0000-0000-0000000000d2'
        )
    ),
    'deleting a collection tombstones its live columns'
);
select ok(
    (
        select server_revision = 6
        from public.columns
        where id = '33000000-0000-0000-0000-0000000000d1'
    ),
    'the first cascaded column takes the next column revision'
);
select ok(
    (
        select server_revision = 7
        from public.columns
        where id = '33000000-0000-0000-0000-0000000000d2'
    ),
    'the second cascaded column takes the following column revision'
);
select ok(
    (
        select bool_and(deleted_at is not null)
        from public.entries
        where id in (
            '34000000-0000-0000-0000-0000000000d1',
            '34000000-0000-0000-0000-0000000000d2'
        )
    ),
    'deleting a collection tombstones its live entries'
);
select ok(
    (
        select server_revision = 2
        from public.entries
        where id = '34000000-0000-0000-0000-0000000000d1'
    ),
    'the first cascaded entry takes the next entry revision'
);
select ok(
    (
        select server_revision = 3
        from public.entries
        where id = '34000000-0000-0000-0000-0000000000d2'
    ),
    'the second cascaded entry takes the following entry revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 5
        from public.entries
        where id = '34000000-0000-0000-0000-0000000000d3'
    ),
    'an already-tombstoned entry is skipped by the collection cascade'
);
select ok(
    (
        select deleted_at is not null and server_revision = 10
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000d1'
    ),
    'the first cascaded cell takes the next entry value revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 11
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000d2'
    ),
    'the second cascaded cell takes the following entry value revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 12
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000d3'
    ),
    'the third cascaded cell takes the following entry value revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 13
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000d4'
    ),
    'the fourth cascaded cell takes the following entry value revision'
);
select ok(
    (
        select deleted_at is not null and server_revision = 7
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000d5'
    ),
    'an already-tombstoned cell is skipped by the collection cascade'
);
select ok(
    (
        select deleted_at is null
            and bundle_id = '31000000-0000-0000-0000-0000000000d1'
            and bundle_position = 2
        from public.collections
        where id = '32000000-0000-0000-0000-0000000000d2'
    ),
    'a collection delete leaves collection members of the same bundle untouched'
);

-- ------------------------------------------------------------ bundle delete detach
insert into sync_results (label, result)
values (
    'bundle_delete',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'bundle',
        '31000000-0000-0000-0000-0000000000d1',
        '50000000-0000-0000-0000-000000000009'
    )
);

select ok(
    (
        select result->>'status' = 'deleted'
            and (result->>'server_revision')::bigint = 5
        from sync_results
        where label = 'bundle_delete'
    ),
    'deleting a bundle tombstones it with the next bundle revision'
);
select ok(
    (
        select deleted_at is null
            and bundle_id is null
            and bundle_position is null
            and server_revision = 8
        from public.collections
        where id = '32000000-0000-0000-0000-0000000000d2'
    ),
    'deleting a bundle detaches its live member collections'
);
select ok(
    (
        select deleted_at is not null
            and bundle_id = '31000000-0000-0000-0000-0000000000d1'
            and server_revision = 7
        from public.collections
        where id = '32000000-0000-0000-0000-0000000000d1'
    ),
    'a tombstoned member collection is skipped by the bundle detach'
);

-- -------------------------------------------------------------- profile delete
insert into sync_results (label, result)
values (
    'profile_delete',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'profile',
        '30000000-0000-0000-0000-0000000000a1',
        '50000000-0000-0000-0000-00000000000a'
    )
);
insert into sync_results (label, result)
values (
    'profile_delete_again',
    public.sync_delete_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'profile',
        '30000000-0000-0000-0000-0000000000a1',
        '50000000-0000-0000-0000-00000000000b'
    )
);

select ok(
    (
        select result->>'status' = 'deleted'
            and (result->>'server_revision')::bigint = 3
        from sync_results
        where label = 'profile_delete'
    ),
    'deleting the owner profile tombstones it with the next profile revision'
);
select ok(
    (
        select result->>'status' = 'idempotent'
            and (result->>'server_revision')::bigint = 3
        from sync_results
        where label = 'profile_delete_again'
    ),
    'repeating a profile delete with a new operation id is idempotent'
);
select ok(
    (
        select deleted_at is not null and server_revision = 3
        from public.profiles
        where id = '30000000-0000-0000-0000-0000000000a1'
    ),
    'the deleted profile row is tombstoned'
);

insert into sync_results (label, result)
values (
    'profile_patch_after_delete',
    public.sync_patch_entity(
        '30000000-0000-0000-0000-0000000000a1',
        'profile',
        '30000000-0000-0000-0000-0000000000a1',
        '50000000-0000-0000-0000-00000000000c',
        'displayName',
        '"Back"'::jsonb
    )
);
select is(
    (select result->>'status' from sync_results where label = 'profile_patch_after_delete'),
    'dropped',
    'a patch on a tombstoned profile is dropped'
);

select throws_ok(
    $$ select public.sync_delete_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'profile',
           '30000000-0000-0000-0000-0000000000b2',
           '50000000-0000-0000-0000-00000000000d'
       ) $$,
    'P0001',
    'entity unavailable',
    'deleting another user''s profile id is rejected'
);
select throws_ok(
    $$ select public.sync_delete_entity(
           '30000000-0000-0000-0000-0000000000b2',
           'profile',
           '30000000-0000-0000-0000-0000000000b2',
           '50000000-0000-0000-0000-00000000000e'
       ) $$,
    'P0001',
    'owner unavailable',
    'a delete for a different owner than auth.uid() is rejected'
);

set local role anon;
select throws_ok(
    $$ select public.sync_delete_entity(
           '30000000-0000-0000-0000-0000000000a1',
           'bundle',
           '31000000-0000-0000-0000-000000000001',
           '50000000-0000-0000-0000-00000000000f'
       ) $$,
    '42501',
    null,
    'the anonymous role cannot execute sync_delete_entity'
);

reset role;

-- Receipts, stream heads, and untouched other-owner data.
select is(
    (select count(*)::integer
     from public.sync_create_operations
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and operation_id = '50000000-0000-0000-0000-000000000003'),
    0,
    'a dropped delete stores no operation receipt'
);
select is(
    (select count(*)::integer
     from public.sync_create_operations
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and operation_id = '50000000-0000-0000-0000-000000000001'),
    1,
    'a fresh delete stores one operation receipt'
);
select is(
    (select count(*)::integer
     from public.sync_create_operations
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'),
    5,
    'bundle receipts count every applied bundle operation'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'),
    5::bigint,
    'the bundle stream counts successful patch and delete writes only'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'collection'),
    8::bigint,
    'the collection stream counts successful patches, deletes, and detaches'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'column'),
    7::bigint,
    'the column stream counts successful patches and cascaded deletes'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry'),
    3::bigint,
    'the entry stream counts successful cascaded deletes'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'entry_value'),
    13::bigint,
    'the entry value stream counts successful patches and cascaded deletes'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '30000000-0000-0000-0000-0000000000a1'
       and entity_type = 'profile'),
    3::bigint,
    'the profile stream counts the sign-up profile, displayName patch, and profile delete'
);
select is(
    (select name from public.bundles where id = '31000000-0000-0000-0000-0000000000b1'),
    'Owner B bundle',
    'another owner''s bundle row is unchanged'
);
select ok(
    (
        select deleted_at is null and value = '"Owner B cell"'::jsonb
        from public.entry_values
        where id = '35000000-0000-0000-0000-0000000000b1'
    ),
    'another owner''s cell row is unchanged'
);

select * from finish();
rollback;
