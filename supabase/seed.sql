create extension if not exists pgcrypto;

insert into auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at,
    confirmation_token,
    email_change,
    email_change_token_new,
    recovery_token
)
values
    (
        '00000000-0000-0000-0000-000000000000',
        '50000000-0000-0000-0000-000000000001',
        'authenticated',
        'authenticated',
        'collector@mycollections.test',
        crypt('LocalCollector123!', gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}',
        '{}',
        now(),
        now(),
        '',
        '',
        '',
        ''
    ),
    (
        '00000000-0000-0000-0000-000000000000',
        '50000000-0000-0000-0000-000000000002',
        'authenticated',
        'authenticated',
        'reader@mycollections.test',
        crypt('LocalReader123!', gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}',
        '{}',
        now(),
        now(),
        '',
        '',
        '',
        ''
    )
on conflict (id) do update
set
    email = excluded.email,
    encrypted_password = excluded.encrypted_password,
    email_confirmed_at = excluded.email_confirmed_at,
    raw_app_meta_data = excluded.raw_app_meta_data,
    raw_user_meta_data = excluded.raw_user_meta_data,
    updated_at = excluded.updated_at;

insert into auth.identities (
    id,
    user_id,
    identity_data,
    provider,
    provider_id,
    last_sign_in_at,
    created_at,
    updated_at
)
values
    (
        '50000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000001',
        jsonb_build_object(
            'sub', '50000000-0000-0000-0000-000000000001',
            'email', 'collector@mycollections.test',
            'email_verified', true,
            'phone_verified', false
        ),
        'email',
        '50000000-0000-0000-0000-000000000001',
        now(),
        now(),
        now()
    ),
    (
        '50000000-0000-0000-0000-000000000002',
        '50000000-0000-0000-0000-000000000002',
        jsonb_build_object(
            'sub', '50000000-0000-0000-0000-000000000002',
            'email', 'reader@mycollections.test',
            'email_verified', true,
            'phone_verified', false
        ),
        'email',
        '50000000-0000-0000-0000-000000000002',
        now(),
        now(),
        now()
    )
on conflict (provider_id, provider) do update
set
    identity_data = excluded.identity_data,
    last_sign_in_at = excluded.last_sign_in_at,
    updated_at = excluded.updated_at;

-- Fixture data owned by the collector account. The reader has no seeded data.
-- Timestamps are fixed UTC values so home and entry order stay deterministic.
-- Server revisions are sequential and distinct within each owner+stream; the
-- sync_streams upsert at the end derives every high-water mark from them.
-- Removed fixtures use deleted_at = now() so tombstones are fresh at reset.

insert into public.bundles (
    id, owner_id, name, description, visibility, created_at, deleted_at,
    server_revision
)
values
    (
        'a0000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000001',
        'Local Showcase',
        'A public showcase with one shared and one private list.',
        'public',
        '2026-12-27T12:05:00Z',
        null,
        1
    ),
    (
        'a0000000-0000-0000-0000-000000000002',
        '50000000-0000-0000-0000-000000000001',
        'Private Shelf',
        'Private lists kept off the public shelf.',
        'private',
        '2026-12-27T12:03:00Z',
        null,
        2
    ),
    (
        'a0000000-0000-0000-0000-000000000003',
        '50000000-0000-0000-0000-000000000001',
        'Removed Bundle',
        null,
        'public',
        '2026-12-27T12:02:00Z',
        now(),
        3
    )
on conflict (id) do update
set
    owner_id = excluded.owner_id,
    name = excluded.name,
    description = excluded.description,
    visibility = excluded.visibility,
    created_at = excluded.created_at,
    deleted_at = excluded.deleted_at,
    server_revision = excluded.server_revision;

