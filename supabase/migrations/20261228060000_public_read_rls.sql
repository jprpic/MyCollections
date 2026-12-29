-- Public read-only sharing: any authenticated user may select live public bundles,
-- live public collections, and the live columns, entries, and cell values of live
-- public collections. Owner select policies remain in place (permissive OR).
-- The anonymous role keeps no select grant on any user data table and no write
-- grants or write policies exist (all writes stay in the owner-checked sync RPCs).

create policy bundles_public_select
on public.bundles
for select
to authenticated
using (visibility = 'public' and deleted_at is null);

create policy collections_public_select
on public.collections
for select
to authenticated
using (visibility = 'public' and deleted_at is null);

create policy columns_public_select
on public.columns
for select
to authenticated
using (
    deleted_at is null
    and exists (
        select 1
        from public.collections as c
        where c.id = columns.collection_id
          and c.visibility = 'public'
          and c.deleted_at is null
    )
);

create policy entries_public_select
on public.entries
for select
to authenticated
using (
    deleted_at is null
    and exists (
        select 1
        from public.collections as c
        where c.id = entries.collection_id
          and c.visibility = 'public'
          and c.deleted_at is null
    )
);

create policy entry_values_public_select
on public.entry_values
for select
to authenticated
using (
    deleted_at is null
    and exists (
        select 1
        from public.collections as c
        where c.id = entry_values.collection_id
          and c.visibility = 'public'
          and c.deleted_at is null
    )
);
