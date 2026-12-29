## Problem Statement

People who keep collections — vinyl records first of all — end up maintaining them in a notebook, a notes app, or a spreadsheet. A notebook can't be sorted, filtered, shared, or printed neatly. A spreadsheet can do all of that but is hostile to non-technical users (boomers, in this app's own terms): columns, formulas, and layout tools get in the way of typing album names. Existing collection apps are bloated: they demand an account before you can write anything, need the internet to load a list, and ship half of a database admin tool for fields. The result is that keeping the list feels like work, and sharing what you own with another collector means screenshotting or exporting and emailing a file.

## Solution

**MyCollections** — a minimal, offline-first collection list app, built on the same shape as OurLife (Angular PWA, IndexedDB locally, Supabase as the sync and sharing backend, no server of our own, deployed to GitHub Pages).

- **Collections.** A collection starts as a list with one column, name. More columns are added on demand with a label and a type: text, number, decimal, enum, date, or bool. Columns can be renamed, reordered, and deleted from a single "Edit collection" modal. ENUM values are ordered and editable in place: renaming a value keeps every entry that uses it.
- **Entries.** Each entry is edited as a whole row in a row form, never by tapping individual cells. On a wide screen the collection is a table; on a phone it is a list of cards. Both open the same row form.
- **Sorting and filtering.** Every column sorts by tapping its header, with the first column ascending as the default. ENUM columns filter by multi-select and text columns filter by "starts with". Sort and filter are ephemeral: they last while you are in the collection and reset when you leave it.
- **Bundles.** An optional grouping of collections — the example is a Vinyls bundle with a Vinyls set and a Wishlist set. Inside a bundle, collections switch as tabs along the top, like sheets in a worksheet. Bundles are introduced gradually: the create flow offers "Create new..." with a choice of Collection or Bundle.
- **Presets.** Creating a collection offers a "Start from" choice — Empty (just name) or Vinyls (Name, Artist, Condition, Year, with Condition as the standard record grading: M, NM, VG+, VG, G+, G, F, P). A preset only pre-fills columns; nothing is locked in.
- **Guest mode.** No account needed to use the app. Collections, bundles, entries, sorting, and PDF export all work locally. Sign-in is only required for sync, setting something public, opening a shared link, and viewing a profile — and gets a "sign in required" prompt with sign in and cancel. What a guest built is claimed into the account on first sign in.
- **Sharing.** A collection or a bundle can be made public and shared via a link. Sharing is read-only: a signed-in reader can sort and filter, and nothing else. Profiles are public to signed-in users, listing a display name and the public collections and bundles. Anything not visible to the viewer (private, deleted, or nonexistent) is a plain 404.
- **PDF export.** A browser-generated PDF file downloaded from a column-selection modal (all columns checked by default, unchecked columns omitted, bundle sections with no selected column skipped), named `<name>_<yyyy-mm-dd>.pdf`. It always exports every entry regardless of filters, and bundles print one page-broken section per collection in tab order, formatted in chunks so 10k-entry collections still export.
- **Offline-first.** Local data lives in IndexedDB and every action writes an outbox message before touching local data. Sync runs in the background per user. A manual Refresh data action in the menu catches up on changes made on another device, updating open screens in place without a reload or lost drafts.
- **Limits.** 10k entries and 10 columns per collection, 10 collections per bundle, 10 bundles per user — configurable, read from one database config table, enforced with a clear message.

## User Stories

