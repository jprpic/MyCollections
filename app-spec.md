I want us to build an application MyCollections that would help people create and maintain lists of items in their collections.
The biggest priority is making a collection of vinyls possible for a user. Then for the way on how do I want us to achieve it, I was thinking of more universal approach, create any collection.

The highest priority is to keep the application as user friendly as possible. If users are boomers, they should intuitively be able to use the app.
Minimalistic and as much value from as little steps.
The owner/author is a creator of widget like apps - no bloat, focus on functionality and useability while keeping it simple and minimal.

## Collections

Collection should be created with only one column initially - name.
Then each new column should be added to the collection through an action.
A form for the column should appear prompting the user for the column label and column data type.
We should support data types:
- text
- number
- decimal
- enum
    - should be an editable array of values
    - each value has an internal id, a label and an order. The id is ours and never shown to the user. Order is shown to the user starting from 1 and it's what decides how items sort when sorting by that enum
    - enum values edit - labels are being edited in place, so items assigned a certain enum value keep that value, just the label representing it might be updated
    - the order of value in enums determines how the items would be sorted if sorted by that specific enum
- date
- bool (presented by a checkbox)

Collection definition editing resolved:
- the collection view screen stays clean, the definition (name, description, visibility, columns) is edited in a modal opened from an "Edit table" button
- the modal shows the columns as a list in their order, one row per column. Clicking a column opens its form: label, data type and, for enum, the values editor. An arrow goes back to the column list
- below the last column is an "Add column" button that opens the same form blank, the new column goes last
- reorder is up/down arrows on the list rows, not a typed order number. Less thinking, and no two columns end up with the same order by typo. Order is 1..n, first column is 1
- from that modal the user can add, rename, reorder and delete columns. The initial name column is not special - it can be renamed, reordered and deleted like any other
- deleting a column deletes its values
- deleting an enum value that entries still use asks for confirmation and shows how many entries are affected, then clears those cells. Not blocked, blocking is unfriendly
- column type can't be changed after creation, delete and re-add instead
- a collection keeps at least one column
- not sure this modal flow will feel right to a non technical user. We build it this way first, if it doesn't feel right then do a UI /prototype on it with a few structurally different variants

Created collection columns should be sortable out of the box. The functionality should follow standard approaches regarding ui/ux. Sortability is explained for enum columns. Enum columns should also support filter, since enum columns are based on deterministic values. Text columns support a startsWith filter too.

Sorting/filtering resolved:
- one sort column at a time, clicking the header toggles ascending/descending
- default sort is the first column by column order, ascending
- enum sorts by enum value order, bool false before true, date oldest first, text alphabetical, number/decimal numerically
- rows with the same sort value tiebreak by row creation time, oldest first, otherwise the list jumps around while you're looking at it
- sort/filter state is ephemeral, it lives while the user is in the collection. Leaving and coming back or reopening the app resets to default sort/filter
- enum filter is multi-select, text filter is startsWith. Text filter and text sort are case insensitive
- more than one column can be filtered at once and filters combine with AND
- readers of public collections can sort/filter too, their state is their own and ephemeral as well
- no stable default row order, it's just a list of items, default sort covers it
- my collections list and the profile lists order by creation time

Collections should have a name and description.
Collections must be exportable in pdf format.
- export downloads a pdf file generated in the browser; the export button opens a column selection modal (all columns checked by default, collections with no selected columns are skipped)
- export always exports every entry, not just the filtered view; a collection export applies the current sort
- in a bundle pdf there's a forced page break between collections. A simple header with collection name (and bundle name) is enough; the file is named `<name>_<yyyy-mm-dd>.pdf`
- big collections (up to 10k rows) still have to export, so rows are formatted in chunks to keep the browser responsive

Limits:
- 10k entries per collection and 10 columns, configurable, no hardcoded values
- 10 collections per bundle and 10 bundles per user, configurable the same way
- one source of truth for all limits: a small db config table that the client reads, so env and db constraint can't drift apart
- hitting a limit blocks the action with a clear message, no silent failure

## Bundles

Bundles are groups of collections. An example is a vinyl bundle. It would be a group of two collections, for example one is 'Vinyls', the other is 'Wishlist'.
In a bundle, these two collections have different table definitions - different columns.
In a bundle, user should be able to switch between collections like between sheets in microsoft Excel, except it should be like tabs, on top and not at the bottom of the app. Like navigation tabs on a grid table actually.
Bundles are optional. Since the goal of the app is to be as simple as possible, the starting point should be creating collections.
Only when user wants to create a new collection, they could access a button like 'Create new...' and then be given a choice collection/bundle. This is just my idea of having a design that is up front very intuitive and simple and only when user gets some experience in using the app only then introduce the bundles as a domain item.
All bundles should be exportable into pdf.

Bundles resolved:
- a collection either stands alone or belongs to one bundle. It can't belong to multiple bundles and can't be both
- visibility is independent per collection and per bundle. A bundle can be public while a collection inside it is private, and the other way around
- in a public bundle only its public collections show up as tabs. Private ones are hidden entirely, no locked tab
- bundles have a name and description like collections


## User

Users should be able to sign in/log in and see their collections/bundles. The bundles/collections should have a visibility value - private or public. Public collections/bundles should be shareable via a link.
Having a Vinyl bundle as an example - a user should be able to set the visibility to public and share it to other user via link. The other user then has any time access to which vinyl the first user already has and which ones do they still want to buy.
User should have a profile of themselves and that should be public as well. So user can visit a profile of another user and see their display name and public collections and/or bundles.
This means that each user should have a display name. We can copy user's First name into the display name initially and let them update it whenever. User should have a unique id which will be a part of shareable route.
As there won't be that many users, maybe user id should be guid.

