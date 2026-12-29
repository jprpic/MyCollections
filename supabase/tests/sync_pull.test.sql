begin;

select plan(67);

insert into auth.users (id, email, raw_user_meta_data)
values
    ('60000000-0000-0000-0000-0000000000a1', 'pull-owner-a@example.test', '{}'),
    ('60000000-0000-0000-0000-0000000000b2', 'pull-owner-b@example.test', '{}');

update public.profiles
set display_name = 'Ada', server_revision = 0
where id = '60000000-0000-0000-0000-0000000000a1';

update public.profiles
set display_name = 'Bob', server_revision = 3
where id = '60000000-0000-0000-0000-0000000000b2';

-- Owner A bundles: one below the delta cursor, one live above it, one tombstone.
insert into public.bundles (
    id, owner_id, name, description, visibility, created_at, deleted_at, server_revision
)
values
    (
        '61000000-0000-0000-0000-000000000001',
        '60000000-0000-0000-0000-0000000000a1',
        'Alpha',
        null,
        'private',
        '2026-12-27T10:00:00Z',
        null,
        2
    ),
    (
        '61000000-0000-0000-0000-000000000003',
        '60000000-0000-0000-0000-0000000000a1',
        'Beta',
        'Second',
        'public',
        '2026-12-27T10:02:00Z',
        null,
        4
    ),
    (
        '61000000-0000-0000-0000-000000000002',
        '60000000-0000-0000-0000-0000000000a1',
        'Gone',
        'Bye',
        'public',
        '2026-12-27T10:01:00Z',
        now(),
        5
    );

-- Owner B bundle that must never appear in owner A's pulls.
insert into public.bundles (
    id, owner_id, name, description, visibility, created_at, deleted_at, server_revision
)
values (
    '61000000-0000-0000-0000-0000000000b1',
    '60000000-0000-0000-0000-0000000000b2',
    'Other owner',
    null,
    'private',
    '2026-12-27T10:00:00Z',
    null,
    9
);

insert into public.collections (
    id, owner_id, name, description, visibility, bundle_id, bundle_position,
    created_at, deleted_at, server_revision
)
values
    (
        '62000000-0000-0000-0000-000000000001',
        '60000000-0000-0000-0000-0000000000a1',
        'Vinyls',
        'LPs',
        'private',
        '61000000-0000-0000-0000-000000000001',
        1,
        '2026-12-27T10:00:00Z',
        null,
        3
    ),
    (
        '62000000-0000-0000-0000-000000000002',
        '60000000-0000-0000-0000-0000000000a1',
        'Deleted list',
        null,
        'private',
        null,
        null,
        '2026-12-27T10:01:00Z',
        now(),
        6
    );

insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values,
    created_at, deleted_at, server_revision
)
values
    (
        '63000000-0000-0000-0000-000000000001',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-000000000001',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T10:00:00Z',
        null,
        4
    ),
    (
        '63000000-0000-0000-0000-000000000002',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-000000000001',
        'Condition',
        'enum',
        2,
        '[{"id":"m","label":"M"},{"id":"vg","label":"VG"}]'::jsonb,
        '2026-12-27T10:00:00Z',
        null,
        7
    ),
    (
        '63000000-0000-0000-0000-000000000003',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-000000000001',
        'Gone column',
        'text',
        3,
        null,
        '2026-12-27T10:00:00Z',
        now(),
        8
    );

insert into public.entries (
    id, owner_id, collection_id, created_at, deleted_at, server_revision
)
values
    (
        '64000000-0000-0000-0000-000000000001',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-000000000001',
        '2026-12-27T10:00:00Z',
        null,
        2
    ),
    (
        '64000000-0000-0000-0000-000000000002',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-000000000001',
        '2026-12-27T10:01:00Z',
        now(),
        4
    );

