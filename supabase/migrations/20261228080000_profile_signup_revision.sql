-- Every synced row must be reachable by a delta pull. The sign-up trigger
-- created profiles at server_revision 0 in a stream whose high-water mark was
-- still 0, so a first delta pull from cursor 0 never delivered the profile and
-- the own profile page stayed unavailable. Give sign-up profiles the first
-- profile-stream revision (and the owner's stream rows), then backfill profiles
-- created before this fix.

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_revision bigint;
begin
    insert into public.sync_streams (owner_id, entity_type)
    values
        (new.id, 'bundle'),
        (new.id, 'collection'),
        (new.id, 'column'),
        (new.id, 'entry'),
        (new.id, 'entry_value'),
        (new.id, 'profile')
    on conflict (owner_id, entity_type) do nothing;

    v_revision := public.sync_next_revision(new.id, 'profile');

    insert into public.profiles (id, display_name, server_revision)
    values (
        new.id,
        coalesce(
            nullif(btrim(new.raw_user_meta_data ->> 'given_name'), ''),
            'Collector ' || right(replace(new.id::text, '-', ''), 8)
        ),
        v_revision
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

revoke all on function public.handle_new_user_profile() from public, anon, authenticated;

with bumped as (
    update public.profiles
    set server_revision = 1
    where server_revision = 0
    returning id
)
insert into public.sync_streams (owner_id, entity_type, high_water_revision)
select bumped.id, 'profile', 1
from bumped
on conflict (owner_id, entity_type) do update
set high_water_revision = greatest(sync_streams.high_water_revision, 1);
