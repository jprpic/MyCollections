create table public.app_limits (
    key text primary key,
    value integer not null check (value > 0)
);

insert into public.app_limits (key, value) values
    ('max_entries_per_collection', 10000),
    ('max_columns_per_collection', 10),
    ('max_collections_per_bundle', 10),
    ('max_bundles_per_user', 10);

alter table public.app_limits enable row level security;

revoke all on table public.app_limits from anon, authenticated;
grant select on table public.app_limits to anon, authenticated;

create policy app_limits_read
on public.app_limits
for select
to anon, authenticated
using (true);

create or replace function public.sync_require_below_limit(
    p_key text,
    p_current_count bigint
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_limit integer;
    v_message text;
begin
    select limits.value
    into v_limit
    from public.app_limits as limits
    where limits.key = p_key;

    if v_limit is null then
        raise exception 'limit not configured: %', p_key using errcode = 'P0001';
    end if;

    if p_current_count < v_limit then
        return;
    end if;

    if p_key = 'max_entries_per_collection' then
        v_message := 'collection entry limit reached: '
            || v_limit::text || ' entries per collection';
    elsif p_key = 'max_columns_per_collection' then
        v_message := 'collection column limit reached: '
            || v_limit::text || ' columns per collection';
    elsif p_key = 'max_collections_per_bundle' then
        v_message := 'bundle collection limit reached: '
            || v_limit::text || ' collections per bundle';
    elsif p_key = 'max_bundles_per_user' then
        v_message := 'bundle limit reached: '
            || v_limit::text || ' bundles per user';
    else
        raise exception 'limit not configured: %', p_key using errcode = 'P0001';
    end if;

    raise exception '%', v_message using errcode = 'P0001';
end;
$$;

revoke execute on function public.sync_require_below_limit(text, bigint)
    from public, anon, authenticated;

create or replace function public.sync_create_entity(
    p_owner_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_operation_id uuid,
    p_fields jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, extensions, pg_temp
as $$
declare
    v_payload_hash text;
    v_existing_entity_id uuid;
    v_existing_payload_hash text;
    v_existing_owner_id uuid;
    v_existing_deleted_at timestamptz;
    v_existing_found boolean;
    v_status text;
    v_revision bigint;
    v_name text;
    v_description text;
    v_visibility text;
    v_created_at timestamptz;
    v_bundle_id uuid;
    v_bundle_position integer;
    v_collection_id uuid;
    v_label text;
    v_data_type text;
    v_position integer;
    v_enum_values jsonb;
    v_entry_id uuid;
    v_column_id uuid;
    v_column_data_type text;
    v_column_enum_values jsonb;
    v_cell_value jsonb;
    v_display_name text;
begin
    perform public.sync_require_owner(p_owner_id);

    if p_entity_type is null or p_entity_type not in
        ('bundle', 'collection', 'column', 'entry', 'entry_value', 'profile') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_entity_id is null then
        raise exception 'entity id required' using errcode = 'P0001';
    end if;
    if p_operation_id is null then
        raise exception 'operation id required' using errcode = 'P0001';
    end if;
    if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_owner_id::text || ':' || p_entity_type, 0)
    );

    v_payload_hash := encode(
        digest(
            p_owner_id::text || ':' || p_entity_type || ':' || p_entity_id::text
                || ':' || p_fields::text,
            'sha256'
        ),
        'hex'
    );

    select operation.entity_id, operation.payload_hash
    into v_existing_entity_id, v_existing_payload_hash
    from public.sync_create_operations as operation
    where operation.owner_id = p_owner_id
      and operation.entity_type = p_entity_type
      and operation.operation_id = p_operation_id;

    if v_existing_entity_id is not null then
        if v_existing_payload_hash <> v_payload_hash then
            raise exception 'operation id reused with changed payload'
                using errcode = 'P0001';
        end if;
        return public.sync_entity_response(
            p_owner_id,
            p_entity_type,
            v_existing_entity_id,
            'idempotent'
        );
    end if;

    if p_entity_type = 'bundle' then
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in ('name', 'description', 'visibility', 'createdAt')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if p_fields->'name' is null or jsonb_typeof(p_fields->'name') <> 'string' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_name := btrim(p_fields->>'name');
        if v_name = '' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if (p_fields ? 'description')
            and p_fields->'description' <> 'null'::jsonb then
            if jsonb_typeof(p_fields->'description') <> 'string' then
                raise exception 'invalid create fields' using errcode = 'P0001';
            end if;
            v_description := nullif(btrim(p_fields->>'description'), '');
        else
            v_description := null;
        end if;
        if p_fields->'visibility' is null
            or jsonb_typeof(p_fields->'visibility') <> 'string' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_visibility := p_fields->>'visibility';
        if v_visibility not in ('private', 'public') then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_created_at := public.sync_validate_created_at(p_fields->'createdAt');

    elsif p_entity_type = 'collection' then
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in
                ('name', 'description', 'visibility', 'bundleId', 'bundlePosition',
                 'createdAt')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if p_fields->'name' is null or jsonb_typeof(p_fields->'name') <> 'string' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_name := btrim(p_fields->>'name');
        if v_name = '' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if (p_fields ? 'description')
            and p_fields->'description' <> 'null'::jsonb then
            if jsonb_typeof(p_fields->'description') <> 'string' then
                raise exception 'invalid create fields' using errcode = 'P0001';
            end if;
            v_description := nullif(btrim(p_fields->>'description'), '');
        else
            v_description := null;
        end if;
        if p_fields->'visibility' is null
            or jsonb_typeof(p_fields->'visibility') <> 'string' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_visibility := p_fields->>'visibility';
        if v_visibility not in ('private', 'public') then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_created_at := public.sync_validate_created_at(p_fields->'createdAt');

        v_bundle_id := null;
        if (p_fields ? 'bundleId') and p_fields->'bundleId' <> 'null'::jsonb then
            v_bundle_id := public.sync_parse_uuid(p_fields->'bundleId');
        end if;
        v_bundle_position := null;
        if (p_fields ? 'bundlePosition')
            and p_fields->'bundlePosition' <> 'null'::jsonb then
            v_bundle_position :=
                public.sync_parse_positive_integer(p_fields->'bundlePosition');
        end if;
        if v_bundle_position is not null and v_bundle_id is null then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if v_bundle_id is not null and not exists (
            select 1
            from public.bundles as bundle
            where bundle.id = v_bundle_id
              and bundle.owner_id = p_owner_id
              and bundle.deleted_at is null
        ) then
            v_bundle_id := null;
            v_bundle_position := null;
        end if;

    elsif p_entity_type = 'column' then
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in
                ('collectionId', 'label', 'dataType', 'position', 'enumValues',
                 'createdAt')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_collection_id := public.sync_parse_uuid(p_fields->'collectionId');
        if p_fields->'label' is null or jsonb_typeof(p_fields->'label') <> 'string' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_label := btrim(p_fields->>'label');
        if v_label = '' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if p_fields->'dataType' is null
            or jsonb_typeof(p_fields->'dataType') <> 'string' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_data_type := p_fields->>'dataType';
        if v_data_type not in ('text', 'number', 'decimal', 'enum', 'date', 'bool') then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_position := public.sync_parse_positive_integer(p_fields->'position');
        v_created_at := public.sync_validate_created_at(p_fields->'createdAt');
        if v_data_type = 'enum' then
            v_enum_values := public.sync_validate_enum_values(p_fields->'enumValues');
        else
            if (p_fields ? 'enumValues')
                and p_fields->'enumValues' <> 'null'::jsonb then
                raise exception 'invalid create fields' using errcode = 'P0001';
            end if;
            v_enum_values := null;
        end if;
        if not exists (
            select 1
            from public.collections as collection
            where collection.id = v_collection_id
              and collection.owner_id = p_owner_id
              and collection.deleted_at is null
        ) then
            return public.sync_dropped_response(p_entity_type, p_entity_id);
        end if;

    elsif p_entity_type = 'entry' then
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in ('collectionId', 'createdAt')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_collection_id := public.sync_parse_uuid(p_fields->'collectionId');
        v_created_at := public.sync_validate_created_at(p_fields->'createdAt');
        if not exists (
            select 1
            from public.collections as collection
            where collection.id = v_collection_id
              and collection.owner_id = p_owner_id
              and collection.deleted_at is null
        ) then
            return public.sync_dropped_response(p_entity_type, p_entity_id);
        end if;

    elsif p_entity_type = 'entry_value' then
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in ('collectionId', 'entryId', 'columnId', 'value')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if not (p_fields ? 'value') then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_collection_id := public.sync_parse_uuid(p_fields->'collectionId');
        v_entry_id := public.sync_parse_uuid(p_fields->'entryId');
        v_column_id := public.sync_parse_uuid(p_fields->'columnId');
        if not exists (
            select 1
            from public.collections as collection
            where collection.id = v_collection_id
              and collection.owner_id = p_owner_id
              and collection.deleted_at is null
        )
        or not exists (
            select 1
            from public.entries as entry
            where entry.id = v_entry_id
              and entry.owner_id = p_owner_id
              and entry.collection_id = v_collection_id
              and entry.deleted_at is null
        )
        or not exists (
            select 1
            from public.columns as column_definition
            where column_definition.id = v_column_id
              and column_definition.owner_id = p_owner_id
              and column_definition.collection_id = v_collection_id
              and column_definition.deleted_at is null
        ) then
            return public.sync_dropped_response(p_entity_type, p_entity_id);
        end if;
        select column_definition.data_type, column_definition.enum_values
        into v_column_data_type, v_column_enum_values
        from public.columns as column_definition
        where column_definition.id = v_column_id;
        v_cell_value := public.sync_validate_cell_value(
            v_column_data_type,
            v_column_enum_values,
            p_fields->'value'
        );

    elsif p_entity_type = 'profile' then
        if p_entity_id <> p_owner_id then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in ('displayName')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if p_fields->'displayName' is null
            or jsonb_typeof(p_fields->'displayName') <> 'string' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_display_name := btrim(p_fields->>'displayName');
        if v_display_name = '' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
    end if;

    v_existing_owner_id := null;
    v_existing_deleted_at := null;
    if p_entity_type = 'bundle' then
        select bundle.owner_id, bundle.deleted_at
        into v_existing_owner_id, v_existing_deleted_at
        from public.bundles as bundle
        where bundle.id = p_entity_id;
    elsif p_entity_type = 'collection' then
        select collection.owner_id, collection.deleted_at
        into v_existing_owner_id, v_existing_deleted_at
        from public.collections as collection
        where collection.id = p_entity_id;
    elsif p_entity_type = 'column' then
        select column_definition.owner_id, column_definition.deleted_at
        into v_existing_owner_id, v_existing_deleted_at
        from public.columns as column_definition
        where column_definition.id = p_entity_id;
    elsif p_entity_type = 'entry' then
        select entry.owner_id, entry.deleted_at
        into v_existing_owner_id, v_existing_deleted_at
        from public.entries as entry
        where entry.id = p_entity_id;
    elsif p_entity_type = 'entry_value' then
        select cell.owner_id, cell.deleted_at
        into v_existing_owner_id, v_existing_deleted_at
        from public.entry_values as cell
        where cell.id = p_entity_id;
    elsif p_entity_type = 'profile' then
        select profile.id, profile.deleted_at
        into v_existing_owner_id, v_existing_deleted_at
        from public.profiles as profile
        where profile.id = p_entity_id;
    end if;
    v_existing_found := found;

    if v_existing_found and v_existing_owner_id <> p_owner_id then
        raise exception 'entity unavailable' using errcode = 'P0001';
    end if;
    if v_existing_found and v_existing_deleted_at is not null then
        return public.sync_dropped_response(p_entity_type, p_entity_id);
    end if;

    if p_entity_type = 'bundle' then
        perform public.sync_require_below_limit(
            'max_bundles_per_user',
            (
                select count(*)
                from public.bundles as bundle
                where bundle.owner_id = p_owner_id
                  and bundle.deleted_at is null
                  and bundle.id <> p_entity_id
            )
        );
    elsif p_entity_type = 'collection' and v_bundle_id is not null then
        perform public.sync_require_below_limit(
            'max_collections_per_bundle',
            (
                select count(*)
                from public.collections as collection
                where collection.owner_id = p_owner_id
                  and collection.deleted_at is null
                  and collection.bundle_id = v_bundle_id
                  and collection.id <> p_entity_id
            )
        );
    elsif p_entity_type = 'column' then
        perform public.sync_require_below_limit(
            'max_columns_per_collection',
            (
                select count(*)
                from public.columns as column_definition
                where column_definition.owner_id = p_owner_id
                  and column_definition.deleted_at is null
                  and column_definition.collection_id = v_collection_id
                  and column_definition.id <> p_entity_id
            )
        );
    elsif p_entity_type = 'entry' then
        perform public.sync_require_below_limit(
            'max_entries_per_collection',
            (
                select count(*)
                from public.entries as entry
                where entry.owner_id = p_owner_id
                  and entry.deleted_at is null
                  and entry.collection_id = v_collection_id
                  and entry.id <> p_entity_id
            )
        );
    end if;

    v_revision := public.sync_next_revision(p_owner_id, p_entity_type);

    if p_entity_type = 'bundle' then
        if v_existing_found then
            update public.bundles
            set name = v_name,
                description = v_description,
                visibility = v_visibility,
                created_at = v_created_at,
                server_revision = v_revision
            where id = p_entity_id;
            v_status := 'updated';
        else
            insert into public.bundles (
                id, owner_id, name, description, visibility, created_at, server_revision
            )
            values (
                p_entity_id, p_owner_id, v_name, v_description, v_visibility,
                v_created_at, v_revision
            );
            v_status := 'created';
        end if;

    elsif p_entity_type = 'collection' then
        if v_existing_found then
            update public.collections
            set name = v_name,
                description = v_description,
                visibility = v_visibility,
                bundle_id = v_bundle_id,
                bundle_position = v_bundle_position,
                created_at = v_created_at,
                server_revision = v_revision
            where id = p_entity_id;
            v_status := 'updated';
        else
            insert into public.collections (
                id, owner_id, name, description, visibility, bundle_id, bundle_position,
                created_at, server_revision
            )
            values (
                p_entity_id, p_owner_id, v_name, v_description, v_visibility, v_bundle_id,
                v_bundle_position, v_created_at, v_revision
            );
            v_status := 'created';
        end if;

    elsif p_entity_type = 'column' then
        if v_existing_found then
            update public.columns
            set collection_id = v_collection_id,
                label = v_label,
                data_type = v_data_type,
                position = v_position,
                enum_values = v_enum_values,
                created_at = v_created_at,
                server_revision = v_revision
            where id = p_entity_id;
            v_status := 'updated';
        else
            insert into public.columns (
                id, owner_id, collection_id, label, data_type, position, enum_values,
                created_at, server_revision
            )
            values (
                p_entity_id, p_owner_id, v_collection_id, v_label, v_data_type, v_position,
                v_enum_values, v_created_at, v_revision
            );
            v_status := 'created';
        end if;

    elsif p_entity_type = 'entry' then
        if v_existing_found then
            update public.entries
            set collection_id = v_collection_id,
                created_at = v_created_at,
                server_revision = v_revision
            where id = p_entity_id;
            v_status := 'updated';
        else
            insert into public.entries (
                id, owner_id, collection_id, created_at, server_revision
            )
            values (
                p_entity_id, p_owner_id, v_collection_id, v_created_at, v_revision
            );
            v_status := 'created';
        end if;

    elsif p_entity_type = 'entry_value' then
        if v_existing_found then
            update public.entry_values
            set collection_id = v_collection_id,
                entry_id = v_entry_id,
                column_id = v_column_id,
                value = v_cell_value,
                server_revision = v_revision
            where id = p_entity_id;
            v_status := 'updated';
        else
            insert into public.entry_values (
                id, owner_id, collection_id, entry_id, column_id, value, server_revision
            )
            values (
                p_entity_id, p_owner_id, v_collection_id, v_entry_id, v_column_id,
                v_cell_value, v_revision
            );
            v_status := 'created';
        end if;

    elsif p_entity_type = 'profile' then
        if v_existing_found then
            update public.profiles
            set display_name = v_display_name,
                server_revision = v_revision
            where id = p_entity_id;
            v_status := 'updated';
        else
            insert into public.profiles (id, display_name, server_revision)
            values (p_entity_id, v_display_name, v_revision);
            v_status := 'created';
        end if;
    end if;

    insert into public.sync_create_operations (
        owner_id, entity_type, operation_id, payload_hash, entity_id
    )
    values (
        p_owner_id, p_entity_type, p_operation_id, v_payload_hash, p_entity_id
    );

    return public.sync_entity_response(p_owner_id, p_entity_type, p_entity_id, v_status);