insert into public.entry_values (
    id, owner_id, collection_id, entry_id, column_id, value,
    created_at, deleted_at, server_revision
)
values
    (
        '65000000-0000-0000-0000-000000000001',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-000000000001',
        '64000000-0000-0000-0000-000000000001',
        '63000000-0000-0000-0000-000000000001',
        '"Miles"'::jsonb,
        '2026-12-27T10:00:00Z',
        null,
        3
    ),
    (
        '65000000-0000-0000-0000-000000000002',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-000000000001',
        '64000000-0000-0000-0000-000000000001',
        '63000000-0000-0000-0000-000000000001',
        '"gone"'::jsonb,
        '2026-12-27T10:01:00Z',
        now(),
        5
    );

insert into public.sync_streams (owner_id, entity_type, high_water_revision, minimum_valid_revision)
values
    ('60000000-0000-0000-0000-0000000000a1', 'bundle', 10, 2),
    ('60000000-0000-0000-0000-0000000000a1', 'collection', 10, 0),
    ('60000000-0000-0000-0000-0000000000a1', 'column', 10, 0),
    ('60000000-0000-0000-0000-0000000000a1', 'entry', 10, 0),
    ('60000000-0000-0000-0000-0000000000a1', 'entry_value', 10, 0),
    ('60000000-0000-0000-0000-0000000000a1', 'profile', 10, 0)
on conflict (owner_id, entity_type) do update
set
    high_water_revision = excluded.high_water_revision,
    minimum_valid_revision = excluded.minimum_valid_revision;

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-0000000000a1',
                  true);

create temp table sync_pull_results (
    label text primary key,
    result jsonb
);

-- ------------------------------------------------------------------ bundle delta
insert into sync_pull_results (label, result)
values (
    'bundle_delta',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'bundle',
        2
    )
);

select is(
    (select result->>'status' from sync_pull_results where label = 'bundle_delta'),
    'ok',
    'a valid bundle delta returns ok'
);
select is(
    (select result->>'entity_type' from sync_pull_results where label = 'bundle_delta'),
    'bundle',
    'the delta envelope names the stream entity type'
);
select is(
    (select (result->>'high_water_revision')::bigint
     from sync_pull_results where label = 'bundle_delta'),
    10::bigint,
    'a delta carries the stream high water revision'
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'bundle_delta'),
    2,
    'a delta returns only rows above the cursor for the calling owner'
);
select is(
    (select result->'entities'->0->>'entity_id'
     from sync_pull_results where label = 'bundle_delta'),
    '61000000-0000-0000-0000-000000000003',
    'delta rows are ordered by revision'
);
select is(
    (select result->'entities'->1->>'entity_id'
     from sync_pull_results where label = 'bundle_delta'),
    '61000000-0000-0000-0000-000000000002',
    'delta rows continue in revision order'
);
select is(
    (select (result->'entities'->0->>'server_revision')::bigint
     from sync_pull_results where label = 'bundle_delta'),
    4::bigint,
    'each delta row carries its server revision'
);
select ok(
    (
        select result->'entities'->0->'fields'->>'name' = 'Beta'
            and result->'entities'->0->'fields'->>'description' = 'Second'
            and result->'entities'->0->'fields'->>'visibility' = 'public'
            and result->'entities'->0->'fields'->>'createdAt' is not null
        from sync_pull_results
        where label = 'bundle_delta'
    ),
    'a live delta row carries its camelCase fields'
);
select ok(
    (
        select result->'entities'->0->'deleted_at' = 'null'::jsonb
        from sync_pull_results
        where label = 'bundle_delta'
    ),
    'a live delta row has a null deleted_at'
);
select ok(
    (
        select result->'entities'->1->'deleted_at' is not null
            and result->'entities'->1->'fields' = 'null'::jsonb
        from sync_pull_results
        where label = 'bundle_delta'
    ),
    'a delta tombstone carries deleted_at and null fields'
);

insert into sync_pull_results (label, result)
values (
    'bundle_delta_none',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'bundle',
        5
    )
);
select is(
    (select result->>'status' from sync_pull_results where label = 'bundle_delta_none'),
    'ok',
    'a delta at the newest row still returns ok'
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'bundle_delta_none'),
    0,
    'a delta with no newer rows returns an empty entity list'
);