insert into public.collections (
    id, owner_id, name, description, visibility, bundle_id, bundle_position,
    created_at, deleted_at, server_revision
)
values
    (
        'b0000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000001',
        'Shared Vinyls',
        'Records from the shelf, graded by condition.',
        'public',
        null,
        null,
        '2026-12-27T12:04:00Z',
        null,
        1
    ),
    (
        'b0000000-0000-0000-0000-000000000002',
        '50000000-0000-0000-0000-000000000001',
        'Shared Wishlist',
        'Records worth tracking down.',
        'public',
        'a0000000-0000-0000-0000-000000000001',
        1,
        '2026-12-27T12:01:00Z',
        null,
        2
    ),
    (
        'b0000000-0000-0000-0000-000000000003',
        '50000000-0000-0000-0000-000000000001',
        'Secret Wishlist',
        'Private wants.',
        'private',
        'a0000000-0000-0000-0000-000000000001',
        2,
        '2026-12-27T12:00:30Z',
        null,
        3
    ),
    (
        'b0000000-0000-0000-0000-000000000004',
        '50000000-0000-0000-0000-000000000001',
        'Private Notes',
        'Just for me.',
        'private',
        'a0000000-0000-0000-0000-000000000002',
        1,
        '2026-12-27T12:00:00Z',
        null,
        4
    ),
    (
        'b0000000-0000-0000-0000-000000000005',
        '50000000-0000-0000-0000-000000000001',
        'Removed Public List',
        null,
        'public',
        null,
        null,
        '2026-12-27T11:59:00Z',
        now(),
        5
    )
on conflict (id) do update
set
    owner_id = excluded.owner_id,
    name = excluded.name,
    description = excluded.description,
    visibility = excluded.visibility,
    bundle_id = excluded.bundle_id,
    bundle_position = excluded.bundle_position,
    created_at = excluded.created_at,
    deleted_at = excluded.deleted_at,
    server_revision = excluded.server_revision;

insert into public.columns (
    id, owner_id, collection_id, label, data_type, position, enum_values,
    created_at, deleted_at, server_revision
)
values
    (
        'c0000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T12:00:00Z',
        null,
        1
    ),
    (
        'c0000000-0000-0000-0000-000000000002',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'Artist',
        'text',
        2,
        null,
        '2026-12-27T12:00:00Z',
        null,
        2
    ),
    (
        'c0000000-0000-0000-0000-000000000003',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'Condition',
        'enum',
        3,
        '[{"id":"m","label":"M"},{"id":"nm","label":"NM"},{"id":"vgp","label":"VG+"},{"id":"vg","label":"VG"},{"id":"gp","label":"G+"},{"id":"g","label":"G"},{"id":"f","label":"F"},{"id":"p","label":"P"}]'::jsonb,
        '2026-12-27T12:00:00Z',
        null,
        3
    ),
    (
        'c0000000-0000-0000-0000-000000000004',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'Year',
        'number',
        4,
        null,
        '2026-12-27T12:00:00Z',
        null,
        4
    ),
    (
        'c0000000-0000-0000-0000-000000000005',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'Notes',
        'text',
        5,
        null,
        '2026-12-27T12:00:00Z',
        null,
        5
    ),
    (
        'c0000000-0000-0000-0000-000000000006',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T12:00:00Z',
        null,
        6
    ),
    (
        'c0000000-0000-0000-0000-000000000007',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002',
        'Priority',
        'enum',
        2,
        '[{"id":"high","label":"High"},{"id":"medium","label":"Medium"},{"id":"low","label":"Low"}]'::jsonb,
        '2026-12-27T12:00:00Z',
        null,
        7
    ),
    (
        'c0000000-0000-0000-0000-000000000008',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000003',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T12:00:00Z',
        null,
        8
    ),
    (
        'c0000000-0000-0000-0000-000000000009',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000004',
        'Name',
        'text',
        1,
        null,
        '2026-12-27T12:00:00Z',
        null,
        9
    )
on conflict (id) do update
set
    owner_id = excluded.owner_id,
    collection_id = excluded.collection_id,
    label = excluded.label,
    data_type = excluded.data_type,
    position = excluded.position,
    enum_values = excluded.enum_values,
    created_at = excluded.created_at,
    deleted_at = excluded.deleted_at,
    server_revision = excluded.server_revision;

