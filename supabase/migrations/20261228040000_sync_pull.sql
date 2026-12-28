create or replace function public.sync_pull_rows(
    p_owner_id uuid,
    p_entity_type text,
    p_after_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_entities jsonb := '[]'::jsonb;
begin
    if p_after_revision is null then
        -- Snapshot: live rows only, ordered by id.
        if p_entity_type = 'bundle' then
            select coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'entity_type', 'bundle',
                        'entity_id', bundle.id,
                        'server_revision', bundle.server_revision,
                        'deleted_at', null::timestamptz,
                        'fields', jsonb_build_object(
                            'name', bundle.name,
                            'description', bundle.description,
                            'visibility', bundle.visibility,
                            'createdAt', bundle.created_at
                        )
                    )
                    order by bundle.id
                ),
                '[]'::jsonb
            )
            into v_entities
            from public.bundles as bundle
            where bundle.owner_id = p_owner_id
              and bundle.deleted_at is null;

        elsif p_entity_type = 'collection' then
            select coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'entity_type', 'collection',
                        'entity_id', collection.id,
                        'server_revision', collection.server_revision,
                        'deleted_at', null::timestamptz,
                        'fields', jsonb_build_object(
                            'name', collection.name,
                            'description', collection.description,
                            'visibility', collection.visibility,
                            'bundleId', collection.bundle_id,
                            'bundlePosition', collection.bundle_position,
                            'createdAt', collection.created_at
                        )
                    )
                    order by collection.id
                ),
                '[]'::jsonb
            )
            into v_entities
            from public.collections as collection
            where collection.owner_id = p_owner_id
              and collection.deleted_at is null;

        elsif p_entity_type = 'column' then
            select coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'entity_type', 'column',
                        'entity_id', column_definition.id,
                        'server_revision', column_definition.server_revision,
                        'deleted_at', null::timestamptz,
                        'fields', jsonb_build_object(
                            'collectionId', column_definition.collection_id,
                            'label', column_definition.label,
                            'dataType', column_definition.data_type,
                            'position', column_definition.position,
                            'enumValues', column_definition.enum_values,
                            'createdAt', column_definition.created_at
                        )
                    )
                    order by column_definition.id
                ),
                '[]'::jsonb
            )
            into v_entities
            from public.columns as column_definition
            where column_definition.owner_id = p_owner_id
              and column_definition.deleted_at is null;

        elsif p_entity_type = 'entry' then
            select coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'entity_type', 'entry',
                        'entity_id', entry.id,
                        'server_revision', entry.server_revision,
                        'deleted_at', null::timestamptz,
                        'fields', jsonb_build_object(
                            'collectionId', entry.collection_id,
                            'createdAt', entry.created_at
                        )
                    )
                    order by entry.id
                ),
                '[]'::jsonb
            )
            into v_entities
            from public.entries as entry
            where entry.owner_id = p_owner_id
              and entry.deleted_at is null;

        elsif p_entity_type = 'entry_value' then
            select coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'entity_type', 'entry_value',
                        'entity_id', cell.id,
                        'server_revision', cell.server_revision,
                        'deleted_at', null::timestamptz,
                        'fields', jsonb_build_object(
                            'collectionId', cell.collection_id,
                            'entryId', cell.entry_id,
                            'columnId', cell.column_id,
                            'value', cell.value
                        )
                    )
                    order by cell.id
                ),
                '[]'::jsonb
            )
            into v_entities
            from public.entry_values as cell
            where cell.owner_id = p_owner_id
              and cell.deleted_at is null;

        elsif p_entity_type = 'profile' then
            select coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'entity_type', 'profile',
                        'entity_id', profile.id,
                        'server_revision', profile.server_revision,
                        'deleted_at', null::timestamptz,
                        'fields', jsonb_build_object(
                            'displayName', profile.display_name
                        )
                    )
                    order by profile.id
                ),
                '[]'::jsonb
            )
            into v_entities
            from public.profiles as profile
            where profile.id = p_owner_id
              and profile.deleted_at is null;
        end if;
        return v_entities;
    end if;

    -- Delta: rows above the cursor, ordered by revision then id, tombstones included.
    if p_entity_type = 'bundle' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'bundle',
                    'entity_id', bundle.id,
                    'server_revision', bundle.server_revision,
                    'deleted_at', bundle.deleted_at,
                    'fields', case
                        when bundle.deleted_at is null then jsonb_build_object(
                            'name', bundle.name,
                            'description', bundle.description,
                            'visibility', bundle.visibility,
                            'createdAt', bundle.created_at
                        )
                        else null::jsonb
                    end
                )
                order by bundle.server_revision, bundle.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.bundles as bundle
        where bundle.owner_id = p_owner_id
          and bundle.server_revision > p_after_revision;

    elsif p_entity_type = 'collection' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'collection',
                    'entity_id', collection.id,
                    'server_revision', collection.server_revision,
                    'deleted_at', collection.deleted_at,
                    'fields', case
                        when collection.deleted_at is null then jsonb_build_object(
                            'name', collection.name,
                            'description', collection.description,
                            'visibility', collection.visibility,
                            'bundleId', collection.bundle_id,
                            'bundlePosition', collection.bundle_position,
                            'createdAt', collection.created_at
                        )
                        else null::jsonb
                    end
                )
                order by collection.server_revision, collection.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.collections as collection
        where collection.owner_id = p_owner_id
          and collection.server_revision > p_after_revision;

    elsif p_entity_type = 'column' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'column',
                    'entity_id', column_definition.id,
                    'server_revision', column_definition.server_revision,
                    'deleted_at', column_definition.deleted_at,
                    'fields', case
                        when column_definition.deleted_at is null then jsonb_build_object(
                            'collectionId', column_definition.collection_id,
                            'label', column_definition.label,
                            'dataType', column_definition.data_type,
                            'position', column_definition.position,
                            'enumValues', column_definition.enum_values,
                            'createdAt', column_definition.created_at
                        )
                        else null::jsonb
                    end
                )
                order by column_definition.server_revision, column_definition.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.columns as column_definition
        where column_definition.owner_id = p_owner_id
          and column_definition.server_revision > p_after_revision;

    elsif p_entity_type = 'entry' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'entry',
                    'entity_id', entry.id,
                    'server_revision', entry.server_revision,
                    'deleted_at', entry.deleted_at,
                    'fields', case
                        when entry.deleted_at is null then jsonb_build_object(
                            'collectionId', entry.collection_id,
                            'createdAt', entry.created_at
                        )
                        else null::jsonb
                    end
                )
                order by entry.server_revision, entry.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.entries as entry
        where entry.owner_id = p_owner_id
          and entry.server_revision > p_after_revision;

    elsif p_entity_type = 'entry_value' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'entry_value',
                    'entity_id', cell.id,
                    'server_revision', cell.server_revision,
                    'deleted_at', cell.deleted_at,
                    'fields', case
                        when cell.deleted_at is null then jsonb_build_object(
                            'collectionId', cell.collection_id,
                            'entryId', cell.entry_id,
                            'columnId', cell.column_id,
                            'value', cell.value
                        )
                        else null::jsonb
                    end
                )
                order by cell.server_revision, cell.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.entry_values as cell
        where cell.owner_id = p_owner_id
          and cell.server_revision > p_after_revision;

    elsif p_entity_type = 'profile' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'profile',
                    'entity_id', profile.id,
                    'server_revision', profile.server_revision,
                    'deleted_at', profile.deleted_at,
                    'fields', case
                        when profile.deleted_at is null then jsonb_build_object(
                            'displayName', profile.display_name
                        )
                        else null::jsonb
                    end
                )
                order by profile.server_revision, profile.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.profiles as profile
        where profile.id = p_owner_id
          and profile.server_revision > p_after_revision;
    end if;

    return v_entities;
