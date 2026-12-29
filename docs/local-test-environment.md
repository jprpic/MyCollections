# Local Test Environment

## Prerequisites

- Docker Desktop installed and running
- Node.js and npm (the repository's existing ClientApp prerequisite; `npx` downloads the Supabase CLI when needed)
- Local port `4200` available for the Angular app

On Windows, install Docker Desktop with:

```powershell
winget install --id Docker.DockerDesktop --exact
```

Docker Desktop uses WSL 2. If prompted, enable the Windows **Virtual Machine Platform** feature from an administrator PowerShell, install or update WSL with `wsl --update`, and restart Windows.

## Start and reset

From the `MyCollections` repository root:

```bash
npx --yes supabase start
npx --yes supabase db reset
npx --yes supabase test db
```

Stop the local services with:

```bash
npx --yes supabase stop
```

`npx --yes supabase db reset` is the repeatable starting point. It applies every migration and then runs `supabase/seed.sql`. Reset failures return an unsuccessful CLI command and database error. Finish the database test suite before starting browser verification, and reset again before a clean smoke run.

Start the development app from `ClientApp`:

```bash
npm start
```

The development build connects to the local Supabase stack at `http://127.0.0.1:54321`.

## Local credentials

These accounts exist only in the local Supabase stack:

| Role | Email | Password | Generated display name | User id |
| --- | --- | --- | --- | --- |
| Owner | `collector@mycollections.test` | `LocalCollector123!` | `Collector 00000001` | `50000000-0000-0000-0000-000000000001` |
| Reader | `reader@mycollections.test` | `LocalReader123!` | `Collector 00000002` | `50000000-0000-0000-0000-000000000002` |

Public sign-up is disabled for local Auth. Both credentials use the local-only email/password provider.

The local stack has no Google provider. Anything that needs an account (making a collection or bundle public, opening a share link, viewing a profile, refreshing data) shows an inline local email/password form instead of redirecting to Google, and continues the action after sign-in. The hosted build keeps Google-only sign-in; it swaps in an inert version of that form.

## Seeded limits

The four caps are seeded by the `app_limits` migration and read from that table by both the database and the client:

| Key | Value | Meaning |
| --- | --- | --- |
| `max_entries_per_collection` | `10000` | Entries per collection |
| `max_columns_per_collection` | `10` | Columns per collection |
| `max_collections_per_bundle` | `10` | Collections per bundle |
| `max_bundles_per_user` | `10` | Bundles per user |

The numbers live only in `app_limits`; no check constraint or client constant repeats them. To exercise a limit message without code changes, lower a cap temporarily and reload the app so the client reads the new value:

```bash
npx --yes supabase db query "update public.app_limits set value = 2 where key = 'max_columns_per_collection';"
```

Blocked actions change nothing and show a message naming the limit, for example `A collection can have at most 2 columns.` Restore the seeded values with:

```bash
npx --yes supabase db reset
```

## Seeded data

The reset creates the two Auth users above and gives their profiles the generated display names. All fixture data is owned by the collector; the reader has no seeded data.

| Kind | Id | Name | Visibility | Membership / content |
| --- | --- | --- | --- | --- |
| Bundle | `a0000000-0000-0000-0000-000000000001` | Local Showcase | public | 2 members: Shared Wishlist (position 1, public), Secret Wishlist (position 2, private) |
| Bundle | `a0000000-0000-0000-0000-000000000002` | Private Shelf | private | 1 member: Private Notes (position 1, private) |
| Bundle | `a0000000-0000-0000-0000-000000000003` | Removed Bundle | public, tombstoned | no members |
| Collection | `b0000000-0000-0000-0000-000000000001` | Shared Vinyls | public, standalone | Name (text), Artist (text), Condition (enum: M, NM, VG+, VG, G+, G, F, P), Year (number), Notes (text); 3 entries |
| Collection | `b0000000-0000-0000-0000-000000000002` | Shared Wishlist | public, in Local Showcase position 1 | Name (text), Priority (enum: High, Medium, Low); 2 entries |
| Collection | `b0000000-0000-0000-0000-000000000003` | Secret Wishlist | private, in Local Showcase position 2 | Name (text); 1 entry |
| Collection | `b0000000-0000-0000-0000-000000000004` | Private Notes | private, in Private Shelf position 1 | Name (text); 1 entry |
| Collection | `b0000000-0000-0000-0000-000000000005` | Removed Public List | public, tombstoned | no children |

Fixture details:

- Shared Vinyls entries: *Kind of Blue* / Miles Davis / VG+ / 1959 / "Classic pressing"; *Abbey Road* / The Beatles / M / 1969 / "Original pressing"; *Discovery* / Daft Punk / VG / 2001 / (empty Notes).
- Shared Wishlist entries: *Wish You Were Here* (High); *Blue Train* (Medium).
- Secret Wishlist entry: *Hidden Grail*. Private Notes entry: *Do not share*.
- Condition enum ids are `m`, `nm`, `vgp`, `vg`, `gp`, `g`, `f`, `p`. Priority enum ids are `high`, `medium`, `low`.
- Seeded cells use the client's deterministic cell id (UUIDv5 of `(entryId, columnId)`), so they behave like cells created in the app.
- The removed fixtures use fresh tombstones at reset and have no children.
- A collector who signs in and refreshes sees Local Showcase, Shared Vinyls, and Private Shelf on the home screen, newest first, plus `Collector 00000001` on the own profile page.

App-relative links for the reader and 404 walkthroughs (prefix with `http://127.0.0.1:4200`):

| Outcome for the reader | Link |
| --- | --- |
| Public standalone collection | `/c/b0000000-0000-0000-0000-000000000001` |
| Public bundle | `/b/a0000000-0000-0000-0000-000000000001` |
| Collector public profile | `/u/50000000-0000-0000-0000-000000000001` |
| Reader profile (nothing public) | `/u/50000000-0000-0000-0000-000000000002` |
| Private collection (404) | `/c/b0000000-0000-0000-0000-000000000004` |
| Private collection inside public bundle (404) | `/c/b0000000-0000-0000-0000-000000000003` |
| Private bundle (404) | `/b/a0000000-0000-0000-0000-000000000002` |
| Removed public collection (404) | `/c/b0000000-0000-0000-0000-000000000005` |
| Removed public bundle (404) | `/b/a0000000-0000-0000-0000-000000000003` |
| Nonexistent collection (404) | `/c/f0000000-0000-0000-0000-000000000001` |
| Nonexistent bundle (404) | `/b/f0000000-0000-0000-0000-000000000002` |
| Nonexistent profile (404) | `/u/f0000000-0000-0000-0000-000000000003` |

## Password smoke check

After `npx --yes supabase start`, obtain the local Auth URL and publishable key from `npx --yes supabase status`. Use the local Auth endpoint with the password grant for both accounts:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "<local-auth-url>/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = "<local-publishable-key>" } `
  -ContentType "application/json" `
  -Body '{"email":"collector@mycollections.test","password":"LocalCollector123!"}'

Invoke-RestMethod -Method Post `
  -Uri "<local-auth-url>/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = "<local-publishable-key>" } `
  -ContentType "application/json" `
  -Body '{"email":"reader@mycollections.test","password":"LocalReader123!"}'
```

Both requests should return a distinct user ID and a real access token. The local publishable key is public configuration included only in the Angular development build. Never add the local service-role key or any Supabase secret key to browser source or documentation.

## Browser smoke walkthrough

The reset replaces disposable local data. Use two browser profiles (or two browsers) for the two-device checks: one signed in as the collector, the other as the reader. Each feature below can be exercised on a fresh profile; reset and restart the stack before a clean full pass.

### 1. Guest usage past the sign-in gate

1. Open `http://127.0.0.1:4200` in a fresh browser profile while signed out. Confirm **My collections** opens immediately on the empty state: **No collections yet** and the instruction to choose **Create new...**.
2. Choose **Create new...** → **Collection**, enter a name and optional description, keep **Start from** on **Empty**, and choose **Create**. Confirm the collection opens with its name, description, an empty table on a wide window or empty cards on a phone, and the **Add entry** action. Add one entry and confirm it appears immediately.
3. While still signed out, open a share link, for example `http://127.0.0.1:4200/c/b0000000-0000-0000-0000-000000000001`. Confirm the **Sign in required** dialog names the action: **Sign in to view this shared collection.** The dialog shows the local Email/Password form and **Cancel**, not Google.
4. Choose **Cancel**. Confirm the dialog closes and the app stays on the share route with the signed-out notice **Sign in to view this shared collection.** and its **Sign in** button. Return to the home screen and confirm the guest collection is still there.
5. Open the share link again, enter `reader@mycollections.test` / `LocalReader123!` in the dialog and choose **Sign in**. Confirm sign-in completes, the guest collection is claimed into the reader account, the seeded collector data arrives in the background, and the share link opens read-only as the signed-in reader.

### 2. Building a collection with every column type

1. In a fresh profile or as a guest, choose **Create new...** → **Collection**, name it `Every type`, and choose **Create**. Confirm it starts with the single **Name** text column.
2. Open **Edit collection** and add columns with **Add column** for each type: text, number, decimal, date, bool, and enum. For the enum column, use the values editor to add values, rename one in place, reorder with the up/down arrows, and delete one: the delete confirmation states how many entries use the value and offers **Keep value** / **Delete value**. Save the column.
3. Open **Add entry**. Confirm the row form (sheet on a phone, modal on a wide window) shows every column in column order with the right input: text input, whole-number input, decimal input, calendar date input, checkbox, and enum select with a blank choice followed by the values in order.
4. Try invalid values before saving: a fraction in the number column shows **Enter a whole number.**; seven decimal places or non-numeric text in the decimal column shows **Enter a number with up to 6 decimal places.**; an invalid date shows **Enter a valid date (YYYY-MM-DD).** Confirm nothing is saved while an inline error is shown.
5. Save an entry with some cells blank. Blanks are accepted and render empty. Open **Add entry** again and try to save with every cell empty: confirm the quiet message **Add at least one value to save this entry.** and that no row is added.
6. Tap a row or card to reopen the row form pre-filled, change one cell, and save. Confirm only the changed cell is updated. Open the row form and delete the entry behind the **Delete this entry? Its values will be removed.** confirmation with **Keep entry** / **Delete entry**.
7. Switch the collection to a phone-width window. Confirm the same entries render as cards headed by the first column's value with the remaining non-empty values as label/value lines, and tapping a card opens the same row form.
8. Sort and filter: click a column header to sort ascending, click again for descending, click another header to start ascending there; confirm the header exposes its sort state and an arrow. Use a text header's filter box (case-insensitive starts-with) and an enum header's **Filter** multi-select. Confirm active filters appear as chips with clear actions, filters on two columns combine with AND, and a filter that hides every entry shows **No entries match these filters.** Leave and reopen the collection and confirm sort/filter reset to the first column ascending with no filters.

### 3. Editing the definition

1. Open **Edit collection** on a collection. Confirm it shows the name, description, visibility, and the ordered column list with each column's label, type, order number from 1, up/down arrows, and delete.
2. Rename the collection and change its description, then choose **Save details** and confirm the collection view updates.
3. Tap a column row. Confirm the column form opens with **Edit column**, the type shown read-only with the delete-and-re-add hint, and the back arrow returns to the column list. On an enum column confirm the values editor still reorders and renames values.
4. Reorder columns with the arrows and confirm the order numbers rewrite as 1..n. Delete a column with **Delete** and confirm the **Delete column "..."? Its values will be removed.** confirmation with **Keep column** / **Delete column**. On a collection with one column left confirm no delete action is offered for the last column.
5. As a guest, set visibility to **Public** and choose **Save details**. Confirm the sign-in gate names the action (**Sign in to make this collection public.**). Cancel and confirm the collection stays private; repeat and sign in to continue.
6. On a public collection confirm the **Share link** panel shows the `/c/<id>` URL and **Copy link** changes to **Copied**.
7. Choose **Delete collection**, confirm the warning **Delete this collection? Its entries and columns will be deleted too.** and **Keep collection** / **Delete collection**. Deleting returns to **My collections**.

### 4. Bundle tabs

1. Choose **Create new...** → **Bundle**, enter a name and optional description, and create it. Confirm the bundle view opens at `/bundles/<id>` with the empty message directing you to **Bundle settings**.
2. Open **Bundle settings**. Edit the name and description and choose **Save details**. Use **Add collection** → **New collection** to create one collection, then **Add collection** → **Choose existing** to add a standalone collection. Confirm both become tabs in addition order.
3. Confirm the first tab uses the short route `/bundles/<id>`, switching to another tab puts its collection id in the address, and reloading keeps the active tab. Open an unknown tab id, for example `/bundles/<id>/collections/00000000-0000-0000-0000-000000000000`, and confirm it falls back to the first tab.
4. Open a bundled collection through `/collections/<collectionId>` and confirm it redirects to its bundle route with that tab active.
5. Apply a sort/filter on one tab, switch tabs, and confirm the sort/filter resets. Return to the changed tab and confirm it opens with the default sort and no filters.
6. In **Bundle settings** remove a member with **Remove**; confirm it becomes standalone on the home screen and its tab disappears. Confirm **Add collection** no longer offers a collection that is already in the bundle.
7. Choose **Delete bundle**, confirm the warning **Delete this bundle? Its collections will stay as standalone collections.** and **Keep bundle** / **Delete bundle**. Deleting returns home with the bundle's collections still present as standalone collections.

### 5. PDF export

1. Open a collection with entries and apply a non-default sort and a filter. Choose **Export**. Confirm the column-selection modal opens with every column checked, All/None controls, and **Export PDF**. Uncheck a column and confirm the unchecked column is omitted from the downloaded PDF. Confirm **Export PDF** is disabled when no column is selected.
2. With at least one column checked, choose **Export PDF**. Confirm the modal shows **Preparing export… x of y rows** and then **Creating PDF…**, downloads `<collection name>_<yyyy-mm-dd>.pdf`, and closes. Open the file and confirm it includes every entry regardless of the active filter, uses the active (or default) sort, and shows the collection name and description at the top.
3. Open a bundle, choose **Export**, and confirm the modal lists one section per member collection in tab order, including private members. Uncheck every column in one section and confirm it shows **Not included** and is left out of the downloaded PDF. Export and confirm the PDF heads with the bundle name, has a section per included collection in tab order, and has a page break between sections.
4. Confirm **Cancel**, **Escape**, and the close button dismiss the modal without downloading anything; while a PDF is being generated they do nothing. Reader views still offer no **Export**.

### 6. Share link opened as a second signed-in user

1. In the second browser profile (signed out), open `http://127.0.0.1:4200/c/b0000000-0000-0000-0000-000000000001`. Confirm the sign-in gate names the action, sign in as `reader@mycollections.test` with `LocalReader123!`, and confirm you land on the requested share link after signing in.
2. Confirm the reader view shows **Shared Vinyls**, its description, and **by Collector 00000001** linking to the owner's profile. It shows the three seeded entries with enum labels (not ids), supports the reader's own sort and filter, and offers no **Add entry**, **Edit collection**, **Export**, or row form; clicking a row does nothing.
3. Open `http://127.0.0.1:4200/b/a0000000-0000-0000-0000-000000000001`. Confirm the bundle shows **Local Showcase**, its description, **by Collector 00000001**, and tabs for only its public member: **Shared Wishlist**. **Secret Wishlist** is neither readable nor shown as a locked tab.
4. Switch tabs, reload, and confirm the active tab stays in the address. Open `/b/a0000000-0000-0000-0000-000000000001/collections/b0000000-0000-0000-0000-000000000003` (the private member) and confirm it falls back to the first public tab. Apply sort/filter, switch tabs, and confirm it resets.
5. Follow the owner name link to `/u/50000000-0000-0000-0000-000000000001`. Confirm the profile shows **Collector 00000001** plus **Shared Vinyls** and **Local Showcase** newest first, with private and removed items absent.
6. Open `/u/50000000-0000-0000-0000-000000000002` and confirm it shows **Collector 00000002** and **Nothing shared publicly yet.** (assuming the reader has not made anything public).

### 7. Profiles

1. In the collector profile, open the menu and choose **Profile**. Confirm `/profile` shows **Your profile**, the display name `Collector 00000001`, a **Save** button, and **View public profile** linking to `/u/50000000-0000-0000-0000-000000000001`.
2. Change the display name to a new value and choose **Save**. Confirm **Display name saved.** appears. Open the public profile link and confirm the new name is shown; wait for the menu sync state to read **All changes saved**, then reload the reader's shared collection or bundle view and confirm the owner name is updated there too.
3. As the reader, open `/profile` from the menu and confirm the reader's own display name and public profile link work, and `/u/50000000-0000-0000-0000-000000000002` shows the reader's public profile.
4. While signed out in a fresh profile, open `/profile` or `/u/50000000-0000-0000-0000-000000000001` and confirm the sign-in gate names **view your profile** / **view this profile** and continues to the profile after local sign-in.

### 8. 404 for private and removed items

1. Signed in as the reader, open each of the private, removed, and nonexistent links from the Seeded data table:
   - private: `/c/b0000000-0000-0000-0000-000000000004`, `/c/b0000000-0000-0000-0000-000000000003`, `/b/a0000000-0000-0000-0000-000000000002`
   - removed: `/c/b0000000-0000-0000-0000-000000000005`, `/b/a0000000-0000-0000-0000-000000000003`
   - nonexistent: `/c/f0000000-0000-0000-0000-000000000001`, `/b/f0000000-0000-0000-0000-000000000002`, `/u/f0000000-0000-0000-0000-000000000003`
2. Confirm every one renders the same plain **Not found** page with **This page doesn't exist or is no longer available.** and **Back to My collections**, and that no private name, description, or entry leaks.

### 9. Guest claim

1. In a fresh signed-out profile, create a guest collection with at least one entry, and optionally a guest bundle with a member collection. Confirm all of it appears on the home screen.
2. Sign in through the menu as `collector@mycollections.test` with `LocalCollector123!`. Confirm the guest collection (and bundle, if created) is claimed into the collector account, appears on the home screen alongside the seeded **Local Showcase**, **Shared Vinyls**, and **Private Shelf** with its entries intact, and that the seeded collector data arrives after refresh. Confirm the collector profile shows `Collector 00000001`.
3. Sign out. Confirm the app returns to the guest scope with an empty home screen and none of the collector's seeded or claimed items visible.
4. Sign back in as the collector and confirm the account's local data returns, including the claimed guest items and seeded fixtures.

### 10. Refresh data catching up a second device

1. Sign in as the collector on two browser profiles (Device A and Device B), or reset/start a second browser session. Wait for the automatic refresh after sign-in and confirm both devices show the seeded home items and the menu's sync status reads **All changes saved**. Confirm **Refresh data** and **Reload app** are separate menu actions.
2. On Device A open **Shared Vinyls** and add an entry (or edit an existing one). Wait for Device A's menu status to return to **All changes saved**.
3. On Device B open the same collection, apply a non-default sort and a filter, and open **Add entry** with a draft typed into a field without saving. Note the collection's current entries and keep the draft open. On Device A also create a new collection or bundle so the home list changes.
4. On Device B choose **Refresh data** from the menu. Confirm the open collection updates in place with the new entry from Device A without navigating, reloading, showing a loading flash, or losing the sort/filter, filter chips, or the open row form draft. Close the draft. Navigate to the home screen (or have it open in another tab) and confirm **Refresh data** adds Device A's new collection/bundle in place.
5. On Device B as a guest (sign out), open the menu and confirm the status reads **Saved on this device only**. Choose **Refresh data**: confirm the sign-in gate names **Refresh data** with **Sign in** and **Cancel**. Cancel and confirm nothing changes; choose **Refresh data** again, sign in, and confirm the refresh continues.
6. To see the collection-level unsynced marker, make a local edit on Device B while syncing cannot complete: stop the local stack (`npx --yes supabase stop`) or use the browser's offline mode. Make an entry change and confirm the collection shows **Not synced yet. Changes are saved on this device.** (or **Offline. Changes are saved on this device.** in confirmed offline mode) with a **Retry** action. Start the stack again (`npx --yes supabase start`), choose **Retry** (or **Refresh data**), and confirm the marker clears once the change is acknowledged and the menu returns to **All changes saved**.

## Production boundary

The password credentials and fixture ids in this guide are for local Docker data only. They must not be added to hosted Supabase or reused as production account credentials.

The production Angular build remains connected to hosted Supabase and Google-only for sign-in. It does not contain the local password form or the local fixture credentials. If a local action fails, stop and diagnose the local CLI or application output; do not switch the browser back to hosted Supabase.