1. As a guest, I want to open the app and create a collection without signing in, so that I can start keeping my list in seconds.
2. As a guest, I want to use every collection feature (columns, entries, sorting, filtering, bundles, presets) without an account, so that the app never feels like a trial version.
3. As a guest, I want to export a collection or a bundle to PDF without signing in, so that I can print my list today and decide about an account later.
4. As a guest, I want a small "sign in required" prompt with sign in and cancel when I try something that needs an account, so that I am never blocked silently.
5. As a guest, I want that prompt to explain which action needs an account, so that I understand why I am signing in.
6. As a guest, I want to cancel that prompt and stay where I was with my work intact, so that the app doesn't nag me into an account.
7. As a guest, I want the sign-in prompt to appear for keeping the app cloud-synced, so that I know syncing is the one thing an account gives me.
8. As a guest, I want the sign-in prompt to appear when I try to make a collection or bundle public, so that I sign in before anything is exposed.
9. As a guest, I want the sign-in prompt to appear when I open someone else's share link while signed out, so that I sign in and then land on the link I opened.
10. As a guest, I want the sign-in prompt to appear when I try to view a profile while signed out, so that profiles stay out of reach of random internet visitors.
11. As a guest, I want my locally built collections, bundles, columns, and entries claimed into the account automatically on first sign in, so that nothing I typed is lost.
12. As a guest, I want a plain password sign-in form in the local development build and Google sign-in in production, so that development and automated tests need no Google account.
13. As a user, I want to create a collection with just a name, so that I can start typing entries right away.
14. As a user, I want every new empty collection to start with a single name column, so that I don't have to define a table before typing.
15. As a user, I want to add an optional description to a collection, so that its purpose is written down next to its name.
16. As a user, I want to choose "Create new..." on my home screen and pick Collection or Bundle, so that bundles stay an optional, later discovery.
17. As a user, I want my home screen to list my collections and bundles in one place, so that I can find anything I own.
18. As a user, I want my collections and bundles ordered by creation time with the newest first, so that what I just made is easy to find.
19. As a user, I want an empty home screen to explain how to create the first collection, so that a fresh app is not a blank wall.
20. As a user, I want a clear empty state in an empty collection, so that it is obvious where the first entry comes from.
21. As a user, I want to open my collection straight from the local data on my device, so that there is no spinner and no waiting for a server.
22. As a user, I want to rename a collection and change its description at any time, so that it stays accurate.
23. As a user, I want to delete a collection after a confirmation that warns its entries go too, so that an accidental tap can't destroy a list.
24. As a user, I want to edit a collection's whole definition in an "Edit collection" modal, so that the collection screen itself stays clean.
25. As a user, I want the definition modal to list my columns in their order, one row each, so that I can always see the shape of my table.
26. As a user, I want to tap a column in the list to edit its label and, for enums, its values, so that the edit form is one place per column.
27. As a user, I want a back arrow from a column form to the column list, so that moving between columns takes no effort.
28. As a user, I want an "Add column" button right below the last column, so that adding a column is exactly where I expect it.
29. As a new column, I want a form asking for a label and a data type, so that I can say what the column means and how it behaves.
30. As a user, I want the text data type, so that I can store free text like an artist name.
31. As a user, I want the number data type for whole numbers, so that I can store things like a year or a quantity.
32. As a user, I want the decimal data type for numbers with a fractional part, so that I can store things like a price or a grade.
33. As a user, I want the enum data type for a value picked from a list I define, so that entries can use the same set of choices.
34. As a user, I want the date data type as a calendar date, so that I can store things like a purchase date.
35. As a user, I want the bool data type as a checkbox, so that yes/no attributes are one tap.
36. As a user, I want each enum value to have a hidden internal id that items keep when I rename the label, so that editing a label never disconnects entries from their value.
37. As a user, I want enum values ordered, with the first value at order 1, so that sorting by an enum column follows a meaningful order like grade quality.
38. As a user, I want to rename an enum value in place, so that I can fix a typo without touching any entry.
39. As a user, I want to add, reorder and delete enum values, so that the choice list grows with my collection.
40. As a user, I want a confirmation that shows how many entries use an enum value before I delete it, so that I know exactly what I am about to clear.
41. As a user, I want that confirmation to clear the affected cells after I agree, rather than blocking me, so that I can still change my mind about a list.
42. As a user, I want to reorder columns with up and down arrows on the list rows, so that there is never a confusing "order number" to get wrong.
43. As a user, I want each column's order shown as a number starting at 1, so that I can see the table's shape at a glance.
44. As a user, I want the first column in the column order to be the default sort column, so that the default screen order of a new collection is sensible.
45. As a user, I want the name column to be renameable, reorderable, and deletable like any other column, so that the table is truly mine to define.
46. As a user, I want the last remaining column not to be deletable, so that the table can never end up with no columns.
47. As a user, I want a column's data type fixed once created, with the help of a message telling me to delete and re-add to change the type, so that entries are never silently reinterpreted.
48. As a user, I want deleting a column to also delete its values, so that no stale data hides in the background.
49. As a user, I want a confirmation before deleting a column, so that I don't lose its values with a mis-tap.
50. As a user, I want a clear message when I hit the column limit, so that I know why adding a column was blocked.
51. As a user, I want a clear message when I hit the entry limit, so that I know the collection is full.
52. As a user, I want to add an entry through an "Add entry" action that opens the row form, so that creating a row is one obvious step.
53. As a user, I want the row form to show every column of the collection, in column order, with the right input for each type, so that editing one row is one form.
54. As a user, I want an entry to be saved only when at least one cell has a value, so that I don't create rows of nothing by accident.
55. As a user, I want empty cells to be allowed in every data type, so that I don't have to fill in what I don't know.
56. As a user, I want to tap a row to edit it in the same row form, so that editing grows naturally out of reading.
57. As a user, I want the row form to save only what I changed, so that saving one cell doesn't rewrite the whole row.
58. As a user, I want the row form to validate values by type and tell me what is wrong, so that a number column never holds text.
59. As a user, I want to delete an entry from the row form after a confirmation, so that a wrong entry can be removed from where I found it.
60. As a user, I want the collection to sort by tapping a column header, so that sorting is discoverable and standard.
61. As a user, I want tapping the same header to toggle ascending and descending, so that reversing a sort is one tap.
62. As a user, I want only one sort column at a time, so that the order is always easy to understand.
63. As a user, I want text columns to sort alphabetically, case-insensitively, so that "album" and "Album" don't split into two groups.
64. As a user, I want number and decimal columns to sort numerically, so that 100 comes after 20, not before it.
65. As a user, I want enum columns to sort by the order of their values, so that grade quality reads M to P or whatever order I chose.
66. As a user, I want date columns to sort oldest to newest, so that chronology reads naturally.
67. As a user, I want bool columns to sort false before true, so that unchecked entries come first.
68. As a user, I want equal values ordered by when the entries were created, oldest first, so that the list does not jump around between renders.
69. As a user, I want rows that have no value in the sort column to come after the ones that have one, in both directions, so that blanks stay out of the way.
70. As a user, I want enum columns to filter with a multi-select of the enum values, so that I can narrow to the grades or kinds I care about.
71. As a user, I want text columns to filter with a "starts with" box, so that typing "Abb" narrows to Abbey Road fast.
72. As a user, I want the text filter to be case-insensitive, so that typing "abb" works the same as "Abb".
73. As a user, I want to filter by more than one column at once, with the filters combining as AND, so that "VG+ and by Miles" is possible.
74. As a user, I want to clear filters easily, so that I can get back to the full list in one action.
75. As a user, I want a calm message when filters hide every entry, so that I can tell the list is empty because of my filters.
76. As a user, I want my sort and filter state to last while I am in the collection, so that editing a row doesn't reset my view.
77. As a user, I want my sort and filter to reset to the default when I leave the collection, so that reopening always starts from a predictable view.
78. As a user, I want the default sort and filter to be the first column ascending with no filters, so that the reset lands somewhere sensible.
79. As a user, I want the collection on a wide screen to be a table with a sticky header, so that the columns stay labelled while I scroll.
80. As a user, I want the collection on a phone to be a list of cards instead of a table, so that wide dynamic columns never happen on a small screen.
81. As a user, I want each card's headline to be the first column's value, so that cards read like a list of names.
82. As a user, I want each card to show the rest of the row's values as label and value lines, so that I can read a row without opening the form.
83. As a user, I want the phone and desktop layouts to use the same row form, so that editing is identical everywhere.
84. As a user, I want the row form as a sheet on a phone and a modal on a wide screen, so that it fits the device.
85. As a user, I want a bundle to be an optional group of collections, so that collections can live alone when grouping isn't needed.
86. As a user, I want to give a bundle a name and description, so that a collection group like "My records" explains itself.
87. As a user, I want to create an empty bundle and add collections to it, so that I can group as I go.
88. As a user, I want to add a new collection to a bundle, so that a group can gain its second list.
89. As a user, I want to add one of my existing standalone collections to a bundle, so that related lists can come together.
90. As a user, I want to remove a collection from a bundle so it becomes standalone again, so that grouping stays reversible.
91. As a user, I want a collection to belong to at most one bundle, so that its tab never appears in two places.
92. As a user, I want to switch between the collections in a bundle with tabs along the top, so that a bundle feels like a workbook.
93. As a user, I want a bundle's tabs ordered the way its collections were added, so that the order I built stays put.
94. As a user, I want the active tab reflected in the address, so that reloading or sharing keeps me on the same tab.
95. As a user, I want opening a collection that lives in a bundle to show the bundle's tabs, so that I always see its group context.
96. As a user, I want each collection in a bundle to keep its own columns, so that collections with different shapes share a group.
97. As a user, I want to delete an empty bundle or a bundle I no longer need, with a confirmation, so that the grouping is cleanable.
98. As a user, I want deleting a bundle to leave its collections in place as standalone collections, so that removing a group never deletes my lists.
99. As a user, I want a clear message when I hit the collections-per-bundle limit, so that I know the bundle is full.
100. As a user, I want a clear message when I hit the bundles-per-user limit, so that I know I am at the cap.
101. As a user, I want a "Start from" choice in the create collection form with Empty as the default, so that a plain list is still the path of least resistance.
102. As a user, I want a Vinyls preset that pre-fills Name, Artist, Condition, Year and Notes, so that a record collection starts usable instead of empty.
103. As a user, I want the Condition enum of the Vinyls preset to be the standard gradings M, NM, VG+, VG, G+, G, F, P, so that grades match what collectors see everywhere else.
104. As a user, I want a preset's columns to be ordinary columns I can rename, reorder or delete, so that nothing about the preset is locked.
105. As a user, I want to export one of my collections to PDF, so that I can print it or send it to someone who doesn't use the app.
106. As a user, I want export to download a PDF file named after the collection or bundle and the date, so that I can find it and open it right away without hunting in storage.
107. As a user, I want an export to include every entry, no matter my active filters, so that the exported list is always complete.
108. As a user, I want a collection's export to show its name and description at the top, so that the file identifies itself.
109. As a user, I want a bundle's export to show a section per collection with a page break between them, so that each list starts on its own page.
110. As a user, I want a bundle's export to show the bundle name on top, so that the exported set has a title.
111. As a user, I want to choose which columns go into the export for each collection, so that I can leave out columns I don't need; a collection with no column selected is skipped.
112. As a user, I want a wide collection to stay legible with up to ten columns, so that I can still export every column when I want to.
113. As a user, I want a bundle's export to include all of its collections, whatever their individual visibility, so that my own export is never filtered.
113a. As a user, I want a very large collection to export in chunks with visible progress, so that the browser stays usable while the export prepares.
114. As a user, I want to make a collection public, so that I can share a link to it with someone.
115. As a user, I want to make a bundle public, so that I can share every list in the group as one link.
116. As a user, I want a collection's visibility to be independent of its bundle's visibility, so that a public bundle can point at a private list without exposing it.
117. As a user, I want to copy a share link when something is public, so that sharing is one tap.
118. As a user, I want a share link to show the thing it points at as soon as the person opens it, so that sharing needs no guide.
119. As a user, I want a collection's visibility edited in its definition modal, so that it sits with the collection's other properties.
120. As a user, I want a bundle's visibility edited in its bundle settings, so that it sits with the bundle's other properties.
121. As a user, I want to see a public collection's name, description, and its owner's display name, so that I know whose list I'm reading.
122. As a user, I want to tap the owner's name on a shared collection or bundle to open their profile, so that I can see what else they share.
123. As a signed-in reader, I want a shared collection to be read-only, so that I can't change another person's list by accident.
124. As a signed-in reader, I want to sort and filter a shared collection, so that I can find the vinyl I care about.
125. As a signed-in reader, I want my sort and filter on a shared collection to be mine and temporary, so that I never alter the owner's view.
126. As a signed-in reader, I want no PDF export on someone else's collection, so that only the owner controls the printable copy.
127. As a signed-in reader, I want a public bundle to show only its public collections as tabs, so that private lists are never hinted at.
128. As a signed-in reader, I want to switch tabs in a shared bundle and stay on the same tab after a reload, so that reading a shared set is predictable.
129. As a signed-in reader, I want a profile page listing the display name and public collections and bundles, so that I can browse what another collector shares.
130. As a signed-in reader, I want profile lists ordered by creation time, so that new public things are easy to notice.
131. As an owner, I want a public profile of my own reachable from my profile settings, so that I know exactly what others see.
132. As an owner, I want to change my display name at any time, so that the name on my shared lists and profile is mine to choose.
133. As a new user, I want my display name copied from my Google first name on first sign in, so that my profile is usable without typing anything.
134. As a new local development user, I want a generated display name, so that seeded and test accounts have a usable profile without a Google name.
135. As a user, I want no avatar or photo on my profile, so that I don't have to manage an image.
136. As a signed-in user with a share link, I want a private, deleted, or nonexistent item to all give the same plain 404, so that I can't tell a private list from a missing one.
137. As a signed-in user, I want to be unable to copy or fork someone else's collection, so that sharing stays purely read-only.
138. As a signed-in user, I want to keep signing in on the same device and still see my local data and settings, so that a session change isn't a data loss event.
139. As a signed-in user, I want my sign-out to leave my data invisible to whoever uses the device next as a guest, so that guests never see my lists.
140. As a user on two devices, I want changes saved on one device to show up on the other after I refresh, so that I can add records on a PC and maintain them on a phone.
141. As a user on a phone, I want a manual Refresh data action, so that I can pull in changes without installing a new build.
142. As a user, I want Refresh data to update what's open without reloading the screen, so that my books, selections and drafts survive.
143. As a user, I want refresh to happen automatically when the app returns to the foreground and when connectivity returns, so that freshness doesn't need a tap when I'm coming back.
144. As a user, I want a refresh action that is bounded in time, so that a dead connection never leaves the app spinning.
145. As a user, I want every edit to appear instantly in my list, so that saving a row never waits on the network.
146. As a user, I want my edits queued locally and sent in the background, so that using the app offline is normal.
147. As a user, I want a save that failed to sync to be clearly marked on the collection with a retry, so that I know something is not backed up yet.
148. As a user, I want the same field edited on two devices to end up with the last write, so that there is one simple rule.
149. As a user, I want a delete on one device to win over an edit on another, so that a removed row stays removed.
150. As a user, I want a value written to a column deleted on another device to be dropped, so that a deleted column never resurrects its data.
151. As a user, I want deleted items to stay deleted after sync, so that my list reflects reality.
152. As a user, I want my private collections and bundles synced to Supabase too, so that they're on every device even when nobody else can see them.
153. As a user, I want the app to work for reading and writing while offline, so that the network is never in the way.
154. As a user, I want an app update to apply on the next launch or resume, so that I'm not blocked by update prompts.
155. As a user, I want the app installed to my home screen to open instantly, so that keeping a collection is as quick as opening notes.
156. As a user, I want to see the sync state in the menu, so that I can tell at a glance whether my data is backed up.
157. As a user, I want a Reload app action in the menu, so that a stuck screen can always be refreshed.
158. As a user, I want the app to open on my own collections whether I'm online or not, so that startup is never a loading wall.
159. As a screen reader user, I want sorted column headers to announce their sort state, so that I know how the table is ordered.
160. As a screen reader user, I want row form fields named by their column labels, so that I know which cell I'm editing.
161. As a screen reader user, I want modals and sheets to announce themselves and keep focus inside, so that I don't get lost behind them.
162. As a keyboard user, I want to sort, filter, open rows, and use the definition modal with standard keys, so that nothing needs a pointer.
163. As a mobile user, I want touch targets comfortably sized, so that editing rows is not a precision game.
164. As a developer, I want the whole table view logic (comparators, filters, default sort, creation-time tiebreak) in pure helpers with explicit inputs, so that sorting rules live in one tested place and can also run in export.
165. As a developer, I want the column and enum editing rules as pure helpers, so that reorder and delete rules (including the affected-entry count) are tested without a browser.
166. As a developer, I want one local-first library service that every screen writes through, so that outbox-first writes have one owner.
167. As a developer, I want the sync engine generalized from OurLife's Household engine for bundles, collections, columns, entries, cell values, and the profile, so that the outbox, idempotent create, and revision pull mechanics are not rewritten.
168. As a developer, I want a single sync scope per user — the account id — with no household concept, so that ownership is trivial to reason about.
169. As a developer, I want client-generated UUIDs as canonical entity ids and deterministic ids for cells keyed by (entry, column), so that references survive offline and two devices setting the same cell converge to one record.
170. As a developer, I want the database to validate column types, enum membership, and limits on every sync write, so that the server is the arbiter even when a client is stale.
171. As a developer, I want the limits to live only in one database config table that the client reads, so that the numbers can't drift between client, server, and docs.
172. As a developer, I want public read access to be enforced by row-level security and proven by database tests, so that a private collection can't leak through any route.
173. As a developer, I want no anonymous access to any user data table, so that bots can't scrape collections even with the publishable key.
174. As a developer, I want the guest sign-in gate in one service every component can await, so that "sign in required" behaves the same everywhere.
175. As a developer, I want the guest-to-account claim to re-scope the guest entities and enqueue them as creates in dependency order, so that nothing is lost and nothing collides.
176. As a developer, I want a local test environment with seeded users and seeded public/private data, so that the reader and 404 paths can be smoke-tested locally.
177. As a developer, I want a smoke walkthrough per feature on local Supabase, so that the shipped behaviour matches the spec.