User resolved:
- anything public requires sign in: opening someone else's share link, viewing a profile, making your own stuff public. Not really about permissions, I just don't want random bots on the internet scraping the data. Local use without an account still works, see Guest mode
- sharing is read only. There is no collaborative work and no household or shared editing. Only the owner edits their data, everyone else is a reader
- readers can sort and filter a public collection or bundle, nothing else. No pdf export of someone else's collection
- profile is always public (to signed in users): display name, public collections and public bundles
- display name is copied from the user's first name on first sign in and can be updated whenever. Local dev/seed users get a random display name since there is no first name. No google avatar
- user id is just the Supabase auth uuid, no reason to invent another guid
- anything not visible to the viewer (private, deleted or a nonexistent id) gives a plain 404. Someone who lost access shouldn't learn whether it's deleted or private
- no fork/copy of someone else's collection or bundle for now
- public routes: /u/:userId for a profile, /b/:bundleId for a shared bundle, /c/:collectionId for a shared collection

## Guest mode

No account needed to use the app. A guest can create collections and bundles, add columns and entries, sort/filter and export to pdf - all stored locally in IndexedDB only.
Sign in is required for syncing, the Refresh data action, setting visibility to public, opening a share link and viewing a profile. Anywhere a guest hits one of those we show a small "sign in required" prompt with sign in and cancel buttons, and the action continues after sign in. Same pattern OurLife uses for household actions.
When a guest signs in, their local data is claimed into that account and starts syncing automatically. Nothing gets lost.

## Mobile and UI

- cells are never edited directly. The whole row is edited in a row form (sheet/modal) that shows every column of the collection
- wide screens: table with sticky header, clickable header for sort, filter controls on enum and text columns
- phones: a dynamic-column table is a disaster, so rows show up as cards (short summary of the row) and the same row form does the editing. Same collection, just a different layout
- no special name column: the card headline is just the first column in column order, so deleting the name column doesn't break anything
- no grid library. Angular has no grid built in. Material table is not a grid and doesn't fit the widget look, AG Grid is huge, TanStack Table is headless but we'd still write our own cells, row form, export layout and card view. Sorting/filtering 10k rows in memory is nothing. A small hand-rolled table component is the simplest thing that works. It's a free app, no paid libraries anyway
- presets: collection definitions that pre-fill the columns, nothing more, no lock in. Vinyls preset is Name (text), Artist (text), Condition (enum), Year (number), Notes (text). Condition is the standard record grading: M, NM, VG+, VG, G+, G, F, P (confirmed)
- presets are surfaced in the create collection form as a small "Start from" dropdown - Empty (just name) is the default, Vinyls is the other option. Not a separate preset browser, boomers don't need to learn the word preset. Only vinyls for now, more later if it works
- if neither the preset dropdown nor the collection definition modal feels right in the real app, both are good UI /prototype candidates

## Offline first

The application should be offline first for the simplicity of use. I don't want user to have to select data from supabase each time they're loading a collection. The user experience of using the app should be smooth as butter, as we handle the async actions in the background to be synced into the supabase. For sake of data and performance, we need to limit amount of entries a collection can have, let's set it as 10k initially. Have this easily be changed - no hardcoded values. 
Each user action should be preformed in a way that outbox message is created, local data is mutated and then outbox message is applied.
Even though bundles and collections have visibility level, all bundles and collections must be synced into the database as I imagine some people will have an easier time initially inserting data into collections from pc and then maintaining/exporting the list through mobile phone.
We need to take care of the sync engine to support use of the app simultaniously from multiple machines on a single user.
This doesn't mean signalR/realtime communcation but a manual refresh data button is necessary then (to support iphone users).

Offline/sync resolved:
- no household concept here. Collections and bundles are owned by a user, the sync scope is just the user id
- conflicts are simple since only the same user on multiple devices can collide: last write wins per cell/field, deletes win over concurrent edits. Deleting a row, column or collection always wins
- a write to a column that was already deleted elsewhere is dropped
- tombstone pruning works like OurLife
- the refresh data button sits in the menu like in OurLife. It updates open screens in place, no reload, no discarded drafts
- app updates, startup readiness and the offline shell follow the OurLife approach



## Infrastructure

Database: IndexDB(local) + Supabase(remote)
Environments: local dev + production
Deploy: Github Pages
Platform: Angular PWA
Backend: none
Auth provider: Supabase Google Auth provider for production (set placeholder values initially) + username/password for local dev/automated tests with seeded users

- reuse the OurLife app shape: Angular PWA, Supabase, IndexedDB + Supabase, GH Pages, no backend, plus the OurLife sync engine, app update handling and startup readiness
- reuse the OurLife process: CONTEXT.md glossary, ADRs, design doc before code, pgTAP db tests, unit tests, a local test environment doc and a smoke test walkthrough per feature
- public read access gets automated tests for the security side: a signed in non-owner can read public collections/bundles/profiles, cannot read private ones, cannot write, and gets a 404 for anything not visible. No anon access at all since sign in is required

## Still open

Nothing open right now. The two spots to watch in the real app are the collection definition modal and the preset dropdown - if they feel clumsy, prototype them.
