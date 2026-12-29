-- Retention for sync tombstones and create-operation receipts.
--
-- Every delete leaves a tombstone so an offline device can learn what was
-- removed, and every create/patch/delete leaves an idempotency receipt in
-- public.sync_create_operations. Neither table had a retention path. These two
-- service_role-only maintenance functions are opt-in and idempotent:
--
-- * sync_prune_tombstones removes expired tombstones for one entity type and,
--   for owners that actually lost rows, advances the affected stream minimum
--   valid revision to its high water so a stale cursor receives
--   cursor_expired and recovers through a snapshot.
-- * sync_prune_create_operations removes expired receipts for one entity type
--   and leaves sync_streams untouched: receipts never appear in delta or
--   snapshot output, so pruning them cannot invalidate a cursor.
--
-- See docs/operations/tombstone-pruning.md for the operator path.

create or replace function public.sync_prune_tombstones(
    p_entity_type text,
    p_retention interval
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_cutoff timestamptz;
    v_owners uuid[];
    v_owner_id uuid;
    v_purged bigint := 0;
    v_owner_purged bigint;
begin
    if p_entity_type is null or p_entity_type not in
        ('bundle', 'collection', 'column', 'entry', 'entry_value', 'profile') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_retention is null or p_retention < interval '0 seconds' then
        raise exception 'invalid retention interval' using errcode = 'P0001';
    end if;

    v_cutoff := now() - p_retention;

    -- Discover only owners with eligible tombstones for the requested type.
    if p_entity_type = 'bundle' then
        select coalesce(array_agg(distinct bundle.owner_id), array[]::uuid[])
        into v_owners
        from public.bundles as bundle
        where bundle.deleted_at is not null
          and bundle.deleted_at < v_cutoff;
    elsif p_entity_type = 'collection' then
        select coalesce(array_agg(distinct collection.owner_id), array[]::uuid[])
        into v_owners
        from public.collections as collection
        where collection.deleted_at is not null
          and collection.deleted_at < v_cutoff;
    elsif p_entity_type = 'column' then
        select coalesce(
            array_agg(distinct column_definition.owner_id), array[]::uuid[]
        )
        into v_owners
        from public.columns as column_definition
        where column_definition.deleted_at is not null
          and column_definition.deleted_at < v_cutoff;
    elsif p_entity_type = 'entry' then
        select coalesce(array_agg(distinct entry.owner_id), array[]::uuid[])
        into v_owners
        from public.entries as entry
        where entry.deleted_at is not null
          and entry.deleted_at < v_cutoff;
    elsif p_entity_type = 'entry_value' then
        select coalesce(array_agg(distinct cell.owner_id), array[]::uuid[])
        into v_owners
        from public.entry_values as cell
        where cell.deleted_at is not null
          and cell.deleted_at < v_cutoff;
    else
        select coalesce(array_agg(distinct profile.id), array[]::uuid[])
        into v_owners
        from public.profiles as profile
        where profile.deleted_at is not null
          and profile.deleted_at < v_cutoff;
    end if;

    foreach v_owner_id in array v_owners loop
        -- Match the sync RPC lock key exactly. Cascade child locks are taken
        -- before the parent delete, in a fixed order (collection -> column ->
        -- entry -> entry_value), so a concurrent child pull cannot read the
        -- post-cascade state with a still-valid cursor and concurrent prunes
        -- cannot deadlock.
        perform pg_advisory_xact_lock(
            hashtextextended(v_owner_id::text || ':' || p_entity_type, 0)
        );
        if p_entity_type = 'collection' then
            perform pg_advisory_xact_lock(
                hashtextextended(v_owner_id::text || ':column', 0)
            );
            perform pg_advisory_xact_lock(
                hashtextextended(v_owner_id::text || ':entry', 0)
            );
            perform pg_advisory_xact_lock(
                hashtextextended(v_owner_id::text || ':entry_value', 0)
            );
        elsif p_entity_type = 'column' or p_entity_type = 'entry' then
            perform pg_advisory_xact_lock(
                hashtextextended(v_owner_id::text || ':entry_value', 0)
            );
        end if;

        if p_entity_type = 'bundle' then
            -- A tombstoned collection can still reference a bundle with its
            -- bundle_position set. Clear the position first so the foreign
            -- key's "on delete set null" for bundle_id does not violate
            -- collections_bundle_position_without_bundle. Tombstones are not
            -- in delta fields or snapshots, so this has no observable effect.
            update public.collections as collection
            set bundle_position = null
            where collection.bundle_id in (
                select bundle.id
                from public.bundles as bundle
                where bundle.owner_id = v_owner_id
                  and bundle.deleted_at is not null
                  and bundle.deleted_at < v_cutoff
            );
            delete from public.bundles
            where owner_id = v_owner_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        elsif p_entity_type = 'collection' then
            delete from public.collections
            where owner_id = v_owner_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        elsif p_entity_type = 'column' then
            delete from public.columns
            where owner_id = v_owner_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        elsif p_entity_type = 'entry' then
            delete from public.entries
            where owner_id = v_owner_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        elsif p_entity_type = 'entry_value' then
            delete from public.entry_values
            where owner_id = v_owner_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        else
            delete from public.profiles
            where id = v_owner_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        end if;

        get diagnostics v_owner_purged = row_count;
        v_purged := v_purged + v_owner_purged;

        if v_owner_purged > 0 then
            -- Advance only this owner's affected streams, and only to their
            -- current high water. Revision numbering never changes.
            update public.sync_streams
            set minimum_valid_revision = high_water_revision
            where owner_id = v_owner_id
              and entity_type = p_entity_type;

            if p_entity_type = 'collection' then
                -- The cascade may have removed child tombstones even when no
                -- child tombstone was individually expired.
                update public.sync_streams
                set minimum_valid_revision = high_water_revision
                where owner_id = v_owner_id
                  and entity_type in ('column', 'entry', 'entry_value');
            elsif p_entity_type = 'column' or p_entity_type = 'entry' then
                update public.sync_streams
                set minimum_valid_revision = high_water_revision
                where owner_id = v_owner_id
                  and entity_type = 'entry_value';
            end if;
        end if;
    end loop;

    return v_purged;
end;
$$;

revoke execute on function public.sync_prune_tombstones(text, interval)
    from public, anon, authenticated;
grant execute on function public.sync_prune_tombstones(text, interval)
    to service_role;

create or replace function public.sync_prune_create_operations(
    p_entity_type text,
    p_retention interval
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_cutoff timestamptz;
    v_owners uuid[];
    v_owner_id uuid;
    v_purged bigint := 0;
    v_owner_purged bigint;
begin
    if p_entity_type is null or p_entity_type not in
        ('bundle', 'collection', 'column', 'entry', 'entry_value', 'profile') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_retention is null or p_retention < interval '0 seconds' then
        raise exception 'invalid retention interval' using errcode = 'P0001';
    end if;

    v_cutoff := now() - p_retention;

    select coalesce(array_agg(distinct operation.owner_id), array[]::uuid[])
    into v_owners
    from public.sync_create_operations as operation
    where operation.entity_type = p_entity_type
      and operation.created_at < v_cutoff;

    foreach v_owner_id in array v_owners loop
        -- Match the sync RPC lock key so a create cannot observe a receipt
        -- being removed underneath it in the same owner stream.
        perform pg_advisory_xact_lock(
            hashtextextended(v_owner_id::text || ':' || p_entity_type, 0)
        );

        delete from public.sync_create_operations
        where owner_id = v_owner_id
          and entity_type = p_entity_type
          and created_at < v_cutoff;
        get diagnostics v_owner_purged = row_count;
        v_purged := v_purged + v_owner_purged;
    end loop;

    return v_purged;
end;
$$;

revoke execute on function public.sync_prune_create_operations(text, interval)
    from public, anon, authenticated;
grant execute on function public.sync_prune_create_operations(text, interval)
    to service_role;