## Implementation Decisions

### Domain vocabulary

The spec and code use these terms, recorded in a `CONTEXT.md` glossary before coding starts:

- **Collection** — a user-owned table of entries with its own columns. It has a name, a description, a visibility, and belongs to at most one bundle. *Avoid_: list, table, sheet, database.
- **Column** — one field of a collection: a label, a data type (text, number, decimal, enum, date, bool), and a position (1..n). The initial "name" column is a column like any other.
- **Collection definition** — the collection's name, description, visibility and its ordered column list, edited together in the "Edit collection" modal.
- **Entry** — one row of a collection. Its identity is the row itself, not the form that edits it. It has a creation time and a set of cell values.
- **Cell value** — the value an entry has for a column, or empty. A cell is identified by the (entry, column) pair.
- **Enum value** — a choice inside an enum column: a hidden internal id, a label, and an order (1..n, the array position). Entries reference the id, never the label.
- **Bundle** — an optional, named, described group of at most ten collections, presented as tabs across the top.
- **Visibility** — `private` or `public`, per collection and per bundle, independent of each other.
- **Share link** — the public route for a public collection or bundle. Sharing is read-only.
- **Reader** — a signed-in user who is not the owner of the collection, bundle, or profile being viewed. Readers can sort and filter only.
- **Owner** — the signed-in user (or the local guest) who created a collection or bundle.
- **Guest** — the local-only scope that exists before sign-in. Guest data is claimed into the account on first sign-in.
- **Owner scope** — the data partition a screen reads: the guest scope or the account scope (the Supabase user id).
- **Profile** — the public-to-signed-in card of a user: display name plus public collections and public bundles.
- **Preset** — a named, fixed set of starter columns offered in the "Start from" choice when creating a collection (Empty, Vinyls).
- **Row form** — the single form that creates or edits an entry in full. Cells are never edited outside it.
- **Limit** — one of the configurable caps in the limits table: entries per collection (10k), columns per collection (10), collections per bundle (10), bundles per user (10).
- **Unsynced change** — a local write that has not been accepted by the server. Shown at collection level only once a sync attempt fails or the device is confirmed offline.
- **Refresh data** — the menu action (and the resume/connectivity triggers behind it) that pulls remote changes and updates open screens in place.
- **PDF export** — the downloaded PDF file for a collection or bundle, built from the column selection in the export modal.

