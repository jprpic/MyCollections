begin;

select plan(46);

insert into auth.users (id, email, raw_user_meta_data)
values
    (
        '60000000-0000-0000-0000-0000000000a1',
        'public-owner-a@example.test',
        '{"given_name":"Ada"}'
    ),
    (
        '60000000-0000-0000-0000-0000000000b2',
        'public-owner-b@example.test',
        '{"given_name":"Grace"}'
    ),
    (
        '60000000-0000-0000-0000-0000000000c3',
        'public-reader@example.test',
        '{"given_name":"Linus"}'
    );

insert into public.bundles (id, owner_id, name, visibility, created_at, deleted_at)
values
    (
        '61000000-0000-0000-0000-0000000000a1',
        '60000000-0000-0000-0000-0000000000a1',
        'Public bundle',
        'public',
        '2026-12-27T10:00:00Z',
        null
    ),
    (
        '61000000-0000-0000-0000-0000000000a2',
        '60000000-0000-0000-0000-0000000000a1',
        'Private bundle',
        'private',
        '2026-12-27T10:00:00Z',
        null
    ),
    (
        '61000000-0000-0000-0000-0000000000a3',
        '60000000-0000-0000-0000-0000000000a1',
        'Deleted public bundle',
        'public',
        '2026-12-27T10:00:00Z',
        now()
    );

insert into public.collections (
    id, owner_id, name, visibility, bundle_id, bundle_position, created_at, deleted_at
)
values
    (
        '62000000-0000-0000-0000-0000000000a1',
        '60000000-0000-0000-0000-0000000000a1',
        'Public collection',
        'public',
        '61000000-0000-0000-0000-0000000000a1',
        1,
        '2026-12-27T10:00:00Z',
        null
    ),
    (
        '62000000-0000-0000-0000-0000000000a2',
        '60000000-0000-0000-0000-0000000000a1',
        'Private collection in public bundle',
        'private',
        '61000000-0000-0000-0000-0000000000a1',
        2,
        '2026-12-27T10:00:00Z',
        null
    ),
    (
        '62000000-0000-0000-0000-0000000000a3',
        '60000000-0000-0000-0000-0000000000a1',
        'Private standalone collection',
        'private',
        null,
        null,
        '2026-12-27T10:00:00Z',
        null
    ),
    (
        '62000000-0000-0000-0000-0000000000a4',
        '60000000-0000-0000-0000-0000000000a1',
        'Deleted public collection',
        'public',
        null,
        null,
        '2026-12-27T10:00:00Z',
        now()
    );

insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values, created_at
)
values
    (
        '63000000-0000-0000-0000-0000000000a1',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a1',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T10:00:00Z'
    ),
    (
        '63000000-0000-0000-0000-0000000000a2',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a2',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T10:00:00Z'
    ),
    (
        '63000000-0000-0000-0000-0000000000a4',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a4',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T10:00:00Z'
    );

insert into public.entries (id, owner_id, collection_id, created_at)
values
    (
        '64000000-0000-0000-0000-0000000000a1',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a1',
        '2026-12-27T10:00:00Z'
    ),
    (
        '64000000-0000-0000-0000-0000000000a2',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a2',
        '2026-12-27T10:00:00Z'
    ),
    (
        '64000000-0000-0000-0000-0000000000a4',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a4',
        '2026-12-27T10:00:00Z'
    );

insert into public.entry_values (
    id, owner_id, collection_id, entry_id, column_id, value
)
values
    (
        '65000000-0000-0000-0000-0000000000a1',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a1',
        '64000000-0000-0000-0000-0000000000a1',
        '63000000-0000-0000-0000-0000000000a1',
        '"A record"'::jsonb
    ),
    (
        '65000000-0000-0000-0000-0000000000a2',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a2',
        '64000000-0000-0000-0000-0000000000a2',
        '63000000-0000-0000-0000-0000000000a2',
        '"Hidden private"'::jsonb
    ),
    (
        '65000000-0000-0000-0000-0000000000a4',
        '60000000-0000-0000-0000-0000000000a1',
        '62000000-0000-0000-0000-0000000000a4',
        '64000000-0000-0000-0000-0000000000a4',
        '63000000-0000-0000-0000-0000000000a4',
        '"Hidden deleted"'::jsonb
    );

-- ------------------------------------------------------------------ reader access
set local role authenticated;
select set_config('request.jwt.claim.sub', '60000000-0000-0000-0000-0000000000c3', true);