end;
$$;

revoke execute on function public.sync_create_entity(uuid, text, uuid, uuid, jsonb)
    from public, anon;
grant execute on function public.sync_create_entity(uuid, text, uuid, uuid, jsonb)
    to authenticated;

create or replace function public.sync_patch_entity(
    p_owner_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_operation_id uuid,
    p_field_name text,
    p_field_value jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, extensions, pg_temp
as $$
declare
    v_value jsonb;
    v_payload_hash text;
    v_existing_entity_id uuid;
    v_owner_id uuid;
    v_deleted_at timestamptz;
    v_found boolean;
    v_revision bigint;
    v_name text;
    v_description text;
    v_visibility text;
    v_bundle_id uuid;
    v_bundle_position integer;
    v_new_bundle_id uuid;
    v_new_bundle_position integer;
    v_label text;
    v_position integer;
    v_enum_values jsonb;
    v_display_name text;
    v_cell_value jsonb;
    v_collection_id uuid;
    v_entry_id uuid;
    v_column_id uuid;
    v_column_data_type text;
    v_column_enum_values jsonb;
begin
    perform public.sync_require_owner(p_owner_id);

    if p_entity_type is null or p_entity_type not in
        ('bundle', 'collection', 'column', 'entry', 'entry_value', 'profile') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_entity_id is null then
        raise exception 'entity id required' using errcode = 'P0001';
    end if;
    if p_operation_id is null then
        raise exception 'operation id required' using errcode = 'P0001';
    end if;
    if p_field_name is null then
        raise exception 'invalid field' using errcode = 'P0001';
    end if;

    v_value := coalesce(p_field_value, 'null'::jsonb);

    perform pg_advisory_xact_lock(
        hashtextextended(p_owner_id::text || ':' || p_entity_type, 0)
    );

    v_payload_hash := encode(
        digest(
            p_owner_id::text || ':' || p_entity_type || ':' || p_entity_id::text
                || ':patch:' || p_field_name || ':' || v_value::text,
            'sha256'
        ),
        'hex'
    );

    v_existing_entity_id := public.sync_find_operation(
        p_owner_id, p_entity_type, p_operation_id, v_payload_hash
    );
    if v_existing_entity_id is not null then
        return public.sync_entity_response(
            p_owner_id, p_entity_type, v_existing_entity_id, 'idempotent'
        );
    end if;

    v_owner_id := null;
    v_deleted_at := null;
    v_bundle_id := null;
    v_bundle_position := null;
    v_collection_id := null;
    v_entry_id := null;
    v_column_id := null;
    v_column_data_type := null;
    v_column_enum_values := null;

    if p_entity_type = 'bundle' then
        select bundle.owner_id, bundle.deleted_at
        into v_owner_id, v_deleted_at
        from public.bundles as bundle
        where bundle.id = p_entity_id;
    elsif p_entity_type = 'collection' then
        select collection.owner_id, collection.deleted_at,
               collection.bundle_id, collection.bundle_position
        into v_owner_id, v_deleted_at, v_bundle_id, v_bundle_position
        from public.collections as collection
        where collection.id = p_entity_id;
    elsif p_entity_type = 'column' then
        select column_definition.owner_id, column_definition.deleted_at,
               column_definition.collection_id, column_definition.data_type,
               column_definition.enum_values
        into v_owner_id, v_deleted_at, v_collection_id, v_column_data_type,
             v_column_enum_values
        from public.columns as column_definition
        where column_definition.id = p_entity_id;
    elsif p_entity_type = 'entry' then
        select entry.owner_id, entry.deleted_at, entry.collection_id
        into v_owner_id, v_deleted_at, v_collection_id
        from public.entries as entry
        where entry.id = p_entity_id;
    elsif p_entity_type = 'entry_value' then
        select cell.owner_id, cell.deleted_at, cell.collection_id, cell.entry_id,
               cell.column_id
        into v_owner_id, v_deleted_at, v_collection_id, v_entry_id, v_column_id
        from public.entry_values as cell
        where cell.id = p_entity_id;
    elsif p_entity_type = 'profile' then
        if p_entity_id <> p_owner_id then
            raise exception 'entity unavailable' using errcode = 'P0001';
        end if;
        select profile.deleted_at
        into v_deleted_at
        from public.profiles as profile
        where profile.id = p_entity_id;
    end if;
    v_found := found;

    if p_entity_type <> 'profile' then
        if v_found and v_owner_id <> p_owner_id then
            raise exception 'entity unavailable' using errcode = 'P0001';
        end if;
    end if;
    if not v_found or v_deleted_at is not null then
        return public.sync_dropped_response(p_entity_type, p_entity_id);
    end if;

    if p_entity_type = 'column' or p_entity_type = 'entry' then
        if not exists (
            select 1
            from public.collections as collection
            where collection.id = v_collection_id
              and collection.owner_id = p_owner_id
              and collection.deleted_at is null
        ) then
            return public.sync_dropped_response(p_entity_type, p_entity_id);
        end if;
    elsif p_entity_type = 'entry_value' then
        select column_definition.data_type, column_definition.enum_values
        into v_column_data_type, v_column_enum_values
        from public.columns as column_definition
        where column_definition.id = v_column_id
          and column_definition.owner_id = p_owner_id
          and column_definition.collection_id = v_collection_id
          and column_definition.deleted_at is null;
        if v_column_data_type is null
            or not exists (
                select 1
                from public.collections as collection
                where collection.id = v_collection_id
                  and collection.owner_id = p_owner_id
                  and collection.deleted_at is null
            )
            or not exists (
                select 1
                from public.entries as entry
                where entry.id = v_entry_id
                  and entry.owner_id = p_owner_id
                  and entry.collection_id = v_collection_id
                  and entry.deleted_at is null
            ) then
            return public.sync_dropped_response(p_entity_type, p_entity_id);
        end if;
    end if;

    if p_entity_type = 'bundle' then
        if p_field_name = 'name' then
            if jsonb_typeof(v_value) <> 'string' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_name := btrim(v_value #>> '{}');
            if v_name = '' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
        elsif p_field_name = 'description' then
            if v_value = 'null'::jsonb then
                v_description := null;
            elsif jsonb_typeof(v_value) <> 'string' then
                raise exception 'invalid field value' using errcode = 'P0001';
            else
                v_description := nullif(btrim(v_value #>> '{}'), '');
            end if;
        elsif p_field_name = 'visibility' then
            if jsonb_typeof(v_value) <> 'string' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_visibility := v_value #>> '{}';
            if v_visibility not in ('private', 'public') then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
        else
            raise exception 'invalid field' using errcode = 'P0001';
        end if;

    elsif p_entity_type = 'collection' then
        if p_field_name = 'name' then
            if jsonb_typeof(v_value) <> 'string' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_name := btrim(v_value #>> '{}');
            if v_name = '' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
        elsif p_field_name = 'description' then
            if v_value = 'null'::jsonb then
                v_description := null;
            elsif jsonb_typeof(v_value) <> 'string' then
                raise exception 'invalid field value' using errcode = 'P0001';
            else
                v_description := nullif(btrim(v_value #>> '{}'), '');
            end if;
        elsif p_field_name = 'visibility' then
            if jsonb_typeof(v_value) <> 'string' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_visibility := v_value #>> '{}';
            if v_visibility not in ('private', 'public') then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
        elsif p_field_name = 'bundleId' then
            if v_value = 'null'::jsonb then
                v_new_bundle_id := null;
                v_new_bundle_position := null;
            else
                if jsonb_typeof(v_value) <> 'string' then
                    raise exception 'invalid field value' using errcode = 'P0001';
                end if;
                begin
                    v_new_bundle_id := public.sync_parse_uuid(v_value);
                exception when others then
                    raise exception 'invalid field value' using errcode = 'P0001';
                end;
                if exists (
                    select 1
                    from public.bundles as bundle
                    where bundle.id = v_new_bundle_id
                      and bundle.owner_id = p_owner_id
                      and bundle.deleted_at is null
                ) then
                    v_new_bundle_position := v_bundle_position;
                else
                    v_new_bundle_id := null;
                    v_new_bundle_position := null;
                end if;
            end if;
        elsif p_field_name = 'bundlePosition' then
            if v_value = 'null'::jsonb then
                v_new_bundle_position := null;
            else
                begin
                    v_new_bundle_position :=
                        public.sync_parse_positive_integer(v_value);
                exception when others then
                    raise exception 'invalid field value' using errcode = 'P0001';
                end;
                if v_new_bundle_position is not null and (
                    v_bundle_id is null
                    or not exists (
                        select 1
                        from public.bundles as bundle
                        where bundle.id = v_bundle_id
                          and bundle.owner_id = p_owner_id
                          and bundle.deleted_at is null
                    )
                ) then
                    v_new_bundle_position := null;
                end if;
            end if;
        else
            raise exception 'invalid field' using errcode = 'P0001';
        end if;

    elsif p_entity_type = 'column' then
        if p_field_name = 'label' then
            if jsonb_typeof(v_value) <> 'string' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_label := btrim(v_value #>> '{}');
            if v_label = '' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
        elsif p_field_name = 'position' then
            begin
                v_position := public.sync_parse_positive_integer(v_value);
            exception when others then
                raise exception 'invalid field value' using errcode = 'P0001';
            end;
        elsif p_field_name = 'enumValues' then
            if v_column_data_type <> 'enum' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            begin
                v_enum_values := public.sync_validate_enum_values(v_value);
            exception when others then
                raise exception 'invalid field value' using errcode = 'P0001';
            end;
        else
            raise exception 'invalid field' using errcode = 'P0001';
        end if;

    elsif p_entity_type = 'entry' then
        raise exception 'invalid field' using errcode = 'P0001';

    elsif p_entity_type = 'entry_value' then
        if p_field_name <> 'value' then
            raise exception 'invalid field' using errcode = 'P0001';
        end if;
        v_cell_value := public.sync_validate_cell_value(
            v_column_data_type,
            v_column_enum_values,
            v_value
        );

    elsif p_entity_type = 'profile' then
        if p_field_name <> 'displayName' then
            raise exception 'invalid field' using errcode = 'P0001';
        end if;
        if jsonb_typeof(v_value) <> 'string' then
            raise exception 'invalid field value' using errcode = 'P0001';
        end if;
        v_display_name := btrim(v_value #>> '{}');
        if v_display_name = '' then
            raise exception 'invalid field value' using errcode = 'P0001';
        end if;
    end if;

    if p_entity_type = 'collection'
        and p_field_name = 'bundleId'
        and v_new_bundle_id is not null then
        perform public.sync_require_below_limit(
            'max_collections_per_bundle',
            (
                select count(*)
                from public.collections as collection
                where collection.owner_id = p_owner_id
                  and collection.deleted_at is null
                  and collection.bundle_id = v_new_bundle_id
                  and collection.id <> p_entity_id
            )
        );
    end if;

    v_revision := public.sync_next_revision(p_owner_id, p_entity_type);

    if p_entity_type = 'bundle' then
        if p_field_name = 'name' then
            update public.bundles
            set name = v_name, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        elsif p_field_name = 'description' then
            update public.bundles
            set description = v_description, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        elsif p_field_name = 'visibility' then
            update public.bundles
            set visibility = v_visibility, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        end if;
    elsif p_entity_type = 'collection' then
        if p_field_name = 'name' then
            update public.collections
            set name = v_name, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        elsif p_field_name = 'description' then
            update public.collections
            set description = v_description, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        elsif p_field_name = 'visibility' then
            update public.collections
            set visibility = v_visibility, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        elsif p_field_name = 'bundleId' then
            update public.collections
            set bundle_id = v_new_bundle_id,
                bundle_position = v_new_bundle_position,
                server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        elsif p_field_name = 'bundlePosition' then
            update public.collections
            set bundle_position = v_new_bundle_position,
                server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        end if;
    elsif p_entity_type = 'column' then
        if p_field_name = 'label' then
            update public.columns
            set label = v_label, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        elsif p_field_name = 'position' then
            update public.columns
            set position = v_position, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        elsif p_field_name = 'enumValues' then
            update public.columns
            set enum_values = v_enum_values, server_revision = v_revision
            where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
        end if;
    elsif p_entity_type = 'entry_value' then
        update public.entry_values
        set value = v_cell_value, server_revision = v_revision
        where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;
    elsif p_entity_type = 'profile' then
        update public.profiles
        set display_name = v_display_name, server_revision = v_revision
        where id = p_entity_id and id = p_owner_id and deleted_at is null;
    end if;

    perform public.sync_record_operation(
        p_owner_id, p_entity_type, p_operation_id, v_payload_hash, p_entity_id
    );

    return public.sync_entity_response(p_owner_id, p_entity_type, p_entity_id, 'patched');
end;
$$;

revoke execute on function public.sync_patch_entity(uuid, text, uuid, uuid, text, jsonb)
    from public, anon;
grant execute on function public.sync_patch_entity(uuid, text, uuid, uuid, text, jsonb)
    to authenticated;