### Stack and app shape

- Reuse the OurLife application shape: an Angular 21 PWA (standalone components, signals, Tailwind 4, Vitest + jsdom, `idb-keyval`, `@supabase/supabase-js`), service worker with prefetch and auto-update, no backend of our own, deployed to GitHub Pages under a sub-path with base href and SPA fallback.
- Two environments, as in OurLife: development (local Supabase URL + publishable key, local password auth) and production (placeholder Google OAuth values until configured). No other build mode.
- Reuse the OurLife operational pieces: `APP_RELOAD`-injected reload and `AppUpdateService` auto-update on launch and resume, a bounded startup path, a locale-free calendar-date convention (dates are `YYYY-MM-DD` calendar dates and never pass through UTC conversion), and the `verify-build-config` script in the test run.
- Repo layout mirrors OurLife: `ClientApp/`, `supabase/` (migrations, seed, tests), `docs/` (features, adr, local-test-environment.md), `CONTEXT.md`.
- Styling stays in the OurLife register: quiet, minimal, hand-rolled components. No grid library, no paid library, no component framework.

### Data model

All syncable entities are owned by exactly one owner (the user id, or the guest scope key). Every entity carries a client-assigned UUID id, a `created_at` (client-supplied ISO timestamp, used for ordering and tiebreaks), a `deleted_at` tombstone, and a `server_revision`.