insert into public.entries (
    id, owner_id, collection_id, created_at, deleted_at, server_revision
)
values
    (
        'd0000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        '2026-12-27T12:10:00Z',
        null,
        1
    ),
    (
        'd0000000-0000-0000-0000-000000000002',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        '2026-12-27T12:10:01Z',
        null,
        2
    ),
    (
        'd0000000-0000-0000-0000-000000000003',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        '2026-12-27T12:10:02Z',
        null,
        3
    ),
    (
        'd0000000-0000-0000-0000-000000000004',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002',
        '2026-12-27T12:11:00Z',
        null,
        4
    ),
    (
        'd0000000-0000-0000-0000-000000000005',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002',
        '2026-12-27T12:11:01Z',
        null,
        5
    ),
    (
        'd0000000-0000-0000-0000-000000000006',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000003',
        '2026-12-27T12:12:00Z',
        null,
        6
    ),
    (
        'd0000000-0000-0000-0000-000000000007',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000004',
        '2026-12-27T12:13:00Z',
        null,
        7
    )
on conflict (id) do update
set
    owner_id = excluded.owner_id,
    collection_id = excluded.collection_id,
    created_at = excluded.created_at,
    deleted_at = excluded.deleted_at,
    server_revision = excluded.server_revision;

-- Cell ids are the client's deterministic UUIDv5 of (entryId, columnId):
-- namespace 6ba7b810-9dad-11d1-80b4-00c04fd430c8, name "<entryId>:<columnId>".
insert into public.entry_values (
    id, owner_id, collection_id, entry_id, column_id, value, created_at,
    deleted_at, server_revision
)
values
    (
        'f67e8165-32b6-5e20-b259-7cc5d399882c',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000001',
        'c0000000-0000-0000-0000-000000000001',
        '"Kind of Blue"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        1
    ),
    (
        'dbe4e492-7620-5459-be71-92ee27d2369a',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000001',
        'c0000000-0000-0000-0000-000000000002',
        '"Miles Davis"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        2
    ),
    (
        'f85cfb30-25cb-5577-b65d-ba62cfdb3198',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000001',
        'c0000000-0000-0000-0000-000000000003',
        '"vgp"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        3
    ),
    (
        '1121b967-0992-52f9-830e-f4aff8ae87a9',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000001',
        'c0000000-0000-0000-0000-000000000004',
        '1959'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        4
    ),
    (
        'b8a10e7a-9027-5aaf-be71-9e90856e1c6f',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000001',
        'c0000000-0000-0000-0000-000000000005',
        '"Classic pressing"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        5
    ),
    (
        '7c003d87-d96b-5f53-8fd5-4b97cdbb17a7',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000002',
        'c0000000-0000-0000-0000-000000000001',
        '"Abbey Road"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        6
    ),
    (
        'e5a1f013-fd22-574c-ba70-0d6160ad667b',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000002',
        'c0000000-0000-0000-0000-000000000002',
        '"The Beatles"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        7
    ),
    (
        'f0714e23-5855-537d-a073-f60287049a2a',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000002',
        'c0000000-0000-0000-0000-000000000003',
        '"m"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        8
    ),
    (
        '02da0b07-68cc-5f24-a562-bebc2d73b2db',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000002',
        'c0000000-0000-0000-0000-000000000004',
        '1969'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        9
    ),
    (
        '090a8beb-7ba5-53ac-9a63-a6a1f00481ff',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000002',
        'c0000000-0000-0000-0000-000000000005',
        '"Original pressing"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        10
    ),
    (
        '9088ad5c-bef8-5ad2-9088-90f0c535537a',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000003',
        'c0000000-0000-0000-0000-000000000001',
        '"Discovery"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        11
    ),
    (
        '2cf7efb1-b37f-55a8-b83c-63135883f567',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000003',
        'c0000000-0000-0000-0000-000000000002',
        '"Daft Punk"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        12
    ),
    (
        'e5336642-4a46-5c03-bd2a-ad363bb1dc6e',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000003',
        'c0000000-0000-0000-0000-000000000003',
        '"vg"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        13
    ),
    (
        '052e906f-687b-5776-a530-346c49f787f4',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001',
        'd0000000-0000-0000-0000-000000000003',
        'c0000000-0000-0000-0000-000000000004',
        '2001'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        14
    ),
    (
        '2a63b98a-464a-53b7-8c21-82516d7a8e7a',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002',
        'd0000000-0000-0000-0000-000000000004',
        'c0000000-0000-0000-0000-000000000006',
        '"Wish You Were Here"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        15
    ),
    (
        '08ac8863-62c3-5eaa-8dd2-21d03b7301b9',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002',
        'd0000000-0000-0000-0000-000000000004',
        'c0000000-0000-0000-0000-000000000007',
        '"high"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        16
    ),
    (
        'e8f066ac-5e13-50e1-bead-c827c7a864a4',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002',
        'd0000000-0000-0000-0000-000000000005',
        'c0000000-0000-0000-0000-000000000006',
        '"Blue Train"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        17
    ),
    (
        'd7638463-ceae-51f3-8862-e1bd0006d8d9',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002',
        'd0000000-0000-0000-0000-000000000005',
        'c0000000-0000-0000-0000-000000000007',
        '"medium"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        18
    ),
    (
        '2cc16615-f7f0-5909-b69c-b45c99969d24',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000003',
        'd0000000-0000-0000-0000-000000000006',
        'c0000000-0000-0000-0000-000000000008',
        '"Hidden Grail"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        19
    ),
    (
        '25912257-2b57-5203-a5ff-49615f6c104b',
        '50000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000004',
        'd0000000-0000-0000-0000-000000000007',
        'c0000000-0000-0000-0000-000000000009',
        '"Do not share"'::jsonb,
        '2026-12-27T12:15:00Z',
        null,
        20
    )