insert into sync_pull_results (label, result)
values (
    'bundle_delta_high_water',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'bundle',
        10
    )
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'bundle_delta_high_water'),
    0,
    'a delta at the high water revision returns nothing'
);

-- --------------------------------------------------------------- cursor expiry
insert into sync_pull_results (label, result)
values (
    'bundle_delta_stale_cursor',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'bundle',
        1
    )
);
select is(
    (select result->>'status' from sync_pull_results where label = 'bundle_delta_stale_cursor'),
    'cursor_expired',
    'a cursor older than the stream minimum valid revision expires'
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'bundle_delta_stale_cursor'),
    0,
    'an expired cursor returns an empty entity list'
);
select is(
    (select (result->>'high_water_revision')::bigint
     from sync_pull_results where label = 'bundle_delta_stale_cursor'),
    10::bigint,
    'an expired cursor still reports the stream high water revision'
);

insert into sync_pull_results (label, result)
values (
    'bundle_delta_future_cursor',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'bundle',
        11
    )
);
select is(
    (select result->>'status' from sync_pull_results where label = 'bundle_delta_future_cursor'),
    'cursor_expired',
    'a cursor ahead of the stream high water revision expires'
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'bundle_delta_future_cursor'),
    0,
    'a future cursor returns an empty entity list'
);
select is(
    (select (result->>'high_water_revision')::bigint
     from sync_pull_results where label = 'bundle_delta_future_cursor'),
    10::bigint,
    'a future cursor reports the current high water revision'
);

-- -------------------------------------------------------------- bundle snapshot
insert into sync_pull_results (label, result)
values (
    'bundle_snapshot',
    public.sync_pull_snapshot(
        '60000000-0000-0000-0000-0000000000a1',
        'bundle'
    )
);
select is(
    (select result->>'status' from sync_pull_results where label = 'bundle_snapshot'),
    'ok',
    'a snapshot returns ok'
);
select is(
    (select (result->>'high_water_revision')::bigint
     from sync_pull_results where label = 'bundle_snapshot'),
    10::bigint,
    'a snapshot carries the stream high water revision'
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'bundle_snapshot'),
    2,
    'a snapshot returns only live rows for the calling owner'
);
select is(
    (select result->'entities'->0->>'entity_id'
     from sync_pull_results where label = 'bundle_snapshot'),
    '61000000-0000-0000-0000-000000000001',
    'snapshot rows are ordered by id'
);
select is(
    (select result->'entities'->1->>'entity_id'
     from sync_pull_results where label = 'bundle_snapshot'),
    '61000000-0000-0000-0000-000000000003',
    'snapshot rows continue in id order'
);
select ok(
    (
        select result->'entities'->0->'deleted_at' = 'null'::jsonb
            and result->'entities'->1->'deleted_at' = 'null'::jsonb
        from sync_pull_results
        where label = 'bundle_snapshot'
    ),
    'snapshot rows carry a null deleted_at'
);
select is(
    (select result->'entities'->0->'fields'->>'name'
     from sync_pull_results where label = 'bundle_snapshot'),
    'Alpha',
    'snapshot rows carry their fields'
);

