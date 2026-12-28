alter table public.profiles
    add column server_revision bigint not null default 0
        check (server_revision >= 0),
    add column deleted_at timestamptz;

create table public.bundles (
    id uuid primary key,
    owner_id uuid not null references auth.users(id) on delete cascade,
    name text not null check (btrim(name) <> ''),
    description text,
    visibility text not null check (visibility in ('private', 'public')),
    created_at timestamptz not null,
    deleted_at timestamptz,
    server_revision bigint not null default 0 check (server_revision >= 0)
);

create table public.collections (
    id uuid primary key,
    owner_id uuid not null references auth.users(id) on delete cascade,
    name text not null check (btrim(name) <> ''),
    description text,
    visibility text not null check (visibility in ('private', 'public')),
    bundle_id uuid references public.bundles(id) on delete set null,
    bundle_position integer check (bundle_position is null or bundle_position >= 1),
    created_at timestamptz not null,
    deleted_at timestamptz,
    server_revision bigint not null default 0 check (server_revision >= 0),
    constraint collections_bundle_position_without_bundle
        check (bundle_id is not null or bundle_position is null)
);

create table public.columns (
    id uuid primary key,
    owner_id uuid not null references auth.users(id) on delete cascade,
    collection_id uuid not null references public.collections(id) on delete cascade,
    label text not null check (btrim(label) <> ''),
    data_type text not null
        check (data_type in ('text', 'number', 'decimal', 'enum', 'date', 'bool')),
    position integer not null check (position >= 1),
    enum_values jsonb,
    created_at timestamptz not null,
    deleted_at timestamptz,
    server_revision bigint not null default 0 check (server_revision >= 0),
    constraint columns_enum_values_shape check (
        (data_type = 'enum' and enum_values is not null and jsonb_typeof(enum_values) = 'array')
        or (data_type <> 'enum' and enum_values is null)
    )
);

create table public.entries (
    id uuid primary key,
    owner_id uuid not null references auth.users(id) on delete cascade,
    collection_id uuid not null references public.collections(id) on delete cascade,
    created_at timestamptz not null,
    deleted_at timestamptz,
    server_revision bigint not null default 0 check (server_revision >= 0)
);

create table public.entry_values (
    id uuid primary key,
    owner_id uuid not null references auth.users(id) on delete cascade,
    collection_id uuid not null references public.collections(id) on delete cascade,
    entry_id uuid not null references public.entries(id) on delete cascade,
    column_id uuid not null references public.columns(id) on delete cascade,
    value jsonb,
    created_at timestamptz not null default now(),
    deleted_at timestamptz,
    server_revision bigint not null default 0 check (server_revision >= 0)
);

create table public.sync_streams (
    owner_id uuid not null references auth.users(id) on delete cascade,
    entity_type text not null
        check (entity_type in
            ('bundle', 'collection', 'column', 'entry', 'entry_value', 'profile')),
    high_water_revision bigint not null default 0
        check (high_water_revision >= 0),
    minimum_valid_revision bigint not null default 0
        check (minimum_valid_revision >= 0),
    primary key (owner_id, entity_type)
);

create table public.sync_create_operations (
    owner_id uuid not null references auth.users(id) on delete cascade,
    entity_type text not null
        check (entity_type in
            ('bundle', 'collection', 'column', 'entry', 'entry_value', 'profile')),
    operation_id uuid not null,
    payload_hash text not null,
    entity_id uuid not null,
    created_at timestamptz not null default now(),
    primary key (owner_id, entity_type, operation_id)
);

create index bundles_owner_revision_idx
    on public.bundles (owner_id, server_revision);
create index collections_owner_revision_idx
    on public.collections (owner_id, server_revision);
create index columns_owner_revision_idx
    on public.columns (owner_id, server_revision);
create index entries_owner_revision_idx
    on public.entries (owner_id, server_revision);
create index entry_values_owner_revision_idx
    on public.entry_values (owner_id, server_revision);

alter table public.bundles enable row level security;
alter table public.collections enable row level security;
alter table public.columns enable row level security;
alter table public.entries enable row level security;
alter table public.entry_values enable row level security;
alter table public.sync_streams enable row level security;
alter table public.sync_create_operations enable row level security;

revoke all on table public.bundles from anon, authenticated;
revoke all on table public.collections from anon, authenticated;
revoke all on table public.columns from anon, authenticated;
revoke all on table public.entries from anon, authenticated;
revoke all on table public.entry_values from anon, authenticated;
revoke all on table public.sync_streams from anon, authenticated;
revoke all on table public.sync_create_operations from anon, authenticated;

grant select on table public.bundles to authenticated;
grant select on table public.collections to authenticated;
grant select on table public.columns to authenticated;
grant select on table public.entries to authenticated;
grant select on table public.entry_values to authenticated;

create policy bundles_owner_select
on public.bundles
for select
to authenticated
using (owner_id = auth.uid());

create policy collections_owner_select
on public.collections
for select
to authenticated
using (owner_id = auth.uid());

create policy columns_owner_select
on public.columns
for select
to authenticated
using (owner_id = auth.uid());

create policy entries_owner_select
on public.entries
for select
to authenticated
using (owner_id = auth.uid());

create policy entry_values_owner_select
on public.entry_values
for select
to authenticated
using (owner_id = auth.uid());
