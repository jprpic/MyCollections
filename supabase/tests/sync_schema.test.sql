begin;

select plan(40);

insert into auth.users (id, email, raw_user_meta_data)
values
    ('20000000-0000-0000-0000-0000000000a1', 'schema-owner-a@example.test', '{}'),
    ('20000000-0000-0000-0000-0000000000b2', 'schema-owner-b@example.test', '{}');

insert into public.bundles (id, owner_id, name, visibility, created_at)
values
    (
        '21000000-0000-0000-0000-0000000000a1',
        '20000000-0000-0000-0000-0000000000a1',
        'Owner A bundle',
        'private',
        now()
    ),
    (
        '21000000-0000-0000-0000-0000000000b2',
        '20000000-0000-0000-0000-0000000000b2',
        'Owner B bundle',
        'private',
        now()
    );

insert into public.collections (
    id, owner_id, name, visibility, bundle_id, bundle_position, created_at
)
values
    (
        '22000000-0000-0000-0000-0000000000a1',
        '20000000-0000-0000-0000-0000000000a1',
        'Owner A collection',
        'private',
        '21000000-0000-0000-0000-0000000000a1',
        1,
        now()
    ),
    (
        '22000000-0000-0000-0000-0000000000b2',
        '20000000-0000-0000-0000-0000000000b2',
        'Owner B collection',
        'private',
        '21000000-0000-0000-0000-0000000000b2',
        1,
        now()
    );

insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values, created_at
)
values
    (
        '23000000-0000-0000-0000-0000000000a1',
        '20000000-0000-0000-0000-0000000000a1',
        '22000000-0000-0000-0000-0000000000a1',
        'Name',
        'text',
        1,
        null,
        now()
    ),
    (
        '23000000-0000-0000-0000-0000000000b2',
        '20000000-0000-0000-0000-0000000000b2',
        '22000000-0000-0000-0000-0000000000b2',
        'Name',
        'text',
        1,
        null,
        now()
    );

insert into public.entries (id, owner_id, collection_id, created_at)
values
    (
        '24000000-0000-0000-0000-0000000000a1',
        '20000000-0000-0000-0000-0000000000a1',
        '22000000-0000-0000-0000-0000000000a1',
        now()
    ),
    (
        '24000000-0000-0000-0000-0000000000b2',
        '20000000-0000-0000-0000-0000000000b2',
        '22000000-0000-0000-0000-0000000000b2',
        now()
    );

insert into public.entry_values (
    id, owner_id, collection_id, entry_id, column_id, value
)
values
    (
        '25000000-0000-0000-0000-0000000000a1',
        '20000000-0000-0000-0000-0000000000a1',
        '22000000-0000-0000-0000-0000000000a1',
        '24000000-0000-0000-0000-0000000000a1',
        '23000000-0000-0000-0000-0000000000a1',
        '"A record"'
    ),
    (
        '25000000-0000-0000-0000-0000000000b2',
        '20000000-0000-0000-0000-0000000000b2',
        '22000000-0000-0000-0000-0000000000b2',
        '24000000-0000-0000-0000-0000000000b2',
        '23000000-0000-0000-0000-0000000000b2',
        '"B record"'
    );

insert into public.sync_streams (owner_id, entity_type)
values
    ('20000000-0000-0000-0000-0000000000a1', 'bundle')
on conflict (owner_id, entity_type) do nothing;

select has_table('public', 'bundles', 'bundles table exists');
select has_table('public', 'collections', 'collections table exists');
select has_table('public', 'columns', 'columns table exists');
select has_table('public', 'entries', 'entries table exists');
select has_table('public', 'entry_values', 'entry_values table exists');
select has_table('public', 'sync_streams', 'sync_streams table exists');
select has_table('public', 'sync_create_operations', 'sync_create_operations table exists');

select has_column('public', 'profiles', 'server_revision', 'profiles has server_revision');
select has_column('public', 'profiles', 'deleted_at', 'profiles has deleted_at');
select has_column('public', 'bundles', 'owner_id', 'bundles has owner_id');
select has_column('public', 'collections', 'bundle_id', 'collections has bundle_id');
select has_column('public', 'columns', 'enum_values', 'columns has enum_values');
select has_column('public', 'entries', 'collection_id', 'entries has collection_id');
select has_column('public', 'entry_values', 'value', 'entry_values has value');
select has_column('public', 'entry_values', 'created_at', 'entry_values has created_at');
select has_column('public', 'sync_create_operations', 'payload_hash',
    'sync_create_operations has payload_hash');
select has_column('public', 'sync_streams', 'minimum_valid_revision',
    'sync_streams has minimum_valid_revision');

select ok(
    (
        select count(*) = 5
        from pg_indexes
        where schemaname = 'public'
          and indexname in (
              'bundles_owner_revision_idx',
              'collections_owner_revision_idx',
              'columns_owner_revision_idx',
              'entries_owner_revision_idx',
              'entry_values_owner_revision_idx'
          )
    ),
    'every hierarchy entity table has an owner/revision index'
);

select ok(
    (
        select bool_and(class.relrowsecurity)
        from pg_class as class
        join pg_namespace as namespace on namespace.oid = class.relnamespace
        where namespace.nspname = 'public'
          and class.relname in (
              'bundles',
              'collections',
              'columns',
              'entries',
              'entry_values',
              'sync_streams',
              'sync_create_operations'
          )
    ),
    'row level security is enabled on every sync table'
);

