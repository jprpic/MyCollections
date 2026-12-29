begin;

select plan(37);

-- ------------------------------------------------ seeded accounts and profiles
select is(
    (select count(*)::integer
     from auth.users
     where id in (
         '50000000-0000-0000-0000-000000000001',
         '50000000-0000-0000-0000-000000000002'
     )
       and email in (
           'collector@mycollections.test',
           'reader@mycollections.test'
       )
       and email_confirmed_at is not null),
    2,
    'two seeded auth accounts exist and are confirmed'
);

select is(
    (select display_name
     from public.profiles
     where id = '50000000-0000-0000-0000-000000000001'),
    'Collector 00000001',
    'the collector profile has its generated display name'
);
select is(
    (select display_name
     from public.profiles
     where id = '50000000-0000-0000-0000-000000000002'),
    'Collector 00000002',
    'the reader profile has its generated display name'
);
select is(
    (select server_revision
     from public.profiles
     where id = '50000000-0000-0000-0000-000000000001'),
    1::bigint,
    'the collector profile has a pullable revision'
);
select is(
    (select server_revision
     from public.profiles
     where id = '50000000-0000-0000-0000-000000000002'),
    1::bigint,
    'the reader profile has a pullable revision'
);

-- --------------------------------------------------------- fixture bundles
select is(
    (select count(*)::integer
     from public.bundles
     where id in (
         'a0000000-0000-0000-0000-000000000001',
         'a0000000-0000-0000-0000-000000000002',
         'a0000000-0000-0000-0000-000000000003'
     )),
    3,
    'the seeded bundles are present'
);
select ok(
    (
        select visibility = 'public' and deleted_at is null
        from public.bundles
        where id = 'a0000000-0000-0000-0000-000000000001'
    ),
    'Local Showcase is a live public bundle'
);
select ok(
    (
        select visibility = 'private' and deleted_at is null
        from public.bundles
        where id = 'a0000000-0000-0000-0000-000000000002'
    ),
    'Private Shelf is a live private bundle'
);
select ok(
    (
        select visibility = 'public' and deleted_at is not null
        from public.bundles
        where id = 'a0000000-0000-0000-0000-000000000003'
    ),
    'Removed Bundle is a public tombstone'
);
select is(
    (select count(*)::integer
     from public.collections
     where bundle_id = 'a0000000-0000-0000-0000-000000000001'
       and deleted_at is null),
    2,
    'Local Showcase has two live member collections'
);
select is(
    (select id::text || ':' || visibility || ':' || bundle_position::text
     from public.collections
     where bundle_id = 'a0000000-0000-0000-0000-000000000001'
       and deleted_at is null
       and bundle_position = 1),
    'b0000000-0000-0000-0000-000000000002:public:1',
    'Local Showcase position 1 is the public Shared Wishlist'
);
select is(
    (select id::text || ':' || visibility || ':' || bundle_position::text
     from public.collections
     where bundle_id = 'a0000000-0000-0000-0000-000000000001'
       and deleted_at is null
       and bundle_position = 2),
    'b0000000-0000-0000-0000-000000000003:private:2',
    'Local Showcase position 2 is the private Secret Wishlist'
);
select is(
    (select count(*)::integer
     from public.collections
     where bundle_id = 'a0000000-0000-0000-0000-000000000003'),
    0,
    'Removed Bundle has no remaining member collections'
);