-- ---------------------------------------------------------------- collection delta
insert into sync_pull_results (label, result)
values (
    'collection_delta',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'collection',
        0
    )
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'collection_delta'),
    2,
    'a collection delta returns live and tombstoned rows'
);
select is(
    (select result->'entities'->0->>'entity_id'
     from sync_pull_results where label = 'collection_delta'),
    '62000000-0000-0000-0000-000000000001',
    'collection delta rows are ordered by revision'
);
select is(
    (select result->'entities'->1->>'entity_id'
     from sync_pull_results where label = 'collection_delta'),
    '62000000-0000-0000-0000-000000000002',
    'collection delta tombstones follow by revision'
);
select ok(
    (
        select result->'entities'->0->'fields'->>'name' = 'Vinyls'
            and result->'entities'->0->'fields'->>'description' = 'LPs'
            and result->'entities'->0->'fields'->>'visibility' = 'private'
            and result->'entities'->0->'fields'->>'bundleId'
                = '61000000-0000-0000-0000-000000000001'
            and (result->'entities'->0->'fields'->>'bundlePosition')::integer = 1
            and result->'entities'->0->'fields'->>'createdAt' is not null
        from sync_pull_results
        where label = 'collection_delta'
    ),
    'collection delta fields match the create response projection'
);
select ok(
    (
        select result->'entities'->1->'fields' = 'null'::jsonb
        from sync_pull_results
        where label = 'collection_delta'
    ),
    'a collection tombstone carries null fields'
);

-- -------------------------------------------------------------------- column delta
insert into sync_pull_results (label, result)
values (
    'column_delta',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'column',
        0
    )
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'column_delta'),
    3,
    'a column delta includes live columns and tombstones'
);
select is(
    (select result->'entities'->0->>'entity_id'
     from sync_pull_results where label = 'column_delta'),
    '63000000-0000-0000-0000-000000000001',
    'column delta rows start at the lowest revision'
);
select is(
    (select result->'entities'->1->>'entity_id'
     from sync_pull_results where label = 'column_delta'),
    '63000000-0000-0000-0000-000000000002',
    'column delta rows continue in revision order'
);
select is(
    (select result->'entities'->2->>'entity_id'
     from sync_pull_results where label = 'column_delta'),
    '63000000-0000-0000-0000-000000000003',
    'column delta tombstones are ordered last by revision'
);
select ok(
    (
        select result->'entities'->0->'fields'->>'collectionId'
                = '62000000-0000-0000-0000-000000000001'
            and result->'entities'->0->'fields'->>'label' = 'Name'
            and result->'entities'->0->'fields'->>'dataType' = 'text'
            and (result->'entities'->0->'fields'->>'position')::integer = 1
            and result->'entities'->0->'fields'->'enumValues' = 'null'::jsonb
            and result->'entities'->0->'fields'->>'createdAt' is not null
        from sync_pull_results
        where label = 'column_delta'
    ),
    'column delta fields include the data type and position'
);
select ok(
    (
        select result->'entities'->1->'fields'->'enumValues'->0->>'id' = 'm'
            and result->'entities'->1->'fields'->'enumValues'->1->>'label' = 'VG'
        from sync_pull_results
        where label = 'column_delta'
    ),
    'an enum column delta carries its enum values array'
);
select ok(
    (
        select result->'entities'->2->'fields' = 'null'::jsonb
        from sync_pull_results
        where label = 'column_delta'
    ),
    'a column tombstone carries null fields'
);

-- --------------------------------------------------------------------- entry delta
insert into sync_pull_results (label, result)
values (
    'entry_delta',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'entry',
        0
    )
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'entry_delta'),
    2,
    'an entry delta includes live entries and tombstones'
);
select ok(
    (
        select result->'entities'->0->>'entity_id' = '64000000-0000-0000-0000-000000000001'
            and result->'entities'->0->'fields'->>'collectionId'
                = '62000000-0000-0000-0000-000000000001'
            and result->'entities'->0->'fields'->>'createdAt' is not null
        from sync_pull_results
        where label = 'entry_delta'
    ),
    'an entry delta row carries collectionId and createdAt'
);
select ok(
    (
        select result->'entities'->1->'fields' = 'null'::jsonb
            and result->'entities'->1->'deleted_at' is not null
        from sync_pull_results
        where label = 'entry_delta'
    ),
    'an entry tombstone carries deleted_at and null fields'
);