- **Profile** (`profile`): id is the Supabase auth user id. Fields: `displayName`. Created on first sign-in (server side, default display name derived from the identity's given name, or a generated name for password accounts); later edits are ordinary synced patches.
- **Bundle** (`bundle`): `name` (non-blank), `description` (nullable), `visibility` (`private` | `public`), `createdAt`.
- **Collection** (`collection`): `name` (non-blank), `description` (nullable), `visibility` (`private` | `public`), `bundleId` (nullable, references a bundle of the same owner), `bundlePosition` (nullable integer, tab order within the bundle), `createdAt`.
- **Column** (`column`): `collectionId`, `label` (non-blank), `dataType` (`text` | `number` | `decimal` | `enum` | `date` | `bool`), `position` (integer 1..n), `enumValues` (for enum columns: an ordered array of `{ id, label }`; the array index + 1 is the user-visible order), `createdAt`.
- **Entry** (`entry`): `collectionId`, `createdAt`. No position field — entries are always sorted.
- **Cell value** (`entry_value`): `collectionId` (denormalized for querying and public-read checks), `entryId`, `columnId`, `value`. The record's id is deterministic: a UUIDv5 derived from the (entryId, columnId) pair, so two devices writing the same cell converge on one record.
- **Config** (`app_limits`): a `key`/`value` table, seeded by migration, holding `max_entries_per_collection` (10000), `max_columns_per_collection` (10), `max_collections_per_bundle` (10) and `max_bundles_per_user` (10). It is the single source of truth for limits; the database enforces them on every sync write, and the client reads the same rows.
- **Sync plumbing**, following OurLife: `sync_streams` keyed by (owner_id, entity_type) with `high_water_revision` and `minimum_valid_revision`, and `sync_create_operations` keyed by (owner_id, user_id, entity_type, operation_id) carrying a payload hash for idempotency. Entity types are the six names above.

### Value rules

- **text** — string, trimmed at the ends. Empty string is treated as empty.
- **number** — an integer (safe integer range). Validated as a whole number.
- **decimal** — a finite number with a fractional part, stored as a JSON number, at most 6 decimal places.
- **enum** — an enum value id of that column. A value naming an id that no longer exists renders as empty.
- **date** — a `YYYY-MM-DD` calendar date string, no time part.
- **bool** — a boolean; there is no empty bool cell — a missing bool cell reads as unchecked (false).
- A cell with no value is absent or null on everything except bool, and renders blank. Empty cells are allowed in every column; an entry is created or edited through the row form only when at least one cell is non-empty.
- **Enum value edits**: renaming a value changes only its label; the id is untouched, so entries keep their value. Reordering rewrites the array order. Deleting a value removes it from the array and, after a confirmation that states how many entries use it, clears those entries' cells. Enum values are saved as a whole through the column's `enumValues` field (last write wins on the array).
- **Column reorder**: the list uses up/down arrows; a move rewrites the positions of the affected columns as 1..n. If two devices reorder concurrently and produce duplicate positions, order is resolved by (position, createdAt), and the next reorder normalizes back to 1..n.
- **Column type is immutable** after creation; changing a type means delete and re-add. Deleting a column tombstones the column and its cell values. The last column of a collection cannot be deleted.
- **Deleting a bundle** tombstones the bundle and detaches its collections (their bundle membership is cleared); the collections stay and keep their own visibility. **Deleting a collection** tombstones the collection, its columns, entries, and cell values, and removes its tab from any bundle.

### Sync engine (adapted from OurLife's Household engine)

- **Scope**: one owner scope per signed-in account, `{ ownerId }`, with no household concept. The guest scope is a local-only owner key that never talks to the RPC adapter.
- **Outbox-first writes**: every user action writes the local entity change and its outbox operation(s) in one IndexedDB transaction (create, per-field patch, delete), then local data is read from the store — the same shape OurLife's repository uses. A form save produces the minimal set of operations (create the entry and its non-empty cells; patch only changed cell values; patch cleared cells to null).
- **Client-generated ids**: entity ids are UUIDs generated on the client and sent as the entity id in the create RPC (this deliberately simplifies OurLife's server-assigned external ids, because `bundleId`, `collectionId`, `entryId` and `columnId` references must be valid offline and before first sync). Cell records use the deterministic UUIDv5 of (entryId, columnId).
- **RPC contract** (security-definer functions, granted to `authenticated` only):
  - `sync_create_entity(owner, entity_type, entity_id, operation_id, fields)` — validates fields and references, enforces limits, inserts, assigns the next stream revision. Idempotent on operation id for identical payloads. Creating over an existing live entity id re-applies as a last-write-wins update (this is how two devices creating the same cell converge). Creates reference-checked fields: a collection referencing a missing/deleted bundle is created with the membership dropped; a cell referencing a deleted entry or column is dropped; a bundle/collection/column/entry referencing a deleted collection is dropped.
  - `sync_patch_entity(owner, entity_type, entity_id, field, value)` — validates the field against the entity type (and, for a cell value, against the target column's current type and enum membership). If the target entity or its column is deleted, the response is `dropped` rather than an error, so the client can retire the local pending write instead of retrying forever.
  - `sync_delete_entity(owner, entity_type, entity_id)` — idempotent tombstone; cascades per the delete rules above (collection → its columns, entries, cells; column → its cells; entry → its cells; bundle → detach collections).
  - `sync_pull_delta(owner, entity_type, after_revision)` / `sync_pull_snapshot(owner, entity_type)` — return entities by revision, `cursor_expired` when the cursor is older than `minimum_valid_revision`.
  - Advisory xact lock per (owner, entity_type) and a revision counter per stream, as in OurLife.
- **Outbox processing**: creates are sent in dependency order (bundle → collection → column/entry → cell value; profile independently), then patches, then deletes; retries reuse the same operation id and payload hash. A failed operation marks its entity's sync state failed until a retry succeeds.
- **Pull and merge**: `refreshData()` pulls delta per entity type, or a snapshot on `cursor_expired`. Merged remote fields never overwrite a local pending patch for the same field; a remote tombstone removes the local entity and its pending operations. A local patch for a remotely deleted entity is retired with the tombstone instead of fighting it — deletes win. This also implements "a write to a deleted column is dropped".
- **Multi-device rule**: last write wins per field; deletes always win. There is no merge UI and no realtime channel.
- **Tombstone pruning**: same approach as OurLife — prune tombstones only behind `minimum_valid_revision` and prune create-operation records after their window.
- **Refresh orchestration**: one bounded `refreshData()` used by startup, returning to the foreground, connectivity return, and the menu's **Refresh data**. It pulls every entity type for the signed-in scope under a timeout, deduplicates overlapping triggers, and bumps a `refreshVersion` when it settles so open screens silently re-read in place without a reload, without resetting sort/filter, and without discarding row-form drafts.

### Local storage and scopes

- One IndexedDB sync database per browser, with entity, outbox, cursor, and snapshot-required stores keyed by owner scope, following OurLife's repository. Guest data lives under the guest scope key.
- **Guest claim**: on first sign-in, every guest-scope entity is re-keyed into the account scope and enqueued as a create (assembly order: bundles, collections, columns, entries, cell values; add-or-merge with whatever the account already has locally, since ids are new). The guest scope is cleared afterwards. The profile is created server-side at sign-in.
- **Sign out** switches the active scope back to guest; the account's local data stays under its account scope key and is invisible to the guest and to other accounts on the same device.
- **Limits cache**: the client reads `app_limits` at startup (that table is readable by both `anon` and `authenticated`, and holds no user data) and caches it in IndexedDB. Client-side limit checks use the cached values; before the first successful read the client does not enforce its own limits (fail-open), and the database remains authoritative for every synced write.
- **Startup** never blocks on a network round trip. The shell mounts immediately on local data for the resolved scope (guest, or the account if a session is cached); session restoration is bounded and, if it fails, the app stays usable in the guest scope instead of showing a dead splash.

### Auth and the sign-in gate

- `AuthService` is OurLife's: PKCE Supabase client, Google OAuth in production, email/password in local development, session restore, sign out. Production shows sign-in as Google; the development build swaps in a local password form, as in OurLife.
- A single **sign-in gate** service exposes `ensureSignedIn()` used by every action that requires an account: keeping the app synced, opening Refresh data, setting a collection/bundle visibility to public, opening a share link, and viewing a profile. As a guest it raises one "sign in required" prompt that names the action, with Sign in and Cancel. Cancel leaves the user exactly where they were.
- After a successful sign-in the gated action continues: for local password sign-in the awaiting action resumes in place (e.g. the share link opens); for the Google OAuth redirect, the gated target is carried in the return URL so the user lands on the requested route after the redirect, and in-place actions are simply retried by the user.
- Guest data is claimed as part of the same sign-in flow, before the action continues.

### Screens and routes

- `/` — **My collections**: the owner's collections and bundles (newest first by creation time), each entry showing its name and, for bundles, its member count; a "Create new..." action offering Collection or Bundle; a profile/account entry point in the menu.
- `/collections/:collectionId` — **Collection view** (owner). Standalone collections render here; if the collection belongs to a bundle, this route redirects to the bundle route so the tabs are visible.
- `/bundles/:bundleId` and `/bundles/:bundleId/collections/:collectionId` — **Bundle view** (owner) with the tab strip across the top; the first tab's route is the short form; switching tabs updates the URL; an unknown tab id falls back to the first tab.
- `/profile` — own profile: display name editor and a link to the public profile.
- `/u/:userId`, `/b/:bundleId` (+ an optional collection tab segment for `/b/:bundleId/collections/:collectionId`), `/c/:collectionId` — **Reader views** for signed-in users. Signed-out visitors get the sign-in gate with the requested URL as the return target.
- `**` — a plain **Not found / 404** page. Any private, deleted, or nonexistent id resolves to this same page.
- App chrome: a top bar with the app name linking back to the home screen, a Back action on every page other than home that returns to the previous in-app screen (for example, from a shared profile back to the shared collection, or from a collection back to home) and falls back to home when the page was opened directly, and a menu containing the account area, the sync state, Refresh data, and Reload app (OurLife menu conventions).
- The create-collection form: name (required), optional description, and a "Start from" select (Empty — default; Vinyls). Creating a bundle: name (required) and optional description. Typed names, descriptions, labels, display names, and text cell values capitalize their first letter as you type.
- **Collection view** content: the collection name and description, an "Edit collection" action and (for a bundle's tab content) the bundle's tab strip; the table (wide) or cards (phone); an "Add entry" action; the export action; the "share link" panel when public.
- **Collection definition modal** ("Edit collection"): top-level collection fields (name, description, visibility, and share link when public); the ordered column list (label, type, order number 1..n, up/down, delete; tapping a row opens the column form); "Add column" below the last row; the column form with label, data type (select on create; read-only on edit with the delete-and-re-add hint), enum values editor (label inputs in order, up/down, delete with the affected-entries confirmation); a back arrow returns from a column form to the list; delete collection with a confirmation.
- **Bundle settings** (from the bundle view): name, description, visibility, share link when public, the member collection list with remove, and "Add collection" (new collection, or pick an existing standalone collection); delete bundle with a confirmation that states the collections stay.
- **Row form**: a sheet on phones / a modal on wider screens, fields in column order with the type's input (text input, integer input, decimal input, enum select with a blank choice and values in order, date input, checkbox), Save, Cancel, and Delete (edit only, with a confirmation). Saves only changed cells; refuses a completely empty entry with a quiet message.
- **Table**: sticky header, column headers as sort buttons exposing the current sort state, a small filter control on enum and text headers (multi-select popover; starts-with input), active-filter chips with a clear action, rows open the row form. **Cards**: first column value as the headline, the remaining non-empty values as label/value lines, same tap target.
- **Export modal**: opened by Export on a collection or bundle; lists every column of each collection (all checked by default; for a bundle, one section per collection in tab order) with All/None controls and "Not included" on a section with no selected column. Export is disabled when no column is selected anywhere. On Export PDF it formats the selected columns and every entry in chunks (visible "Preparing export… x of y rows" progress, then "Creating PDF…") while dismissal is disabled, builds the PDF (title, optional description, one table per section with a page break before bundle sections after the first), downloads `<name>_<yyyy-mm-dd>.pdf`, and closes. A failure shows a quiet alert and keeps the selection. No custom running headers, footers, or page numbers are drawn.

### Sorting and filtering

- One sort column at a time; tapping a header sorts ascending by that column, tapping again toggles ascending/descending; tapping a different header starts ascending on it. The default is the first column by column order, ascending.
- Comparators: text is case-insensitive alphabetical; number/decimal numeric; enum by enum value order; date oldest first; bool false before true.
- Rows with no value in the sort column come after rows with a value in both directions.
- Final tiebreak for every comparison (including descending) is creation time, oldest first.
- Filters: enum is a multi-select of that column's enum values (entry matches if its value is selected); text is a case-insensitive starts-with match; empty selection/blank input means no filter; filters on different columns combine with AND; filters never affect export data.
- Sort/filter state lives in the collection page component only. It resets when the route is left (including switching bundle tabs) or the app is reopened. Reader views keep their own ephemeral sort/filter the same way.

### Export

- The PDF is generated in the browser with `pdfmake` (lazy-loaded) and downloaded as a file; no server-side generation, no print view, no non-PDF format.
- Export opens a column-selection modal: all columns checked by default, selection never remembered, unchecked columns omitted, a bundle section with no selected column skipped. The modal only reads local data.
- The file name is `<collection or bundle name>_<yyyy-mm-dd>.pdf` (sanitized, `export` fallback).
- Export always includes every entry in the collection regardless of active filters; the active sort column and direction, if any, are applied to the full data (the default sort otherwise).
- A bundle export renders its collections in tab order, one section per collection, page-broken between sections, with the bundle name as the title; every collection in the bundle is included regardless of visibility.
- Large collections format their rows in chunks across animation frames, showing progress, and build the PDF only once every row is formatted. While generating, Close, Cancel, Escape, and the backdrop are inert; a failure keeps the modal open with the selection and downloads nothing.

### Limits

- Limits are read from `app_limits` (the single source of truth) both by the database functions that enforce them on sync writes and by the client (cached in IndexedDB). No limit number is repeated in client code or in a database constraint — the seeded rows are the only place the numbers live.
- Blocked actions — adding entries past the entry limit, adding a column past the column limit, adding to a bundle past the collections-per-bundle limit, creating a bundle past the bundles-per-user limit — show a clear message naming the limit and do nothing else. There are no silent failures and no partial writes.

### Reader views and profiles

- Reader views are read-only screens fed by direct Supabase selects under row-level security. Nothing in a reader view writes, opens the row form, shows "Edit collection", or offers PDF export; the only interactions are tab switching, sorting, filtering, and following a link to the owner's profile.
- Row-level security: an owner has full access to their own rows; any `authenticated` user can select public bundles, public collections, and the columns/entries/cell values of public collections (and only those); `authenticated` users can select any profile; no `anon` role can select any user data table; all writes go through the security-definer sync RPCs, which check ownership.
- A reader of a public bundle sees only that bundle's public collections as tabs; private collections are not readable at all and never appear as locked tabs.
- A private, deleted, or missing id produces no row for the reader, which the app renders as the same 404 page.
- Profile: `displayName` plus the public collections and public bundles ordered by creation time (newest first); profile is visible to any signed-in user; display name is editable by its owner.

### Presets

- Presets are fixed client-side definitions. `Empty` (the default) creates a collection with its single name column. `Vinyls` creates: Name (text), Artist (text), Condition (enum: M, NM, VG+, VG, G+, G, F, P in that order), Year (number), Notes (text). The preset's columns are ordinary columns afterwards.

### Row form and validation

- Validation happens before anything is written to the outbox: a blank column label is rejected, an invalid number/decimal/date is rejected with an inline message on that field, an enum choice must be one of the column's current values, and a fully empty entry is rejected with a quiet message. The server re-validates every synced write against the stored column definitions.

### Module boundaries

- **Pure helper modules (no Angular, deterministic inputs)**: the table view helper (comparators, filtering, default sort, tiebreak, applying to entries), the column/enum editing helper (add, rename, reorder, delete, enum value add/rename/reorder/delete with affected counts, position normalization), the value validation/normalization helper, the limits-check helper, and the presets module (Vinyls definition).
- **Sync layer**: a generalized sync repository (IndexedDB stores, outbox, cursors), a sync engine (outbox processing, pull/merge, claim), and an injectable sync RPC adapter token (the only seam to Supabase for the engine) with a Supabase implementation and a fake one for tests.
- **Library service**: the single local-first API every screen writes through — bundles, collections, columns, entries, cell values, sorted/filtered reads, limit checks, and profile — each write going through the repository's outbox-first path.
- **Scope and sync orchestration service**: resolves the active scope (guest or account), performs the guest claim, owns bounded `refreshData()`, exposes `refreshVersion` and sync state, and manages session restoration and the limits cache.
- **Sign-in gate service**: `ensureSignedIn()` with the prompt; awaited by every gated action.
- **Public library service**: reader-side selects for public collections, bundles, and profiles.
- **PDF export helpers**: a pure export helper (sort-only view state, column selection, chunked formatting, document assembly, file name), a pure PDF document definition builder, a download helper, and an injectable `PDF_EXPORTER` seam with a pdfmake implementation (the only module that imports the library) and a fake for tests.
- **Pages/components**: home, collection view (table + cards + header), bundle view (tabs), collection definition modal, bundle settings, row form, export modal, own profile, reader views, 404 page, sign-in prompt, menu. Reused OurLife pieces: `AuthService`, `AppUpdateService`, URL building, the menu/account pattern.
- **Supabase**: migrations for foundation tables and RLS, `app_limits`, the sync protocol functions and streams, public-read policies, and tombstone pruning; seed with local users and a small public/private fixture set; pgTAP tests alongside.

### Process and docs

- Follow the OurLife documentation and process conventions: `CONTEXT.md` glossary (written before code), ADRs for the load-bearing decisions — dynamic-column schema and sync representation (including client-generated ids and deterministic cell ids), read-only public sharing and RLS, limits single source of truth, browser-generated PDF export (superseding print-based export) — design write-ups before implementation per ticket, and a `docs/local-test-environment.md` with seeded users and a browser smoke walkthrough per feature.
- The delivery approach is the same as OurLife: a keeper MVP first so the features can be used and judged hands-on, then follow-up tickets for anything deferred or reconsidered.

## Testing Decisions

- Tests assert externally observable behaviour: pure helper outputs, rendered DOM structure and accessible names, emitted outputs, outbox/RPC calls, persisted storage, and user-visible state. Tests do not assert private methods or internal wiring beyond those boundaries.
- Time-dependent behaviour passes an explicit creation time / explicit inputs to helpers, and uses fake timers in rendered specs, matching OurLife's date and completion-window tests.
- Seams, from lowest to highest:
  1. **Pure helper specs (Vitest)** — table sorting/filtering (every type's comparator, case-insensitivity, enum order, empty-values-last in both directions, creation-time tiebreak, AND filters, default sort), column/enum editing (reorder normalization, delete-with-affected-count, enum rename keeps ids, immutable type, last-column guard), value validation, limits checks, and presets. Prior art: OurLife's due-date grouping and calendar helper specs.
  2. **Sync engine spec (Vitest + `fake-indexeddb` + a fake RPC adapter)** — the highest client-side seam: outbox-first writes, create dependency ordering, retry with the same operation id, idempotent create ack, per-field patch ack, delete cascades, remote tombstone beating a pending patch, `dropped` responses retiring local pending writes, snapshot on cursor expiry, pending-field merge on pull, and the guest-scope claim re-keying entities into creates. Prior art: OurLife's `household-sync-engine.spec.ts`.
  3. **Rendered page and component specs (TestBed + fake services)** — collection view (table vs cards layout, sort toggling, enum multi-select and text filters, empty and filtered-empty states, ephemeral reset on leave), collection definition modal (list → column form → back, add/reorder/delete, enum affected-count confirmation, type read-only, last-column guard), row form (typed inputs, empty-entry refusal, changed-only saves, delete), bundle view (tabs, URL updates, fallback), home (create flow, "Create new...", preset choice), the sign-in gate (prompt for a guest, cancel keeps position, sign in continues the action), reader views (read-only, sort/filter, tabs only public, no export), 404 for private/deleted/missing ids, and the export modal's column selection, chunked formatting, download, and failure handling. Prior art: OurLife's todo page, detail, and calendar page specs.
  4. **Database specs (pgTAP against local Supabase)** — schema constraints, `app_limits` seed and enforcement on every limit-bearing create (entries per collection, columns per collection, collections per bundle, bundles per user), sync protocol create/patch/delete idempotency and payload-hash reuse rejection, validation of cell values against column types and enum membership, `dropped` responses for deleted targets, cascades, revision streams, and tombstone pruning. The security subset is the public-read proof: a signed-in non-owner can read public collections, bundles, their columns/entries/values, and profiles; cannot read a private collection or a private collection inside a public bundle; cannot read a deleted item; cannot read anything with the `anon` role (user tables); cannot write through tables or RPCs they do not own; `app_limits` is readable by `anon`. Prior art: OurLife's `household_sync.test.sql`, pruning tests, and the shared shopping list tests.
  5. **Local browser smoke walkthrough** — a documented manual pass on the local stack per feature (past the guest sign-in gate, building a collection with every type, editing the definition, bundle tabs, PDF export, share link opened as a second signed-in user, 404 for private/removed, refresh catching up a second device), following OurLife's `local-test-environment.md` style.
- The `AppUpdateService`, service-worker update configuration, and build-config verification are reused from OurLife's patterns and covered by their existing unit specs and the build-config script.

## Out of Scope

- Collaborative editing, households, shared editing, invitations, or any non-owner write path.
- Forking or copying someone else's collection, bundle, or entries.
- Realtime subscriptions, push notifications, or live presence.
- Custom page numbers, running headers or footers, server-side export, or PDF/A, encryption, or interactive features.
- Anonymous (signed-out) reading of share links, profiles, or any user data table.
- Offline viewing of other users' public collections, bundles, or profiles.
- Avatars, images, covers, comments, likes, or any social feature.
- Grid libraries, paid libraries, component frameworks, or a custom virtualized grid.
- Changing a column's data type after creation; user-defined presets; presets beyond Vinyls.
- Multi-column sorting, persisted sort/filter, or saved views.
- Reordering bundle tabs; a collection in more than one bundle; nested bundles.
- Localization; the interface and weekday/date conventions stay English.
- Row-level sync markers (sync state is shown at collection level and in the menu).
- Export formats other than PDF and imports (no CSV, no JSON export or import).

## Further Notes

- **Not published to an issue tracker.** This repo has no issue tracker or triage labels configured, so the spec lives locally at `docs/features/my-collections.md`. Publishing it as an issue requires those details.
- **Details the spec fills in beyond `app-spec.md`** (all recorded in Implementation Decisions above; easy to reverse before coding):
  - Empty values in the sort column come last in both directions.
  - An entry must have at least one non-empty cell to be saved.
  - Export ignores filters but applies the current sort to the full data; the export modal chooses columns per collection (a bundle section with no selected column is skipped) and the file is `<name>_<yyyy-mm-dd>.pdf`.
  - Bundle tabs are ordered by when collections were added; tab reordering is out of scope.
  - Deleting a bundle leaves its collections standalone.
  - Limits are enforced in the database and read by the client from `app_limits`, which is the one table readable by `anon` (no user data); client checks fail open until the first config read.
  - Reader views are fetched live from Supabase and not stored locally; offline reader views are unavailable.
  - The profile is created on first sign-in; the display name comes from the Google given name or a generated local name.
  - Own lists and profile lists order newest first.
  - Entities use client-generated UUIDs (simplifying OurLife's server-assigned ids) and cells use deterministic UUIDv5 ids of (entry, column).
  - Aggregated save actions (e.g. a row form save) write multiple outbox operations in one local transaction, keeping the "outbox message, then local mutation, then apply" shape per change.
- **Prototype candidates** from the spec's still-open UI note: the collection definition modal and the preset dropdown. Build them as designed first; if they feel clumsy in the real app, run a UI `/prototype` with structurally different variants on the collection screen.
- **Before coding**: write the `CONTEXT.md` glossary from the Domain vocabulary above, and the ADRs for dynamic-column sync representation, read-only public sharing and RLS, limits single source of truth, and browser-generated PDF export. Then slice into tickets with design write-ups, following the OurLife workflow.