end;
$$;

revoke execute on function public.sync_pull_rows(uuid, text, bigint)
    from public, anon, authenticated;

create or replace function public.sync_pull_delta(
    p_owner_id uuid,
    p_entity_type text,
    p_after_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_high_water bigint;
    v_minimum_valid bigint;
begin
    perform public.sync_require_owner(p_owner_id);

    if p_entity_type is null or p_entity_type not in
        ('bundle', 'collection', 'column', 'entry', 'entry_value', 'profile') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_after_revision is null or p_after_revision < 0 then
        raise exception 'invalid revision cursor' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_owner_id::text || ':' || p_entity_type, 0)
    );

    select stream.high_water_revision, stream.minimum_valid_revision
    into v_high_water, v_minimum_valid
    from public.sync_streams as stream
    where stream.owner_id = p_owner_id
      and stream.entity_type = p_entity_type
    for update;

    if v_high_water is null then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;

    if p_after_revision < v_minimum_valid or p_after_revision > v_high_water then
        return jsonb_build_object(
            'status', 'cursor_expired',
            'entity_type', p_entity_type,
            'entities', '[]'::jsonb,
            'high_water_revision', v_high_water
        );
    end if;

    return jsonb_build_object(
        'status', 'ok',
        'entity_type', p_entity_type,
        'entities', public.sync_pull_rows(p_owner_id, p_entity_type, p_after_revision),
        'high_water_revision', v_high_water
    );
end;
$$;

revoke execute on function public.sync_pull_delta(uuid, text, bigint)
    from public, anon;
grant execute on function public.sync_pull_delta(uuid, text, bigint)
    to authenticated;

create or replace function public.sync_pull_snapshot(
    p_owner_id uuid,
    p_entity_type text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_high_water bigint;
begin
    perform public.sync_require_owner(p_owner_id);

    if p_entity_type is null or p_entity_type not in
        ('bundle', 'collection', 'column', 'entry', 'entry_value', 'profile') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_owner_id::text || ':' || p_entity_type, 0)
    );

    select stream.high_water_revision
    into v_high_water
    from public.sync_streams as stream
    where stream.owner_id = p_owner_id
      and stream.entity_type = p_entity_type
    for update;

    if v_high_water is null then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;

    return jsonb_build_object(
        'status', 'ok',
        'entity_type', p_entity_type,
        'entities', public.sync_pull_rows(p_owner_id, p_entity_type, null::bigint),
        'high_water_revision', v_high_water
    );
end;
$$;

revoke execute on function public.sync_pull_snapshot(uuid, text)
    from public, anon;
grant execute on function public.sync_pull_snapshot(uuid, text)
    to authenticated;
