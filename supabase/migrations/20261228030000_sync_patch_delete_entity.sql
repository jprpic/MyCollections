create or replace function public.sync_find_operation(
    p_owner_id uuid,
    p_entity_type text,
    p_operation_id uuid,
    p_payload_hash text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_entity_id uuid;
    v_payload_hash text;
begin
    select operation.entity_id, operation.payload_hash
    into v_entity_id, v_payload_hash
    from public.sync_create_operations as operation
    where operation.owner_id = p_owner_id
      and operation.entity_type = p_entity_type
      and operation.operation_id = p_operation_id;

    if v_entity_id is null then
        return null;
    end if;
    if v_payload_hash <> p_payload_hash then
        raise exception 'operation id reused with changed payload'
            using errcode = 'P0001';
    end if;
    return v_entity_id;
end;
$$;

revoke execute on function public.sync_find_operation(uuid, text, uuid, text)
    from public, anon, authenticated;

create or replace function public.sync_record_operation(
    p_owner_id uuid,
    p_entity_type text,
    p_operation_id uuid,
    p_payload_hash text,
    p_entity_id uuid
)
returns void
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
    insert into public.sync_create_operations (
        owner_id, entity_type, operation_id, payload_hash, entity_id
    )
    values (
        p_owner_id, p_entity_type, p_operation_id, p_payload_hash, p_entity_id
    );
$$;

revoke execute on function public.sync_record_operation(uuid, text, uuid, text, uuid)
    from public, anon, authenticated;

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

create or replace function public.sync_delete_entity(
    p_owner_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, extensions, pg_temp
as $$
declare
    v_payload_hash text;
    v_existing_entity_id uuid;
    v_owner_id uuid;
    v_deleted_at timestamptz;
    v_found boolean;
    v_deleted_at_now timestamptz;
    v_revision bigint;
    v_child record;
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
    if p_entity_type = 'profile' and p_entity_id <> p_owner_id then
        raise exception 'entity unavailable' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_owner_id::text || ':' || p_entity_type, 0)
    );

    v_payload_hash := encode(
        digest(
            p_owner_id::text || ':' || p_entity_type || ':' || p_entity_id::text
                || ':delete',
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

    if p_entity_type = 'bundle' then
        select bundle.owner_id, bundle.deleted_at
        into v_owner_id, v_deleted_at
        from public.bundles as bundle
        where bundle.id = p_entity_id;
    elsif p_entity_type = 'collection' then
        select collection.owner_id, collection.deleted_at
        into v_owner_id, v_deleted_at
        from public.collections as collection
        where collection.id = p_entity_id;
    elsif p_entity_type = 'column' then
        select column_definition.owner_id, column_definition.deleted_at
        into v_owner_id, v_deleted_at
        from public.columns as column_definition
        where column_definition.id = p_entity_id;
    elsif p_entity_type = 'entry' then
        select entry.owner_id, entry.deleted_at
        into v_owner_id, v_deleted_at
        from public.entries as entry
        where entry.id = p_entity_id;
    elsif p_entity_type = 'entry_value' then
        select cell.owner_id, cell.deleted_at
        into v_owner_id, v_deleted_at
        from public.entry_values as cell
        where cell.id = p_entity_id;
    elsif p_entity_type = 'profile' then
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
    if not v_found then
        return public.sync_dropped_response(p_entity_type, p_entity_id);
    end if;
    if v_deleted_at is not null then
        return public.sync_entity_response(
            p_owner_id, p_entity_type, p_entity_id, 'idempotent'
        );
    end if;

    v_deleted_at_now := now();
    v_revision := public.sync_next_revision(p_owner_id, p_entity_type);

    if p_entity_type = 'bundle' then
        update public.bundles
        set deleted_at = v_deleted_at_now, server_revision = v_revision
        where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;

        for v_child in
            select collection.id
            from public.collections as collection
            where collection.bundle_id = p_entity_id
              and collection.owner_id = p_owner_id
              and collection.deleted_at is null
            order by collection.id
        loop
            v_revision := public.sync_next_revision(p_owner_id, 'collection');
            update public.collections
            set bundle_id = null,
                bundle_position = null,
                server_revision = v_revision
            where id = v_child.id
              and owner_id = p_owner_id
              and deleted_at is null;
        end loop;

    elsif p_entity_type = 'collection' then
        update public.collections
        set deleted_at = v_deleted_at_now, server_revision = v_revision
        where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;

        for v_child in
            select column_definition.id
            from public.columns as column_definition
            where column_definition.collection_id = p_entity_id
              and column_definition.owner_id = p_owner_id
              and column_definition.deleted_at is null
            order by column_definition.id
        loop
            v_revision := public.sync_next_revision(p_owner_id, 'column');
            update public.columns
            set deleted_at = v_deleted_at_now, server_revision = v_revision
            where id = v_child.id
              and owner_id = p_owner_id
              and deleted_at is null;
        end loop;

        for v_child in
            select entry.id
            from public.entries as entry
            where entry.collection_id = p_entity_id
              and entry.owner_id = p_owner_id
              and entry.deleted_at is null
            order by entry.id
        loop
            v_revision := public.sync_next_revision(p_owner_id, 'entry');
            update public.entries
            set deleted_at = v_deleted_at_now, server_revision = v_revision
            where id = v_child.id
              and owner_id = p_owner_id
              and deleted_at is null;
        end loop;

        for v_child in
            select cell.id
            from public.entry_values as cell
            where cell.collection_id = p_entity_id
              and cell.owner_id = p_owner_id
              and cell.deleted_at is null
            order by cell.id
        loop
            v_revision := public.sync_next_revision(p_owner_id, 'entry_value');
            update public.entry_values
            set deleted_at = v_deleted_at_now, server_revision = v_revision
            where id = v_child.id
              and owner_id = p_owner_id
              and deleted_at is null;
        end loop;

    elsif p_entity_type = 'column' then
        update public.columns
        set deleted_at = v_deleted_at_now, server_revision = v_revision
        where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;

        for v_child in
            select cell.id
            from public.entry_values as cell
            where cell.column_id = p_entity_id
              and cell.owner_id = p_owner_id
              and cell.deleted_at is null
            order by cell.id
        loop
            v_revision := public.sync_next_revision(p_owner_id, 'entry_value');
            update public.entry_values
            set deleted_at = v_deleted_at_now, server_revision = v_revision
            where id = v_child.id
              and owner_id = p_owner_id
              and deleted_at is null;
        end loop;

    elsif p_entity_type = 'entry' then
        update public.entries
        set deleted_at = v_deleted_at_now, server_revision = v_revision
        where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;

        for v_child in
            select cell.id
            from public.entry_values as cell
            where cell.entry_id = p_entity_id
              and cell.owner_id = p_owner_id
              and cell.deleted_at is null
            order by cell.id
        loop
            v_revision := public.sync_next_revision(p_owner_id, 'entry_value');
            update public.entry_values
            set deleted_at = v_deleted_at_now, server_revision = v_revision
            where id = v_child.id
              and owner_id = p_owner_id
              and deleted_at is null;
        end loop;

    elsif p_entity_type = 'entry_value' then
        update public.entry_values
        set deleted_at = v_deleted_at_now, server_revision = v_revision
        where id = p_entity_id and owner_id = p_owner_id and deleted_at is null;

    elsif p_entity_type = 'profile' then
        update public.profiles
        set deleted_at = v_deleted_at_now, server_revision = v_revision
        where id = p_entity_id and id = p_owner_id and deleted_at is null;
    end if;

    perform public.sync_record_operation(
        p_owner_id, p_entity_type, p_operation_id, v_payload_hash, p_entity_id
    );

    return public.sync_entity_response(p_owner_id, p_entity_type, p_entity_id, 'deleted');
end;
$$;

revoke execute on function public.sync_delete_entity(uuid, text, uuid, uuid)
    from public, anon;
grant execute on function public.sync_delete_entity(uuid, text, uuid, uuid)
    to authenticated;