-- ------------------------------------------------------- fixture collections
select is(
    (select count(*)::integer
     from public.collections
     where id in (
         'b0000000-0000-0000-0000-000000000001',
         'b0000000-0000-0000-0000-000000000002',
         'b0000000-0000-0000-0000-000000000003',
         'b0000000-0000-0000-0000-000000000004',
         'b0000000-0000-0000-0000-000000000005'
     )),
    5,
    'the seeded collections are present'
);
select ok(
    (
        select visibility = 'public'
            and bundle_id is null
            and bundle_position is null
            and deleted_at is null
        from public.collections
        where id = 'b0000000-0000-0000-0000-000000000001'
    ),
    'Shared Vinyls is a live public standalone collection'
);
select is(
    (select visibility || ':' || bundle_id::text || ':' || bundle_position::text
     from public.collections
     where id = 'b0000000-0000-0000-0000-000000000004'),
    'private:a0000000-0000-0000-0000-000000000002:1',
    'Private Notes is the private first member of Private Shelf'
);
select ok(
    (
        select visibility = 'public' and deleted_at is not null
        from public.collections
        where id = 'b0000000-0000-0000-0000-000000000005'
    ),
    'Removed Public List is a public tombstone'
);

-- ------------------------------------------------------------ enum ordering
select is(
    (
        select string_agg(enum_entry.value ->> 'label', ',' order by enum_entry.ordinality)
        from jsonb_array_elements(
            (
                select enum_values
                from public.columns
                where id = 'c0000000-0000-0000-0000-000000000003'
            )
        ) with ordinality as enum_entry(value, ordinality)
    ),
    'M,NM,VG+,VG,G+,G,F,P',
    'the seeded Condition enum labels keep M to P order'
);
select is(
    (
        select string_agg(enum_entry.value ->> 'id', ',' order by enum_entry.ordinality)
        from jsonb_array_elements(
            (
                select enum_values
                from public.columns
                where id = 'c0000000-0000-0000-0000-000000000003'
            )
        ) with ordinality as enum_entry(value, ordinality)
    ),
    'm,nm,vgp,vg,gp,g,f,p',
    'the seeded Condition enum keeps its stable value ids'
);
select is(
    (
        select string_agg(enum_entry.value ->> 'label', ',' order by enum_entry.ordinality)
        from jsonb_array_elements(
            (
                select enum_values
                from public.columns
                where id = 'c0000000-0000-0000-0000-000000000007'
            )
        ) with ordinality as enum_entry(value, ordinality)
    ),
    'High,Medium,Low',
    'the seeded Priority enum labels are ordered'
);

-- --------------------------------------------------------- entries and cells
select is(
    (select count(*)::integer
     from public.entries
     where collection_id = 'b0000000-0000-0000-0000-000000000001'
       and deleted_at is null),
    3,
    'Shared Vinyls has the three seeded entries'
);
select is(
    (select count(*)::integer
     from public.entries
     where collection_id = 'b0000000-0000-0000-0000-000000000002'
       and deleted_at is null),
    2,
    'Shared Wishlist has the two seeded entries'
);
select is(
    (select count(*)::integer
     from public.entry_values
     where owner_id = '50000000-0000-0000-0000-000000000001'
       and deleted_at is null),
    20,
    'the collector owns the twenty seeded live cell values'
);
select is(
    (select count(*)::integer
     from public.entry_values
     where id = 'e5a1f013-fd22-574c-ba70-0d6160ad667b'
       and entry_id = 'd0000000-0000-0000-0000-000000000002'
       and column_id = 'c0000000-0000-0000-0000-000000000002'
       and value = '"The Beatles"'::jsonb),
    1,
    'a seeded text cell uses the deterministic cell id for its entry and column'
);
select is(
    (select count(*)::integer
     from public.entry_values
     where id = 'f85cfb30-25cb-5577-b65d-ba62cfdb3198'
       and entry_id = 'd0000000-0000-0000-0000-000000000001'
       and column_id = 'c0000000-0000-0000-0000-000000000003'
       and value = '"vgp"'::jsonb),
    1,
    'a seeded enum cell stores the enum value id'
);
select is(
    (select count(*)::integer
     from public.entry_values
     where id = '1121b967-0992-52f9-830e-f4aff8ae87a9'
       and entry_id = 'd0000000-0000-0000-0000-000000000001'
       and column_id = 'c0000000-0000-0000-0000-000000000004'
       and value = '1959'::jsonb),
    1,
    'a seeded number cell stores a JSON number'
);
select is(
    (select count(*)::integer
     from public.entry_values
     where entry_id = 'd0000000-0000-0000-0000-000000000003'
       and column_id = 'c0000000-0000-0000-0000-000000000005'),
    0,
    'Discovery has no seeded Notes cell for the empty value'
);