select is(
    (select count(*)::integer from public.bundles
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    1,
    'a signed-in reader sees only live public bundles'
);
select is(
    (select count(*)::integer from public.collections
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    1,
    'a signed-in reader sees only live public collections'
);
select is(
    (select count(*)::integer from public.columns
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    1,
    'a signed-in reader sees only columns of live public collections'
);
select is(
    (select count(*)::integer from public.entries
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    1,
    'a signed-in reader sees only entries of live public collections'
);
select is(
    (select count(*)::integer from public.entry_values
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    1,
    'a signed-in reader sees only values of live public collections'
);
select is(
    (select count(*)::integer from public.profiles
     where id in (
         '60000000-0000-0000-0000-0000000000a1',
         '60000000-0000-0000-0000-0000000000b2',
         '60000000-0000-0000-0000-0000000000c3'
     )),
    3,
    'a signed-in reader can select profiles'
);
select is(
    (select value #>> '{}' from public.entry_values
     where id = '65000000-0000-0000-0000-0000000000a1'),
    'A record',
    'a signed-in reader reads a public collection cell value'
);
select is(
    (select count(*)::integer from public.columns
     where collection_id = '62000000-0000-0000-0000-0000000000a2'),
    0,
    'a private collection inside a public bundle exposes no columns'
);
select is(
    (select count(*)::integer from public.entries
     where collection_id = '62000000-0000-0000-0000-0000000000a2'),
    0,
    'a private collection inside a public bundle exposes no entries'
);
select is(
    (select count(*)::integer from public.entry_values
     where collection_id = '62000000-0000-0000-0000-0000000000a2'),
    0,
    'a private collection inside a public bundle exposes no cell values'
);
select is(
    (select count(*)::integer from public.bundles
     where id = '61000000-0000-0000-0000-0000000000a1'),
    1,
    'a signed-in reader reads a public bundle by id'
);
select is(
    (select name from public.bundles
     where id = '61000000-0000-0000-0000-0000000000a1'),
    'Public bundle',
    'a signed-in reader reads the public bundle fields'
);
select is(
    (select count(*)::integer from public.bundles
     where id = '61000000-0000-0000-0000-0000000000a2'),
    0,
    'a signed-in reader cannot read a private bundle'
);
select is(
    (select count(*)::integer from public.bundles
     where id = '61000000-0000-0000-0000-0000000000a3'),
    0,
    'a signed-in reader cannot read a deleted public bundle'
);
select is(
    (select count(*)::integer from public.collections
     where bundle_id = '61000000-0000-0000-0000-0000000000a1'),
    1,
    'a public bundle lists only its live public member collections'
);
select is(
    (select id::text from public.collections
     where bundle_id = '61000000-0000-0000-0000-0000000000a1'),
    '62000000-0000-0000-0000-0000000000a1',
    'the public bundle member is the public collection'
);
select is(
    (select count(*)::integer from public.collections
     where id = '62000000-0000-0000-0000-0000000000a2'),
    0,
    'a private collection inside a public bundle is not selectable by id'
);
select is(
    (select count(*)::integer from public.collections
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    1,
    'owner-scoped collection filtering returns only the live public collection'
);
select is(
    (select id::text from public.collections
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    '62000000-0000-0000-0000-0000000000a1',
    'the owner public collection filter names the public collection'
);
select is(
    (select count(*)::integer from public.bundles
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    1,
    'owner-scoped bundle filtering returns only the live public bundle'
);
select is(
    (select display_name from public.profiles
     where id = '60000000-0000-0000-0000-0000000000a1'),
    'Ada',
    'a signed-in reader reads a profile by id'
);
select is(
    (select count(*)::integer from public.profiles
     where id = '60000000-0000-0000-0000-00000000ffff'),
    0,
    'a nonexistent profile id returns no row'
);

-- ------------------------------------------------------------------ owner access
select set_config('request.jwt.claim.sub', '60000000-0000-0000-0000-0000000000a1', true);

select is(
    (select count(*)::integer from public.collections
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    4,
    'the owner still reads their own private and tombstoned collections'
);
select is(
    (select count(*)::integer from public.columns
     where owner_id = '60000000-0000-0000-0000-0000000000a1'),
    3,
    'the owner still reads columns of their own private and tombstoned collections'
);

-- ------------------------------------------------------------------ non-owner writes
select set_config('request.jwt.claim.sub', '60000000-0000-0000-0000-0000000000c3', true);

select throws_ok(
    $$ insert into public.bundles (id, owner_id, name, visibility, created_at)
       values ('61000000-0000-0000-0000-00000000dead',
               '60000000-0000-0000-0000-0000000000c3', 'Direct', 'private', now()) $$,
    '42501',
    null,
    'a non-owner cannot insert bundles'
);
select throws_ok(
    $$ update public.bundles set name = 'Changed' $$,
    '42501',
    null,
    'a non-owner cannot update bundles'
);
select throws_ok(
    $$ delete from public.bundles $$,
    '42501',
    null,
    'a non-owner cannot delete bundles'
);
select throws_ok(
    $$ insert into public.collections (id, owner_id, name, visibility, created_at)
       values ('62000000-0000-0000-0000-00000000dead',
               '60000000-0000-0000-0000-0000000000c3', 'Direct', 'private', now()) $$,
    '42501',
    null,
    'a non-owner cannot insert collections'
);
select throws_ok(
    $$ update public.collections set name = 'Changed' $$,
    '42501',
    null,
    'a non-owner cannot update collections'
);
select throws_ok(
    $$ delete from public.collections $$,
    '42501',
    null,
    'a non-owner cannot delete collections'
);
select throws_ok(
    $$ insert into public.columns (
           id, owner_id, collection_id, label, data_type, position, created_at
       )
       values ('63000000-0000-0000-0000-00000000dead',
               '60000000-0000-0000-0000-0000000000c3',
               '62000000-0000-0000-0000-0000000000a1', 'Direct', 'text', 2, now()) $$,
    '42501',
    null,
    'a non-owner cannot insert columns'
);
select throws_ok(
    $$ update public.columns set label = 'Changed' $$,
    '42501',
    null,
    'a non-owner cannot update columns'
);
select throws_ok(
    $$ delete from public.columns $$,
    '42501',
    null,
    'a non-owner cannot delete columns'
);
select throws_ok(
    $$ insert into public.entries (id, owner_id, collection_id, created_at)
       values ('64000000-0000-0000-0000-00000000dead',
               '60000000-0000-0000-0000-0000000000c3',
               '62000000-0000-0000-0000-0000000000a1', now()) $$,
    '42501',
    null,
    'a non-owner cannot insert entries'
);
select throws_ok(
    $$ update public.entries set deleted_at = now() $$,
    '42501',
    null,
    'a non-owner cannot update entries'
);
select throws_ok(
    $$ delete from public.entries $$,
    '42501',
    null,
    'a non-owner cannot delete entries'
);
select throws_ok(
    $$ insert into public.entry_values (
           id, owner_id, collection_id, entry_id, column_id, value
       )
       values ('65000000-0000-0000-0000-00000000dead',
               '60000000-0000-0000-0000-0000000000c3',
               '62000000-0000-0000-0000-0000000000a1',
               '64000000-0000-0000-0000-0000000000a1',
               '63000000-0000-0000-0000-0000000000a1', '"Direct"'::jsonb) $$,
    '42501',
    null,
    'a non-owner cannot insert entry values'
);
select throws_ok(
    $$ update public.entry_values set value = '"Changed"'::jsonb $$,
    '42501',
    null,
    'a non-owner cannot update entry values'
);
select throws_ok(
    $$ delete from public.entry_values $$,
    '42501',
    null,
    'a non-owner cannot delete entry values'
);

-- ------------------------------------------------------------------ anonymous access
reset role;
set local role anon;

select throws_ok(
    $$ select * from public.bundles $$,
    '42501',
    null,
    'the anonymous role cannot select bundles'
);
select throws_ok(
    $$ select * from public.collections $$,
    '42501',
    null,
    'the anonymous role cannot select collections'
);
select throws_ok(
    $$ select * from public.columns $$,
    '42501',
    null,
    'the anonymous role cannot select columns'
);
select throws_ok(
    $$ select * from public.entries $$,
    '42501',
    null,
    'the anonymous role cannot select entries'
);
select throws_ok(
    $$ select * from public.entry_values $$,
    '42501',
    null,
    'the anonymous role cannot select entry values'
);
select throws_ok(
    $$ select * from public.profiles $$,
    '42501',
    null,
    'the anonymous role cannot select profiles'
);
select is(
    (select count(*)::integer from public.app_limits),
    4,
    'the anonymous role can still select app_limits'
);

reset role;

select * from finish();
rollback;