select throws_ok(
    $$ insert into public.bundles (id, owner_id, name, visibility, created_at)
       values ('21000000-0000-0000-0000-0000000000c1',
               '20000000-0000-0000-0000-0000000000a1', '   ', 'private', now()) $$,
    '23514',
    null,
    'a blank bundle name is rejected by a check constraint'
);

select throws_ok(
    $$ insert into public.collections (
           id, owner_id, name, visibility, bundle_position, created_at
       )
       values ('22000000-0000-0000-0000-0000000000c1',
               '20000000-0000-0000-0000-0000000000a1', 'X', 'private', 2, now()) $$,
    '23514',
    null,
    'a bundle position without a bundle is rejected by a check constraint'
);

select throws_ok(
    $$ insert into public.columns (
           id, owner_id, collection_id, label, data_type, position, enum_values,
           created_at
       )
       values ('23000000-0000-0000-0000-0000000000c1',
               '20000000-0000-0000-0000-0000000000a1',
               '22000000-0000-0000-0000-0000000000a1', 'Type', 'widget', 1, null, now()) $$,
    '23514',
    null,
    'an unknown column data type is rejected by a check constraint'
);

select throws_ok(
    $$ insert into public.columns (
           id, owner_id, collection_id, label, data_type, position, enum_values,
           created_at
       )
       values ('23000000-0000-0000-0000-0000000000c2',
               '20000000-0000-0000-0000-0000000000a1',
               '22000000-0000-0000-0000-0000000000a1', 'Type', 'enum', 1, null, now()) $$,
    '23514',
    null,
    'an enum column without enum values is rejected by a check constraint'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '20000000-0000-0000-0000-0000000000a1',
                  true);

select is(
    (select count(*)::integer from public.bundles
     where owner_id = '20000000-0000-0000-0000-0000000000a1'),
    1,
    'an owner selects only their own bundles'
);
select is(
    (select count(*)::integer from public.collections
     where owner_id = '20000000-0000-0000-0000-0000000000a1'),
    1,
    'an owner selects only their own collections'
);
select is(
    (select count(*)::integer from public.columns
     where owner_id = '20000000-0000-0000-0000-0000000000a1'),
    1,
    'an owner selects only their own columns'
);
select is(
    (select count(*)::integer from public.entries
     where owner_id = '20000000-0000-0000-0000-0000000000a1'),
    1,
    'an owner selects only their own entries'
);
select is(
    (select count(*)::integer from public.entry_values
     where owner_id = '20000000-0000-0000-0000-0000000000a1'),
    1,
    'an owner selects only their own entry values'
);

select throws_ok(
    $$ insert into public.bundles (id, owner_id, name, visibility, created_at)
       values ('21000000-0000-0000-0000-00000000dead',
               '20000000-0000-0000-0000-0000000000a1',
               'Direct', 'private', now()) $$,
    '42501',
    null,
    'authenticated direct bundle insert is denied'
);

select throws_ok(
    $$ update public.bundles set name = 'Changed' $$,
    '42501',
    null,
    'authenticated direct bundle update is denied'
);

select throws_ok(
    $$ delete from public.bundles $$,
    '42501',
    null,
    'authenticated direct bundle delete is denied'
);

select throws_ok(
    $$ insert into public.collections (id, owner_id, name, visibility, created_at)
       values ('22000000-0000-0000-0000-00000000dead',
               '20000000-0000-0000-0000-0000000000a1',
               'Direct', 'private', now()) $$,
    '42501',
    null,
    'authenticated direct collection insert is denied'
);

select throws_ok(
    $$ select * from public.sync_streams $$,
    '42501',
    null,
    'sync_streams is inaccessible to authenticated clients'
);

select throws_ok(
    $$ select * from public.sync_create_operations $$,
    '42501',
    null,
    'sync_create_operations is inaccessible to authenticated clients'
);

select is(
    (select count(*)::integer
     from public.profiles
     where id in (
         '20000000-0000-0000-0000-0000000000a1',
         '20000000-0000-0000-0000-0000000000b2'
     )),
    2,
    'authenticated users can still select profiles'
);

update public.profiles
set display_name = 'Owner A renamed'
where id = '20000000-0000-0000-0000-0000000000a1';

select is(
    (select display_name
     from public.profiles
     where id = '20000000-0000-0000-0000-0000000000a1'),
    'Owner A renamed',
    'an owner can still update their own profile'
);

reset role;
set local role anon;

select throws_ok(
    $$ select * from public.bundles $$,
    '42501',
    null,
    'anonymous role cannot select bundles'
);

select throws_ok(
    $$ select * from public.entry_values $$,
    '42501',
    null,
    'anonymous role cannot select entry values'
);

select throws_ok(
    $$ select * from public.profiles $$,
    '42501',
    null,
    'anonymous role cannot select profiles'
);

select throws_ok(
    $$ select public.sync_create_entity(
           '20000000-0000-0000-0000-0000000000a1',
           'bundle',
           '21000000-0000-0000-0000-00000000beef',
           '26000000-0000-0000-0000-00000000beef',
           '{"name":"X","visibility":"private","createdAt":"2026-12-27T10:00:00.000Z"}'::jsonb
       ) $$,
    '42501',
    null,
    'anonymous role cannot execute sync_create_entity'
);

reset role;

select * from finish();
rollback;