on conflict (id) do update
set
    owner_id = excluded.owner_id,
    collection_id = excluded.collection_id,
    entry_id = excluded.entry_id,
    column_id = excluded.column_id,
    value = excluded.value,
    created_at = excluded.created_at,
    deleted_at = excluded.deleted_at,
    server_revision = excluded.server_revision;

-- Seeded profiles come from the auth trigger; keep the generated display names
-- on first insert and set the profile stream revision for both accounts.
insert into public.profiles (id, display_name, server_revision)
values
    (
        '50000000-0000-0000-0000-000000000001',
        'Collector 00000001',
        1
    ),
    (
        '50000000-0000-0000-0000-000000000002',
        'Collector 00000002',
        1
    )
on conflict (id) do update
set server_revision = excluded.server_revision;

-- Derive every seeded stream's high-water revision from the rows above.
-- minimum_valid_revision stays 0 so a delta pull from cursor 0 is valid.
with seeded_users (owner_id) as (
    values
        ('50000000-0000-0000-0000-000000000001'::uuid),
        ('50000000-0000-0000-0000-000000000002'::uuid)
),
entity_types (entity_type) as (
    values
        ('bundle'),
        ('collection'),
        ('column'),
        ('entry'),
        ('entry_value'),
        ('profile')
),
actual_revisions as (
    select owner_id, 'bundle'::text as entity_type, max(server_revision) as max_revision
    from public.bundles
    where owner_id in (select owner_id from seeded_users)
    group by owner_id
    union all
    select owner_id, 'collection', max(server_revision)
    from public.collections
    where owner_id in (select owner_id from seeded_users)
    group by owner_id
    union all
    select owner_id, 'column', max(server_revision)
    from public.columns
    where owner_id in (select owner_id from seeded_users)
    group by owner_id
    union all
    select owner_id, 'entry', max(server_revision)
    from public.entries
    where owner_id in (select owner_id from seeded_users)
    group by owner_id
    union all
    select owner_id, 'entry_value', max(server_revision)
    from public.entry_values
    where owner_id in (select owner_id from seeded_users)
    group by owner_id
    union all
    select id, 'profile', max(server_revision)
    from public.profiles
    where id in (select owner_id from seeded_users)
    group by id
)
insert into public.sync_streams (
    owner_id, entity_type, high_water_revision, minimum_valid_revision
)
select
    seeded_users.owner_id,
    entity_types.entity_type,
    coalesce(actual_revisions.max_revision, 0),
    0
from seeded_users
cross join entity_types
left join actual_revisions
    on actual_revisions.owner_id = seeded_users.owner_id
   and actual_revisions.entity_type = entity_types.entity_type
on conflict (owner_id, entity_type) do update
set
    high_water_revision = excluded.high_water_revision,
    minimum_valid_revision = excluded.minimum_valid_revision;