-- --------------------------------------------------------------- entry_value delta
insert into sync_pull_results (label, result)
values (
    'cell_delta',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'entry_value',
        0
    )
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'cell_delta'),
    2,
    'a cell delta includes live cells and tombstones'
);
select ok(
    (
        select result->'entities'->0->'fields'->>'collectionId'
                = '62000000-0000-0000-0000-000000000001'
            and result->'entities'->0->'fields'->>'entryId'
                = '64000000-0000-0000-0000-000000000001'
            and result->'entities'->0->'fields'->>'columnId'
                = '63000000-0000-0000-0000-000000000001'
            and result->'entities'->0->'fields'->>'value' = 'Miles'
        from sync_pull_results
        where label = 'cell_delta'
    ),
    'a cell delta row carries its ids and value'
);
select ok(
    (
        select result->'entities'->1->'fields' = 'null'::jsonb
            and result->'entities'->1->'deleted_at' is not null
        from sync_pull_results
        where label = 'cell_delta'
    ),
    'a cell tombstone carries deleted_at and null fields'
);

-- ------------------------------------------------------------------ profile stream
insert into sync_pull_results (label, result)
values (
    'profile_snapshot',
    public.sync_pull_snapshot(
        '60000000-0000-0000-0000-0000000000a1',
        'profile'
    )
);
select is(
    (select result->>'status' from sync_pull_results where label = 'profile_snapshot'),
    'ok',
    'a profile snapshot returns ok'
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'profile_snapshot'),
    1,
    'a profile snapshot returns only the caller profile'
);
select ok(
    (
        select result->'entities'->0->>'entity_id'
                = '60000000-0000-0000-0000-0000000000a1'
            and result->'entities'->0->'fields'->>'displayName' = 'Ada'
            and result->'entities'->0->'deleted_at' = 'null'::jsonb
        from sync_pull_results
        where label = 'profile_snapshot'
    ),
    'a revision-zero profile row is returned by a snapshot'
);

insert into sync_pull_results (label, result)
values (
    'profile_delta_zero',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'profile',
        0
    )
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'profile_delta_zero'),
    0,
    'a profile at revision zero is not returned by a delta after zero'
);

reset role;
update public.profiles
set server_revision = 4
where id = '60000000-0000-0000-0000-0000000000a1';
set local role authenticated;

insert into sync_pull_results (label, result)
values (
    'profile_delta_after',
    public.sync_pull_delta(
        '60000000-0000-0000-0000-0000000000a1',
        'profile',
        0
    )
);
select ok(
    (
        select jsonb_array_length(result->'entities') = 1
            and result->'entities'->0->>'entity_id'
                = '60000000-0000-0000-0000-0000000000a1'
            and result->'entities'->0->'fields'->>'displayName' = 'Ada'
        from sync_pull_results
        where label = 'profile_delta_after'
    ),
    'a profile above the cursor is returned by a delta'
);

-- ------------------------------------------------------------ snapshot per type
insert into sync_pull_results (label, result)
values (
    'collection_snapshot',
    public.sync_pull_snapshot(
        '60000000-0000-0000-0000-0000000000a1',
        'collection'
    )
);
select is(
    (select jsonb_array_length(result->'entities')
     from sync_pull_results where label = 'collection_snapshot'),
    1,
    'a collection snapshot omits tombstones'
);
select is(
    (select result->'entities'->0->>'entity_id'
     from sync_pull_results where label = 'collection_snapshot'),
    '62000000-0000-0000-0000-000000000001',
    'a collection snapshot returns the live collection'
);

insert into sync_pull_results (label, result)
values (
    'column_snapshot',
    public.sync_pull_snapshot(
        '60000000-0000-0000-0000-0000000000a1',
        'column'
    )
);
select ok(
    (
        select jsonb_array_length(result->'entities') = 2
            and result->'entities'->0->>'entity_id'
                = '63000000-0000-0000-0000-000000000001'
            and result->'entities'->1->>'entity_id'
                = '63000000-0000-0000-0000-000000000002'
        from sync_pull_results
        where label = 'column_snapshot'
    ),
    'a column snapshot returns live columns ordered by id'
);

