create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    display_name text not null check (btrim(display_name) <> ''),
    created_at timestamptz not null default now()
);

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
    insert into public.profiles (id, display_name)
    values (
        new.id,
        coalesce(
            nullif(btrim(new.raw_user_meta_data ->> 'given_name'), ''),
            'Collector ' || right(replace(new.id::text, '-', ''), 8)
        )
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

revoke all on function public.handle_new_user_profile() from public, anon, authenticated;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user_profile();

alter table public.profiles enable row level security;

revoke all on table public.profiles from anon, authenticated;
grant select, update on table public.profiles to authenticated;

create policy profiles_authenticated_select
on public.profiles
for select
to authenticated
using (true);

create policy profiles_owner_update
on public.profiles
for update
to authenticated
using (id = auth.uid())
with check (id = auth.uid());