-- ------------------------------------------------------- pullability at cursor 0
set local role authenticated;
select set_config(
    'request.jwt.claim.sub',
    '50000000-0000-0000-0000-000000000001',
    true
);

create temp table seed_pull_results (
    label text primary key,
    result jsonb
);

insert into seed_pull_results (label, result)
values
    (
        'collector_bundle',
        public.sync_pull_delta(
            '50000000-0000-0000-0000-000000000001',
            'bundle',
            0
        )
    ),
    (
        'collector_collection',
        public.sync_pull_delta(
            '50000000-0000-0000-0000-000000000001',
            'collection',
            0
        )
    ),
    (
        'collector_column',
        public.sync_pull_delta(
            '50000000-0000-0000-0000-000000000001',
            'column',
            0
        )
    ),
    (
        'collector_entry',
        public.sync_pull_delta(
            '50000000-0000-0000-0000-000000000001',
            'entry',
            0
        )
    ),
    (
        'collector_entry_value',
        public.sync_pull_delta(
            '50000000-0000-0000-0000-000000000001',
            'entry_value',
            0
        )
    ),
    (
        'collector_profile',
        public.sync_pull_delta(
            '50000000-0000-0000-0000-000000000001',
            'profile',
            0
        )
    );

select ok(
    (
        select bool_and((result ->> 'status') = 'ok')
        from seed_pull_results
        where label like 'collector_%'
    ),
    'every seeded collector stream pulls ok from cursor 0'
);
select is(
    (select jsonb_array_length(result -> 'entities')
     from seed_pull_results
     where label = 'collector_bundle'),
    3,
    'the collector bundle delta returns all three seeded bundles including the tombstone'
);
select is(
    (select jsonb_array_length(result -> 'entities')
     from seed_pull_results
     where label = 'collector_collection'),
    5,
    'the collector collection delta returns all five seeded collections including the tombstone'
);
select is(
    (select jsonb_array_length(result -> 'entities')
     from seed_pull_results
     where label = 'collector_column'),
    9,
    'the collector column delta returns all nine seeded columns'
);
select is(
    (select jsonb_array_length(result -> 'entities')
     from seed_pull_results
     where label = 'collector_entry'),
    7,
    'the collector entry delta returns all seven seeded entries'
);
select is(
    (select jsonb_array_length(result -> 'entities')
     from seed_pull_results
     where label = 'collector_entry_value'),
    20,
    'the collector entry value delta returns all twenty seeded cells'
);
select is(
    (select jsonb_array_length(result -> 'entities')
     from seed_pull_results
     where label = 'collector_profile'),
    1,
    'the collector profile delta returns the seeded profile'
);

select set_config(
    'request.jwt.claim.sub',
    '50000000-0000-0000-0000-000000000002',
    true
);

insert into seed_pull_results (label, result)
values (
    'reader_profile',
    public.sync_pull_delta(
        '50000000-0000-0000-0000-000000000002',
        'profile',
        0
    )
);

select is(
    (select result ->> 'status'
     from seed_pull_results
     where label = 'reader_profile'),
    'ok',
    'the reader profile stream pulls ok from cursor 0'
);
select is(
    (select jsonb_array_length(result -> 'entities')
     from seed_pull_results
     where label = 'reader_profile'),
    1,
    'the reader profile delta returns the seeded profile'
);
select ok(
    exists (
        select 1
        from seed_pull_results,
            jsonb_array_elements(result -> 'entities') as entity
        where label = 'collector_bundle'
          and entity ->> 'entity_id' = 'a0000000-0000-0000-0000-000000000003'
          and entity ->> 'deleted_at' is not null
    ),
    'the collector bundle delta carries the removed fixture as a tombstone'
);

reset role;

select * from finish();
rollback;