insert into sync_pull_results (label, result)
values (
    'entry_snapshot',
    public.sync_pull_snapshot(
        '60000000-0000-0000-0000-0000000000a1',
        'entry'
    )
);
select ok(
    (
        select jsonb_array_length(result->'entities') = 1
            and result->'entities'->0->>'entity_id'
                = '64000000-0000-0000-0000-000000000001'
        from sync_pull_results
        where label = 'entry_snapshot'
    ),
    'an entry snapshot returns live entries only'
);

insert into sync_pull_results (label, result)
values (
    'cell_snapshot',
    public.sync_pull_snapshot(
        '60000000-0000-0000-0000-0000000000a1',
        'entry_value'
    )
);
select ok(
    (
        select jsonb_array_length(result->'entities') = 1
            and result->'entities'->0->>'entity_id'
                = '65000000-0000-0000-0000-000000000001'
        from sync_pull_results
        where label = 'cell_snapshot'
    ),
    'a cell snapshot returns live cells only'
);

-- ------------------------------------------------------------------ validation
select throws_ok(
    $$ select public.sync_pull_delta(
           '60000000-0000-0000-0000-0000000000a1',
           'widget',
           0
       ) $$,
    'P0001',
    'invalid entity type',
    'a delta for an unknown entity type is rejected'
);
select throws_ok(
    $$ select public.sync_pull_snapshot(
           '60000000-0000-0000-0000-0000000000a1',
           'widget'
       ) $$,
    'P0001',
    'invalid entity type',
    'a snapshot for an unknown entity type is rejected'
);
select throws_ok(
    $$ select public.sync_pull_delta(
           '60000000-0000-0000-0000-0000000000a1',
           'bundle',
           -1
       ) $$,
    'P0001',
    'invalid revision cursor',
    'a negative delta cursor is rejected'
);
select throws_ok(
    $$ select public.sync_pull_delta(
           '60000000-0000-0000-0000-0000000000a1',
           'bundle',
           null::bigint
       ) $$,
    'P0001',
    'invalid revision cursor',
    'a null delta cursor is rejected'
);
select throws_ok(
    $$ select public.sync_pull_delta(
           '60000000-0000-0000-0000-0000000000b2',
           'bundle',
           0
       ) $$,
    'P0001',
    'owner unavailable',
    'a pull for a different owner than auth.uid() is rejected'
);
select throws_ok(
    $$ select public.sync_pull_snapshot(
           '60000000-0000-0000-0000-0000000000b2',
           'bundle'
       ) $$,
    'P0001',
    'owner unavailable',
    'a snapshot for a different owner than auth.uid() is rejected'
);

set local role anon;
select throws_ok(
    $$ select public.sync_pull_delta(
           '60000000-0000-0000-0000-0000000000a1',
           'bundle',
           0
       ) $$,
    '42501',
    null,
    'the anonymous role cannot execute sync_pull_delta'
);
select throws_ok(
    $$ select public.sync_pull_snapshot(
           '60000000-0000-0000-0000-0000000000a1',
           'bundle'
       ) $$,
    '42501',
    null,
    'the anonymous role cannot execute sync_pull_snapshot'
);

set local role authenticated;
select throws_ok(
    $$ select public.sync_pull_rows(
           '60000000-0000-0000-0000-0000000000a1',
           'bundle',
           0::bigint
       ) $$,
    '42501',
    null,
    'authenticated users cannot execute the internal pull helper'
);

reset role;

-- ------------------------------------------------------------ read-only side effects
select is(
    (select count(*)::integer
     from public.sync_create_operations
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    0,
    'pull calls write no operation receipts'
);
select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '60000000-0000-0000-0000-0000000000a1'
       and entity_type = 'bundle'),
    10::bigint,
    'pull calls consume no revisions'
);
select is(
    (select count(*)::integer
     from public.bundles
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    3,
    'pull calls leave bundle rows unchanged'
);
select is(
    (select count(*)::integer
     from public.collections
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    2,
    'pull calls leave collection rows unchanged'
);

select * from finish();

rollback;
