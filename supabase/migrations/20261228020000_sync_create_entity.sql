create or replace function public.sync_require_owner(p_owner_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
    if auth.uid() is null or p_owner_id is null or p_owner_id <> auth.uid() then
        raise exception 'owner unavailable' using errcode = 'P0001';
    end if;

    insert into public.sync_streams (owner_id, entity_type)
    values
        (p_owner_id, 'bundle'),
        (p_owner_id, 'collection'),
        (p_owner_id, 'column'),
        (p_owner_id, 'entry'),
        (p_owner_id, 'entry_value'),
        (p_owner_id, 'profile')
    on conflict (owner_id, entity_type) do nothing;
end;
$$;

revoke execute on function public.sync_require_owner(uuid) from public, anon, authenticated;

create or replace function public.sync_next_revision(
    p_owner_id uuid,
    p_entity_type text
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_revision bigint;
begin
    perform pg_advisory_xact_lock(
        hashtextextended(p_owner_id::text || ':' || p_entity_type, 0)
    );

    update public.sync_streams
    set high_water_revision = high_water_revision + 1
    where owner_id = p_owner_id
      and entity_type = p_entity_type
    returning high_water_revision into v_revision;

    if v_revision is null then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;

    return v_revision;
end;
$$;

revoke execute on function public.sync_next_revision(uuid, text) from public, anon, authenticated;

create or replace function public.sync_parse_uuid(p_value jsonb)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
    if p_value is null or jsonb_typeof(p_value) <> 'string' then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end if;
    begin
        return (p_value #>> '{}')::uuid;
    exception when others then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end;
end;
$$;

revoke execute on function public.sync_parse_uuid(jsonb) from public, anon, authenticated;

create or replace function public.sync_parse_positive_integer(p_value jsonb)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_number numeric;
begin
    if p_value is null or jsonb_typeof(p_value) <> 'number' then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end if;
    v_number := (p_value #>> '{}')::numeric;
    if v_number <> trunc(v_number) or v_number < 1 or v_number > 2147483647 then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end if;
    return v_number::integer;
end;
$$;

revoke execute on function public.sync_parse_positive_integer(jsonb)
    from public, anon, authenticated;

create or replace function public.sync_validate_created_at(p_value jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_text text;
    v_timestamp timestamptz;
begin
    if p_value is null or jsonb_typeof(p_value) <> 'string' then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end if;
    v_text := p_value #>> '{}';
    if v_text !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$' then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end if;
    begin
        v_timestamp := v_text::timestamptz;
    exception when others then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end;
    if v_timestamp is null then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end if;
    return least(v_timestamp, now());
end;
$$;

revoke execute on function public.sync_validate_created_at(jsonb)
    from public, anon, authenticated;

create or replace function public.sync_validate_enum_values(p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_entry jsonb;
    v_id text;
    v_label text;
    v_seen text[] := array[]::text[];
    v_result jsonb := '[]'::jsonb;
begin
    if p_value is null or jsonb_typeof(p_value) <> 'array' then
        raise exception 'invalid create fields' using errcode = 'P0001';
    end if;
    for v_entry in
        select element from jsonb_array_elements(p_value) as enum_values(element)
    loop
        if jsonb_typeof(v_entry) <> 'object' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if exists (
            select 1
            from jsonb_object_keys(v_entry) as field_name(field_name)
            where field_name not in ('id', 'label')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        if v_entry->'id' is null or jsonb_typeof(v_entry->'id') <> 'string'
            or v_entry->'label' is null
            or jsonb_typeof(v_entry->'label') <> 'string' then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_id := btrim(v_entry->>'id');
        v_label := btrim(v_entry->>'label');
        if v_id = '' or v_label = '' or v_id = any(v_seen) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_seen := array_append(v_seen, v_id);
        v_result := v_result || jsonb_build_array(
            jsonb_build_object('id', v_id, 'label', v_label)
        );
    end loop;
    return v_result;
end;
$$;

revoke execute on function public.sync_validate_enum_values(jsonb)
    from public, anon, authenticated;

create or replace function public.sync_validate_cell_value(
    p_data_type text,
    p_enum_values jsonb,
    p_value jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_text text;
    v_number numeric;
    v_date date;
begin
    if p_value is null or p_value = 'null'::jsonb then
        return null;
    end if;

    if p_data_type = 'text' then
        if jsonb_typeof(p_value) <> 'string' then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        v_text := btrim(p_value #>> '{}');
        if v_text = '' then
            return null;
        end if;
        return to_jsonb(v_text);
    end if;

    if p_data_type = 'number' then
        if jsonb_typeof(p_value) <> 'number' then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        v_number := (p_value #>> '{}')::numeric;
        if v_number <> trunc(v_number) or abs(v_number) > 9007199254740991 then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        return to_jsonb(v_number::bigint);
    end if;

    if p_data_type = 'decimal' then
        if jsonb_typeof(p_value) <> 'number' then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        v_number := (p_value #>> '{}')::numeric;
        if v_number <> round(v_number, 6) then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        return to_jsonb(v_number);
    end if;

    if p_data_type = 'date' then
        if jsonb_typeof(p_value) <> 'string' then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        v_text := btrim(p_value #>> '{}');
        if v_text !~ '^\d{4}-\d{2}-\d{2}$' then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        begin
            v_date := v_text::date;
        exception when others then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end;
        return to_jsonb(v_text);
    end if;

    if p_data_type = 'enum' then
        if jsonb_typeof(p_value) <> 'string' then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        v_text := p_value #>> '{}';
        if p_enum_values is null
            or jsonb_typeof(p_enum_values) <> 'array'
            or not exists (
                select 1
                from jsonb_array_elements(p_enum_values) as enum_entry(entry)
                where enum_entry.entry ->> 'id' = v_text
            ) then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        return to_jsonb(v_text);
    end if;

    if p_data_type = 'bool' then
        if jsonb_typeof(p_value) <> 'boolean' then
            raise exception 'invalid cell value' using errcode = 'P0001';
        end if;
        return p_value;
    end if;

    raise exception 'invalid cell value' using errcode = 'P0001';
end;
$$;

revoke execute on function public.sync_validate_cell_value(text, jsonb, jsonb)
    from public, anon, authenticated;

create or replace function public.sync_dropped_response(
    p_entity_type text,
    p_entity_id uuid
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
    select jsonb_build_object(
        'status', 'dropped',
        'entity_type', p_entity_type,
        'entity_id', p_entity_id,
        'server_revision', null::bigint,
        'fields', null::jsonb
    );
$$;

revoke execute on function public.sync_dropped_response(text, uuid)
    from public, anon, authenticated;

create or replace function public.sync_entity_response(
    p_owner_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_response jsonb;
begin
    if p_entity_type = 'bundle' then
        select jsonb_build_object(
            'status', p_status,
            'entity_type', 'bundle',
            'entity_id', bundle.id,
            'server_revision', bundle.server_revision,
            'deleted_at', bundle.deleted_at,
            'fields', jsonb_build_object(
                'name', bundle.name,
                'description', bundle.description,
                'visibility', bundle.visibility,
                'createdAt', bundle.created_at
            )
        )
        into v_response
        from public.bundles as bundle
        where bundle.id = p_entity_id
          and bundle.owner_id = p_owner_id;
    elsif p_entity_type = 'collection' then
        select jsonb_build_object(
            'status', p_status,
            'entity_type', 'collection',
            'entity_id', collection.id,
            'server_revision', collection.server_revision,
            'deleted_at', collection.deleted_at,
            'fields', jsonb_build_object(
                'name', collection.name,
                'description', collection.description,
                'visibility', collection.visibility,
                'bundleId', collection.bundle_id,
                'bundlePosition', collection.bundle_position,
                'createdAt', collection.created_at
            )
        )
        into v_response
        from public.collections as collection
        where collection.id = p_entity_id
          and collection.owner_id = p_owner_id;
    elsif p_entity_type = 'column' then
        select jsonb_build_object(
            'status', p_status,
            'entity_type', 'column',
            'entity_id', column_definition.id,
            'server_revision', column_definition.server_revision,
            'deleted_at', column_definition.deleted_at,
            'fields', jsonb_build_object(
                'collectionId', column_definition.collection_id,
                'label', column_definition.label,
                'dataType', column_definition.data_type,
                'position', column_definition.position,
                'enumValues', column_definition.enum_values,
                'createdAt', column_definition.created_at
            )
        )
        into v_response
        from public.columns as column_definition
        where column_definition.id = p_entity_id
          and column_definition.owner_id = p_owner_id;
    elsif p_entity_type = 'entry' then
        select jsonb_build_object(
            'status', p_status,
            'entity_type', 'entry',
            'entity_id', entry.id,
            'server_revision', entry.server_revision,
            'deleted_at', entry.deleted_at,
            'fields', jsonb_build_object(
                'collectionId', entry.collection_id,
                'createdAt', entry.created_at
            )
        )
        into v_response
        from public.entries as entry
        where entry.id = p_entity_id
          and entry.owner_id = p_owner_id;
    elsif p_entity_type = 'entry_value' then
        select jsonb_build_object(
            'status', p_status,
            'entity_type', 'entry_value',
            'entity_id', cell.id,
            'server_revision', cell.server_revision,
            'deleted_at', cell.deleted_at,
            'fields', jsonb_build_object(
                'collectionId', cell.collection_id,
                'entryId', cell.entry_id,
                'columnId', cell.column_id,
                'value', cell.value
            )
        )
        into v_response
        from public.entry_values as cell
        where cell.id = p_entity_id
          and cell.owner_id = p_owner_id;
    elsif p_entity_type = 'profile' then
        select jsonb_build_object(
            'status', p_status,
            'entity_type', 'profile',
            'entity_id', profile.id,
            'server_revision', profile.server_revision,
            'deleted_at', profile.deleted_at,
            'fields', jsonb_build_object(
                'displayName', profile.display_name
            )
        )
        into v_response
        from public.profiles as profile
        where profile.id = p_entity_id
          and profile.id = p_owner_id;
    end if;
    return v_response;
end;
$$;

revoke execute on function public.sync_entity_response(uuid, text, uuid, text)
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
