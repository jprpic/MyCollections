# Tickets: MyCollections

Build MyCollections — a minimal, offline-first collection list app (Angular PWA, IndexedDB locally, Supabase for sync and read-only sharing, GitHub Pages) — from the spec in [docs/features/my-collections.md](../features/my-collections.md). Tickets 1–8 deliver the guest-first local app; account, sync, and limits tickets follow, with three sync-engine hardening tickets between Sync new entities to Supabase and Sync edits and deletes; the remaining tickets cover read-only sharing, profiles, pruning, and the local test environment.

Work the **frontier**: any ticket whose blockers are all done. Work one ticket per fresh session (design handoff, then implementation), tick the acceptance criteria as they land, and note deliberate deviations inline.

## App shell and guest collections

Design: [App shell and guest collections](./app-shell-and-guest-collections-implementation-design.md)

**Why:** A guest must be able to open the app and keep a list in seconds, with no account, no spinner, and no network.

**What to build:** The installable PWA shell reused from OurLife: the app opens straight onto local data with no network round trip, the offline shell and service-worker updates apply automatically on launch and return to the foreground (no update prompt), and the menu offers Reload app. The build-config verification script runs in the test run and builds both configurations. A guest owner scope keeps every entity and its outbox operations in IndexedDB; every write writes an outbox operation and mutates local data in one transaction before any read. The My collections screen lists the guest's collections newest first by creation time with an empty state that explains how to create the first collection, and a "Create new..." action offering Collection (Bundle arrives with the Bundles ticket). Creating a collection takes a name (required) and optional description and creates a single text column labelled Name at position 1, then opens the collection view. The collection view shows the name and description, an empty table on wide screens and empty cards on phones, and a clear empty state. An unknown or missing collection id shows the app's not-found page.

**Blocked by:** None — can start immediately

- [x] The app installs as a PWA, opens directly on local data with no loading wall, and works fully offline.
- [x] A waiting update applies automatically on launch and on return to the foreground; the menu offers Reload app; both build configurations pass the build-config verification in the test run.
- [x] Guest collections live in IndexedDB under the guest owner scope; every write queues an outbox operation before local mutation in one transaction.
- [x] The home screen lists collections newest first by creation time, shows the first-run empty state, and offers "Create new..." with a Collection choice.
- [x] Creating a collection with a name and optional description creates the single Name text column at position 1 and opens the collection.
- [x] The collection view renders an empty table on wide screens and empty cards on phones with a clear empty state, and shows the collection name and description.
- [x] A missing or unknown collection id renders the app's not-found page.

## Entries in the row form

Design: [Entries in the row form](./entries-in-the-row-form-implementation-design.md)

**Why:** A collection is useless until rows can go in it, and the row form is the only place entries are ever edited.

**What to build:** The "Add entry" action opens the row form — a sheet on phones and a modal on wide screens — showing every column in column order with the input for its type. Saving creates the entry and its non-empty cells; a completely empty entry is refused with a quiet message; empty cells are allowed everywhere. Tapping a row in the table or a card on a phone opens the same row form pre-filled, and saving writes only the cells that changed. The row form offers Delete on an existing entry behind a confirmation. The collection view renders entries in the wide table with a sticky header and, on phones, as cards whose headline is the first column's value and whose remaining non-empty values are label/value lines; both layouts open the same row form. Entries render in creation order for now (default sorted view arrives with Sort and filter).

**Blocked by:** App shell and guest collections

- [x] "Add entry" opens the row form (sheet on phone, modal wide) with every column in order and the right input per type.
- [x] Saving an entry with at least one non-empty cell creates it immediately in the list; a completely empty entry is refused with a quiet message and nothing is written.
- [x] Empty cells are accepted in every data type and render blank.
- [x] Tapping a row or card opens the same row form pre-filled; saving writes only changed cells as minimal outbox operations.
- [x] Deleting an entry requires a confirmation and removes it from the list and local store.
- [x] Wide screens show a table with a sticky header; phones show cards headed by the first column's value with remaining non-empty values as label/value lines; both open the row form.
- [x] Rendered tests cover the row form inputs, empty-entry refusal, changed-only saves, delete confirmation, and both layouts.

## Edit table with typed columns

Design: [Edit table with typed columns](./edit-table-with-typed-columns-implementation-design.md)

**Why:** Collections need user-defined columns they can change at any time, without the collection screen turning into a spreadsheet admin tool.

**What to build:** An "Edit table" action opens the collection definition modal. It edits the collection's name and description, and lists the columns in order — one row per column showing label, data type, order number starting at 1, up/down reorder, and delete. Tapping a column row opens the column form; a back arrow returns to the list. Below the last column is "Add column", which opens the same form blank and places the new column last. The column form collects a label (non-blank) and, on create, a data type from text, number, decimal, date, and bool; on edit the type is read-only with a hint to delete and re-add. Reorder uses up/down arrows and rewrites positions as 1..n; simultaneous reorders resolve by position then creation time and normalize on the next reorder. Deleting a column requires a confirmation, deletes its values, and the last remaining column cannot be deleted. Deleting the collection from the modal requires a confirmation warning that its entries go too. The row form gains the typed inputs and validation: whole numbers for number, finite decimals with at most 6 decimal places for decimal, a calendar date input (YYYY-MM-DD, no timezone shift) for date, and a checkbox for bool where a missing value reads as unchecked; invalid input is rejected inline before anything is written to the outbox.

**Blocked by:** Entries in the row form

- [x] "Edit table" opens the modal showing name, description, and the ordered column list with label, type, order number from 1, up/down arrows, and delete.
- [x] Tapping a column row opens its form; the back arrow returns to the list; "Add column" opens the form blank and appends the column last.
- [x] The column form requires a non-blank label and offers text, number, decimal, date, and bool on create; on edit the type is read-only with the delete-and-re-add hint.
- [x] Reordering with the arrows rewrites positions to 1..n; duplicate positions render deterministically by position then creation time.
- [x] Deleting a column asks for confirmation, removes its cell values, and the last column cannot be deleted.
- [x] The collection name and description are editable and persisted; deleting the collection asks for confirmation stating the entries go too.
- [x] The row form renders the right input for each type, validates values before queuing anything, and shows an inline message on an invalid number, decimal, or date.
- [x] Rendered tests cover the list → form → back flow, add/reorder/delete, the last-column guard, type immutability, and typed row-form validation.

## Enum columns and the values editor

Design: [Enum columns and the values editor](./enum-columns-and-the-values-editor-implementation-design.md)

**Why:** Record grading (M to P) is the core of a vinyl collection, and editing a label or a choice must never disconnect entries from their value.

**What to build:** The enum data type. An enum column's form includes a values editor: an ordered list of label inputs, with "Add value" and per-row up/down and delete. Each value has a hidden internal id and a label; renaming a value in place keeps the id so every entry keeps its value, and reordering changes the order that enum sorting follows. Deleting a value asks for confirmation showing how many entries currently use it, then clears those cells rather than blocking. Enum values save as a whole through the column (last write wins on the array). The row form renders an enum select with a blank choice followed by the values in order, stores the chosen value's id, and shows a value whose id no longer exists as empty.

**Blocked by:** Edit table with typed columns

- [x] Enum is offered as a column type and its form renders the values editor with label inputs in order, add, up/down reorder, and delete.
- [x] Renaming an enum value in place keeps the id, so existing entries still show the new label.
- [x] Reordering enum values changes the order the choices appear and the order enum sorting will use.
- [x] Deleting an enum value asks for confirmation showing how many entries use it, then clears those cells after confirmation.
- [x] The row form shows an enum select with a blank choice and values in order; a cell whose value id no longer exists renders empty.
- [x] Enum values persist as one column-level array write.
- [x] Specs cover the pure enum editing rules (rename keeps ids, reorder, delete with affected-entry count) and the rendered values editor and enum select.

## Sort and filter collections

Design: [Sort and filter collections](./sort-and-filter-collections-implementation-design.md)

**Why:** Sorting and filtering are what make a list worth keeping instead of a notebook, and the rules must be the same everywhere they appear.

**What to build:** A pure table-view helper with explicit inputs (columns, entries, cell values, sort, filters) that owns default sort, comparators, filtering, and tiebreaks, plus its UI on the collection view. One sort column at a time: tapping a header sorts ascending on it, tapping again toggles ascending/descending, and tapping another header starts ascending. The default sort is the first column by column order, ascending, with no filters. Comparators: text alphabetical and case-insensitive; number and decimal numeric; enum by the order of the enum's values; date oldest first; bool false before true. Entries with no value in the sort column come after those with a value in both directions, and every comparison tiebreaks by creation time oldest first. Filters: enum columns filter by a multi-select of their values, text columns by a case-insensitive starts-with box; blank selection or input means no filter; filters on different columns combine with AND. Active filters show as chips with a clear action, and a filter that hides every entry shows a calm filtered-empty message instead of the collection's empty state. Sort and filter state is ephemeral: it lives in the collection view only and resets to the default on leaving the collection (including switching bundle tabs) or reopening the app. Column headers are buttons that expose their current sort state to screen readers; filters are keyboard operable.

**Blocked by:** Enum columns and the values editor

- [x] The pure helper implements default sort, one-column ascending/descending toggle, every type comparator, blanks last in both directions, and the creation-time tiebreak, covered by unit specs.
- [x] Clicking a column header sorts ascending; clicking it again toggles descending; clicking another header starts ascending on it; headers expose their sort state.
- [x] Enum headers offer a multi-select of the column's values; text headers offer a case-insensitive starts-with box; filters on multiple columns combine with AND.
- [x] Active filters render as chips with a clear action; filters that hide every entry show a calm filtered-empty message.
- [x] Sort and filter reset to the first column ascending with no filters when leaving the collection or reopening the app.
- [x] Rendered tests cover sort toggling, each filter kind, AND combination, clearing, filtered-empty state, and ephemeral reset.

## Start from presets: Vinyls

Design: [Start from presets: Vinyls](./presets-vinyls-implementation-design.md)

**Why:** A vinyl collector should get a usable record table on the first screen without knowing what "preset" means.

**What to build:** A "Start from" select in the create-collection form with Empty (the default, just the Name column) and Vinyls. Vinyls pre-fills Name (text), Artist (text), Condition (enum: M, NM, VG+, VG, G+, G, F, P in that order), and Year (number). The preset is a fixed client-side definition and only pre-fills columns: they are ordinary columns afterwards, renameable, reorderable, and deletable like any other.

**Blocked by:** Enum columns and the values editor

- [x] The create-collection form offers "Start from" with Empty as the default and Vinyls as the other choice.
- [x] Choosing Vinyls creates the four columns with the listed types, positions, and the Condition enum values in M→P order.
- [x] A collection created from Vinyls behaves like any other collection: its columns can be renamed, reordered, and deleted.
- [x] Specs cover the preset definition and the create-form choice.

## Bundles and tabs

Design: [Bundles and tabs](./bundles-and-tabs-implementation-design.md)

**Why:** A vinyl collector groups a Vinyls list and a Wishlist list into one thing, and switches between them like worksheet tabs.

**What to build:** "Create new..." on the home screen now offers Bundle as well as Collection. Creating a bundle takes a name (required) and optional description. The home screen lists bundles alongside collections, newest first, with the member count. The bundle view shows the bundle's tabs across the top, ordered by when each collection was added, with the active tab reflected in the address; opening a collection that belongs to a bundle redirects to its bundle route so the tabs are visible, and an unknown tab id falls back to the first tab. Switching tabs updates the URL and resets the collection's sort/filter. Bundle settings edits the bundle's name and description, lists its member collections with a remove action (the removed collection becomes standalone again), offers "Add collection" to create a new collection in the bundle or pick an existing standalone collection, and deletes the bundle behind a confirmation stating its collections stay as standalone collections. A collection belongs to at most one bundle; deleting a collection removes its tab.

**Blocked by:** Entries in the row form

- [x] "Create new..." offers Collection or Bundle; creating a bundle takes a name and optional description.
- [x] The home screen lists bundles newest first with their member count.
- [x] The bundle view renders tabs across the top in addition order; the active tab is in the URL and reload keeps it; an unknown tab falls back to the first; switching tabs resets sort/filter.
- [x] Opening a bundled collection redirects to the bundle route with its tab active.
- [x] Bundle settings edits name and description, removes a member to standalone, adds a new or an existing standalone collection, and deletes the bundle behind a confirmation that its collections stay standalone.
- [x] A collection can be in only one bundle; deleting a collection removes its tab.
- [x] Rendered tests cover tab switching and URL state, fallback, redirect, settings membership edits, and bundle deletion leaving collections standalone.

## Print view: collection and bundle export

**Superseded:** the export behavior is replaced by [PDF export with column selection](./pdf-export-with-column-selection-implementation-design.md). This print-view ticket is kept as history.

Design: [Print view: collection and bundle export](./print-view-collection-and-bundle-export-implementation-design.md)

**Why:** A printable list is the point of a collection app for someone who doesn't use the app, and it must still work for a list of 10k entries.

**What to build:** An export action on the owner's collection view and bundle view opens a dedicated print view that renders the print layout in chunks with visible progress, then calls the browser's print dialog once every row is in the document, with a Back action. Print CSS hides the app chrome. Export always includes every entry regardless of active filters and applies the active (or default) sort to the full data. A collection's print layout heads with its name and description and a table legible at up to ten columns. A bundle's print layout heads with the bundle name and renders one section per collection in tab order with a forced page break between sections, including every collection in the bundle whatever its visibility. There is no PDF library, no server-side generation, no downloaded file, and no custom page numbers or running headers/footers.

**Blocked by:** Sort and filter collections; Bundles and tabs

- [x] Export opens the print view, renders rows in chunks with visible progress, and calls the print dialog only after all rows are in the document.
- [x] Print CSS hides the app chrome and the printed collection keeps its table readable at up to ten columns.
- [x] Export includes every entry regardless of filters while applying the current or default sort.
- [x] A collection's print layout shows its name and description; a bundle's print layout shows the bundle name and one page-broken section per collection in tab order, all collections included regardless of visibility.
- [x] The print view offers a Back action; no PDF library, generated file, or custom page numbers/headers exist.
- [x] Rendered print-view tests cover chunked rendering before printing, filter-independent full data, section ordering and page breaks, and the Back action.

## Sign-in, owner scopes, and the guest claim

Design: [Sign-in, owner scopes, and the guest claim](./sign-in-owner-scopes-and-the-guest-claim-implementation-design.md)

**Why:** Accounts are optional until they aren't: a guest must never be blocked, and signing in must never lose what they built.

**What to build:** The local Supabase environment and auth reused from OurLife: email/password sign-in in the local development build, a Google sign-in placeholder in production, and a bounded session restore that falls back to a usable guest scope instead of a dead splash. Signing in creates a profile server-side with a display name copied from the identity's given name, or a generated name for password accounts. The owner scope switches to the account on sign-in: the account's local data stays under its own scope and is invisible to the guest and to other accounts on the device; signing out returns to the guest scope. On first sign-in every guest-scope entity is claimed into the account scope and enqueued as creates in dependency order (bundles, collections, columns, entries, cell values), merging with whatever the account already has, with the guest scope cleared afterwards. A single sign-in gate service exposes `ensureSignedIn()` for any account-requiring action: as a guest it raises one prompt naming the action, with Sign in and Cancel; Cancel leaves the user exactly where they were, and after a successful sign-in the gated action continues (for the local password form in place, for Google OAuth by carrying the target in the return URL).

**Blocked by:** Enum columns and the values editor; Bundles and tabs

- [x] Local password sign-in works in the development build; production shows Google sign-in with placeholder configuration; session restore is bounded and a failed restore leaves the app usable in the guest scope.
- [x] First sign-in creates the profile with a display name from the given name (or a generated name for local accounts).
- [x] Account data lives under its own owner scope, stays invisible to the guest and other accounts, and returns when the same account signs back in; sign-out returns to the guest scope.
- [x] The guest claim moves all guest bundles, collections, columns, entries, and cell values into the account scope as ordered creates with nothing lost, then clears the guest scope.
- [x] The sign-in gate prompt names the requested action, offers Sign in and Cancel, closing it with Cancel keeps the user's position and state, and signing in continues the gated action.
- [x] Specs cover scope switching, sign-out isolation, the guest claim ordering, and the gate prompt (cancel and continue).

## Sync new entities to Supabase

Design: [Sync new entities to Supabase](./sync-new-entities-to-supabase-implementation-design.md)

**Why:** Everything the user owns — private or public — has to reach Supabase so it's on every device, and the protocol has to serve user-defined columns.

**What to build:** The generic sync schema and create path: tables for bundles, collections, columns, entries, cell values, and profiles, each carrying a client-assigned UUID, creation time, tombstone, and server revision; per-owner sync streams and a sync create-operation log with payload hashes. Row-level security gives owners full access to their own rows and no one else any; the RPCs are granted to authenticated users only. `sync_create_entity` validates fields against the entity type and, for cell values, against the stored column definition, reference-checks creates (dropping a bundle reference to a missing/deleted bundle, a cell to a deleted entry or column, and children of a deleted collection), re-applies a create over an existing live id as a last-write-wins update, is idempotent per operation id for an identical payload, and assigns the next stream revision under a per-stream lock. On the client, an injectable sync RPC adapter has a Supabase implementation and a fake for tests; the sync engine sends creates in dependency order (bundle → collection → column/entry → cell value, profile independently), retries with the same operation id, and records acknowledgments locally. Cell ids are deterministic for an entry and column pair.

**Blocked by:** Sign-in, owner scopes, and the guest claim

- [x] The schema and migrations create the six entity types, sync streams, and the create-operation log with owner-only access for authenticated users.
- [x] `sync_create_entity` validates fields and cell values against stored column definitions, drops references to missing/deleted targets, accepts a create over an existing live id as an update, and is idempotent per operation id.
- [x] The client RPC adapter seam has a Supabase implementation and a fake; the sync engine pushes creates in dependency order, retries with the same operation id, and converges on acknowledged entity ids.
- [x] Database tests cover creates, validation, reference dropping, idempotency and payload-hash reuse rejection, and revision assignment.
- [x] Engine tests with a fake RPC adapter cover dependency ordering, retry reuse, idempotent acknowledgment, and deterministic cell ids.

## One transaction runner for the sync repository

Design: [One transaction runner for the sync repository](./one-transaction-runner-for-the-sync-repository-implementation-design.md)

**Why:** Every sync repository operation hand-rolls its own IndexedDB transaction, so atomicity and error-handling rules live in six copies and new operations copy them again.

**What to build:** Extract one private transaction runner and a synchronous, map-backed transaction view inside `sync-repository.ts` that opens the transaction, loads planned records (all or specific keys), runs a synchronous work callback, aborts on a thrown error, and resolves only after `oncomplete`. Route `create`, `apply`, `claimScope`, `markCreateSubmitted`, `markOperationFailed`, `acknowledgeCreate`, `retireEntity`, and the read methods through it. The public interface, stored records, and IndexedDB schema stay exactly as they are; existing specs must remain green, with added fault-injection specs proving every write aborts cleanly without partial changes.

**Blocked by:** Sync new entities to Supabase

- [x] `SyncRepository` has one private transaction runner used by every read and write operation; no operation hand-rolls `oncomplete`/`onabort`/pending-read ceremony.
- [x] Public interface, stored entity/outbox/cursor shapes, and database schema are unchanged; existing sync-repository, sync-engine, library, and owner-scope specs stay green.
- [x] Fault-injection specs prove `markCreateSubmitted`, `markOperationFailed`, `acknowledgeCreate`, and `retireEntity` abort cleanly without partial changes.
- [x] `npm run typecheck` and `npx vitest run` pass.

## One entity graph for sync ordering

Design: [One entity graph for sync ordering](./one-entity-graph-for-sync-ordering-implementation-design.md)

**Why:** Create order, dependency gating, claim order, delete cascades, and create fields are encoded separately in the engine, repository, library delete methods, and SQL, so a new relation or field must be changed in several places.

**What to build:** Add one declarative entity graph descriptor (`sync-entity-graph.ts`) with, per entity type, send/claim order, required and optional parent relations, create fields, and claimability. `SyncEngine` sorts creates and checks dependencies from the descriptor instead of per-type switches; `SyncRepository` derives claim ordering and delete cascades from it, computing live children inside the delete transaction; `LibraryService` stops building delete child lists and drops the `EntityDelete.children`/`EntityChild` interface. SQL validation stays unchanged and a focused contract test checks descriptor create fields against the migration's whitelists.

**Blocked by:** One transaction runner for the sync repository

- [x] The entity graph descriptor is the single source for create/send order, claim order, required/optional parent relations, claimability, and create fields.
- [x] `SyncEngine` ordering and dependency gating are generic over descriptor relations, preserving profile-first ordering, collection-to-bundle optional gating, and first-non-ready parent behavior.
- [x] `SyncRepository` derives claim order and live-only delete cascades from the descriptor; `EntityDelete.children`/`EntityChild` are removed and `LibraryService` no longer pre-reads child entities on delete.
- [x] Descriptor tests cover completeness, order/parent invariants, and field alignment with the SQL create whitelists; existing sync-engine, sync-repository, and library specs stay green.
- [x] `npm run typecheck` and `npx vitest run` pass.

## Trigger sync at the commit seam

Design: [Trigger sync at the commit seam](./trigger-sync-at-the-commit-seam-implementation-design.md)

**Why:** Every `LibraryService` mutation schedules sync itself through 19 `notifyWritten` call sites and `OwnerScopeService` has its own claim hook, so post-commit scheduling has no single home and a missed site fails silently.

**What to build:** Add a small `SyncWrites` module owning the local write operations that must schedule sync (`create`, `apply`, `claimScope`): each awaits the matching `SyncRepository` commit, then fires `SyncEngine.requestSync` fire-and-forget for non-guest owners, swallowing engine rejections and propagating repository failures. `LibraryService` uses `SyncWrites` for writes (dropping `notifyWritten` and its `SyncEngine` inject) and `OwnerScopeService` uses it for the guest claim (dropping its direct `requestSync`). Reads keep using `SyncRepository`; engine acknowledgment writes bypass `SyncWrites`; `SyncEngine` and `SyncRepository` interfaces are unchanged.

**Blocked by:** One transaction runner for the sync repository; One entity graph for sync ordering

- [x] `SyncWrites` is the only place that schedules sync after a local write; `LibraryService` and `OwnerScopeService` contain no sync knowledge.
- [x] Account writes and committed claims schedule `requestSync` once after commit, fire-and-forget; guest writes, no-op writes, reads, rejected writes, and failed claims never schedule sync.
- [x] Engine rejection does not fail the committed write; overlapping triggers rely on existing `SyncEngine` coalescing.
- [x] New `sync-writes` specs and existing engine/library/owner-scope trigger specs stay green.
- [x] `npm run typecheck` and `npx vitest run` pass.

## Sync edits and deletes

Design: [Sync edits and deletes](./sync-edits-and-deletes-implementation-design.md)

**Why:** Editing one cell or deleting a row must be a small, safe operation that converges across devices and never resurrects deleted data.

**What to build:** The edit and delete side of the protocol. `sync_patch_entity` validates a single field against the entity type and, for a cell, against the column's current type and enum membership; when the target entity, column, or its collection is deleted the response is `dropped` rather than an error. `sync_delete_entity` writes an idempotent tombstone and cascades: a collection deletes its columns, entries, and cells; a column deletes its cells; an entry deletes its cells; a bundle detaches its collections. On the client the sync engine sends patches (only changed fields) and then deletes, reuses the operation id on retry, retires a local pending write when the server answers `dropped`, treats deletes as winning over concurrent edits, and marks an entity's sync state failed when an operation fails until a retry succeeds.

**Blocked by:** Sync new entities to Supabase

- [x] `sync_patch_entity` validates each field against the entity type and column definition, answers `dropped` for deleted targets (including a deleted column or collection), and is idempotent.
- [x] `sync_delete_entity` is idempotent and cascades per the delete rules, including detaching a deleted bundle's collections.
- [x] The sync engine sends minimal per-field patches and deletes, retries with the same operation id, and retires local pending writes on `dropped`.
- [x] Failed operations mark their entity's sync state failed until a retry succeeds; deletes win over concurrent edits.
- [x] Database tests cover patch validation, dropped responses, cascades, and delete idempotency; engine tests cover dropped-write retirement, failed-state marking, and delete cascade processing.

## Pull remote changes into the local store

Design: [Pull remote changes into the local store](./pull-remote-changes-into-the-local-store-implementation-design.md)

**Why:** Changes made on one device have to arrive on the other without overwriting what the user is editing there.

**What to build:** `sync_pull_delta` and `sync_pull_snapshot` returning entities by revision per owner and entity type, with `cursor_expired` when the cursor is older than the stream's minimum valid revision. The client pull and merge path pulls per entity type, falls back to a snapshot on an expired cursor, and merges remote fields without overwriting a local pending patch for the same field. A remote tombstone removes the local entity and its pending operations, and a local patch for a remotely deleted entity is retired with the tombstone instead of being retried. The pull advances the stored cursor after a successful merge.

**Blocked by:** Sync edits and deletes

- [x] Delta pull returns entities by revision per type; an outdated cursor returns `cursor_expired`; the client falls back to a snapshot and recovers.
- [x] A remote field change merges into the local store without overwriting a pending local patch for that same field.
- [x] A remote tombstone removes the local entity and its pending operations; a local patch targeting a remotely deleted entity is retired.
- [x] The stored cursor advances after a successful merge, and a second pull with no changes returns nothing.
- [x] Database tests cover delta, snapshot, and cursor expiry; engine tests cover pending-field preservation, tombstone removal, and snapshot recovery.

## Refresh data and live screen updates

Design: [Refresh data and live screen updates](./refresh-data-and-live-screen-updates-implementation-design.md)

**Why:** There is no realtime channel and no pull-to-refresh on an installed phone app, so the manual Refresh data action and the resume/connectivity triggers are how a second device's changes appear.

**What to build:** One bounded `refreshData()` orchestration that pulls every entity type for the signed-in owner, runs on startup, on returning to the foreground, on connectivity return, and from a **Refresh data** menu action — deduplicating overlapping triggers and timing out so no caller can spin forever. Failure keeps visible data and reports the failure. When a refresh settles, open screens re-read in place through a refresh version bump: no navigation, no reload, no loading flash over visible content, and no loss of sort/filter, selection, open row form, or drafts. The menu shows the current sync state, keeps Refresh data and Reload app as separate actions, and gating Refresh data as a guest raises the sign-in gate prompt and continues after sign-in. A collection shows an unsynced-change marker only once a sync attempt has failed or the device is confirmed offline, with a retry action, and clears it on acknowledgment.

**Blocked by:** Pull remote changes into the local store

- [x] Refresh data pulls all entity types under a timeout, deduplicates overlapping triggers, and resolves on failure without hanging.
- [x] Startup, foreground return, connectivity return, and the menu's Refresh data all use the one orchestration; a guest tapping Refresh data gets the sign-in gate and continues after sign-in.
- [x] A refresh with remote changes updates the open collection view, bundle view, and home list in place without reloading, without a loading flash, and without losing sort/filter, selection, or an open row form draft.
- [x] The menu shows sync state and has separate Refresh data and Reload app actions.
- [x] The collection-level unsynced-change marker appears only after a failed attempt or confirmed offline, offers retry, and clears on acknowledgment.
- [x] Engine and rendered tests cover trigger dedupe, timeout, hidden vs visible failure, live update with drafts preserved, and the marker lifecycle.

## Limits from the single config table

Design: [Limits from the single config table](./limits-from-the-single-config-table-implementation-design.md)

**Why:** The four caps must be changeable in one place and can never drift between client, server, and docs, and hitting one must always explain itself.

**What to build:** An `app_limits` key/value config table seeded by migration with entries per collection (10000), columns per collection (10), collections per bundle (10), and bundles per user (10). It holds no user data and is readable by both the anonymous and authenticated roles. The database sync functions read these rows and enforce each limit on every create, rejecting with a clear error; no limit number appears in a check constraint or duplicated in client code. The client reads and caches the rows at startup and enforces a limit only from cached values (fail-open before the first read). Blocked actions — adding an entry past the entry limit, adding a column past the column limit, adding a collection to a bundle past the bundle limit, creating a bundle past the user limit — change nothing and show a clear message naming the limit.

**Blocked by:** Sync new entities to Supabase

- [x] `app_limits` is seeded with the four limits, is readable by both `anon` and `authenticated`, and is the only place the numbers are defined.
- [x] Every limit-bearing create is enforced by the database functions with a clear rejection; database tests cover each limit at and over the cap.
- [x] The client reads and caches the limits at startup, fails open before the first read, and blocks over-limit actions with a clear message naming the limit and no partial writes.
- [x] Rendered tests cover the blocked messages for entries, columns, bundle members, and bundles.
- [x] Changing a seeded limit changes both server enforcement and the client message without code changes.

## Share a collection with a signed-in reader

Design: [Share a collection with a signed-in reader](./share-a-collection-with-a-signed-in-reader-implementation-design.md)

**Why:** Sharing a collection read-only with another collector is the payoff of the app, and it must never expose anything the owner didn't publish.

**What to build:** Visibility on a collection, edited in the collection definition modal alongside its other fields (gated for guests through the sign-in gate), with a share-link panel showing the link and a copy action once public. Row-level security: the owner has full access to their own rows; any authenticated user can select public bundles, public collections, and the columns, entries, and cell values of public collections, plus any profile; no anonymous role can select any user data table; every write stays in the owner-checked sync RPCs. The `/c/:collectionId` reader view is fetched live from Supabase, offered only to signed-in users, and shows the collection name, description, and the owner's display name. A reader can sort and filter with their own ephemeral state on the same table/cards layouts, and nothing else: no row form, no Edit table, no export. A signed-out visitor gets the sign-in gate with the share link as the return target. Private, deleted, and nonexistent ids all render the same 404 page. Database tests prove the security rules: a signed-in non-owner reads a public collection and its data, cannot read a private one, cannot write, and the anonymous role reads no user data table.

**Blocked by:** Sync edits and deletes; Sort and filter collections

- [x] The collection definition modal edits visibility (guest gated) and shows the share link with a copy action when public.
- [x] Public-read RLS lets a signed-in non-owner read a public collection with its columns, entries, and values, and read no private collection; no `anon` role reads any user data table; non-owners cannot write.
- [x] `/c/:collectionId` shows name, description, and owner display name, read-only, with the reader's own ephemeral sort/filter and no editing or export.
- [x] A signed-out visitor gets the sign-in gate and lands on the share link after signing in.
- [x] A private, deleted, or missing collection shows the same 404 page.
- [x] Database security tests and rendered reader-view tests cover the above.

## Share a bundle with a signed-in reader

Design: [Share a bundle with a signed-in reader](./share-a-bundle-with-a-signed-in-reader-implementation-design.md)

**Why:** A bundle is shared as one link, and a private list inside a public bundle must stay invisible.

**What to build:** Visibility and the share link in bundle settings (gated for guests), independent of the visibility of each member collection. The `/b/:bundleId` reader view lists only the bundle's public collections as tabs — private members are not readable and never appear, not even as a locked tab — keeps the active tab in the address with fallback to the first, gives each tab the reader's own ephemeral sort/filter in the same read-only layouts, has no editing or export, links to the owner's profile, and returns the same 404 for any bundle not visible to the reader. A signed-out visitor gets the sign-in gate with the bundle link as the return target. Database security tests prove a private collection inside a public bundle is unreadable to a non-owner reader and that the public bundle's public members are readable.

**Blocked by:** Share a collection with a signed-in reader; Bundles and tabs

- [x] Bundle settings edits visibility (guest gated) and shows the share link with a copy action when public.
- [x] `/b/:bundleId` shows only the bundle's public collections as tabs, keeps the active tab in the address with fallback, and offers per-tab ephemeral sort/filter with no editing or export.
- [x] A private member collection is unreadable and never appears as a tab to a reader.
- [x] A signed-out visitor gets the sign-in gate and lands on the bundle link after signing in; any not-visible bundle shows the same 404.
- [x] Database security tests and rendered reader-view tests cover the above.

## Public profile and display name

Design: [Public profile and display name](./public-profile-and-display-name-implementation-design.md)

**Why:** A share link should show whose list it is, and an owner should be able to see and change what others see.

**What to build:** An own-profile page reachable from the menu with a display-name editor and a link to the owner's public profile. The `/u/:userId` page is visible to any signed-in user (signed-out visitors get the sign-in gate with the profile link as the return target) and lists the display name plus the user's public collections and public bundles newest first by creation time. The owner's display name on shared collection and bundle views links to that profile, and a display-name change updates everywhere the profile is shown. A nonexistent user id renders the same 404 page. Profiles are readable by authenticated users and editable only by their owner; no anonymous access.

**Blocked by:** Share a bundle with a signed-in reader

- [x] `/profile` shows the display-name editor and a link to the owner's public profile; saving updates the name.
- [x] `/u/:userId` shows the display name and the user's public collections and bundles newest first, with private items absent.
- [x] The owner name on a shared collection or bundle opens the owner's profile; a renamed display name shows the new name.
- [x] Signed-out visitors get the sign-in gate for profile routes; a nonexistent user id shows the same 404 page.
- [x] Database security tests cover profile readability for authenticated users, owner-only edits, and no anonymous access; rendered tests cover the profile pages and name links.

## Prune tombstones

Design: [Prune tombstones](./prune-tombstones-implementation-design.md)

**Why:** Departed rows and create-operation records must not accumulate forever, and pruning must not break a device that is behind.

**What to build:** A pruning routine for tombstones and create-operation records, following the OurLife approach: tombstones are pruned only behind a stream's minimum valid revision, and create-operation records are pruned after their idempotency window, advancing each stream's minimum valid revision accordingly. A client whose cursor falls behind receives `cursor_expired` and recovers through a snapshot. An operations write-up documents the pruning window, what is pruned, and what a stale client sees.

**Blocked by:** Pull remote changes into the local store

- [x] Tombstones are pruned only behind the stream's minimum valid revision, and create-operation records only after their window.
- [x] A client pulling from a pruned cursor gets `cursor_expired` and recovers with a snapshot.
- [x] Database tests prove pruning removes only eligible rows and keeps snapshot/delta consistency.
- [x] `docs/operations/tombstone-pruning.md` documents the pruning rule and the stale-client behaviour.

Implementation note: pruning a tombstoned bundle first clears `bundle_position` on any lingering tombstoned collection references, so the foreign key's `on delete set null` for `bundle_id` does not violate `collections_bundle_position_without_bundle`. Tombstones are absent from delta fields and snapshots, so the collection stream and its observable output are unchanged.

## Local test environment and smoke walkthrough

Design: [Local test environment and smoke walkthrough](./local-test-environment-and-smoke-walkthrough-implementation-design.md)

**Why:** Reader, sharing, and 404 paths can only be checked by hand against seeded data, and the whole app needs one documented pass before it can be called done.

**What to build:** A local test environment document in the OurLife style: how to start local Supabase, the seeded users (with generated display names) and the seeded public/private collections and bundles used to exercise the reader and 404 paths, the seeded limits, and a browser smoke walkthrough per feature — guest usage past the sign-in gate, building a collection with every column type, editing the definition, bundle tabs, PDF print, a share link opened as a second signed-in user, profiles, 404 for private and removed items, a guest claim, and Refresh data catching up a second device.

**Blocked by:** Refresh data and live screen updates; Limits from the single config table; Public profile and display name

- [x] Local seed data includes users, public and private collections and bundles, and enum columns usable by the reader and 404 walkthroughs.
- [x] `docs/local-test-environment.md` documents setup, seeded accounts and data, and the manual smoke walkthrough per feature.
- [x] Every smoke step matches the shipped behaviour of the completed tickets.

## PDF export with column selection

Design: [PDF export with column selection](./pdf-export-with-column-selection-implementation-design.md)

**Why:** The print dialog leaves the saved file outside the app, so export cannot open or locate its result, and the user has to hunt for it in storage. Export also needs to let the user choose which columns go into the file.

**What to build:** Replace the print view with a browser-generated PDF file download. Export on a collection or bundle opens a modal listing every column of each collection (all checked by default; for a bundle, one section per collection in tab order) with All/None controls; unchecked columns are omitted and a bundle section with no checked column is skipped entirely. Confirming formats the selected columns and every entry (filters ignored, collection sort respected, bundle sections in tab order with a page break between collections) in chunks with visible progress, builds the PDF with a lazy-loaded library, and downloads `<name>_<yyyy-mm-dd>.pdf`; a failure keeps the modal open with the selection intact and downloads nothing. No server-side generation, no print route, no custom page numbers or running headers/footers.

**Blocked by:** None — supersedes the print view ticket's export behavior

- [x] Export on a collection or bundle opens the column-selection modal with every column checked, All/None controls, and Export disabled when no column is selected.
- [x] Unchecked columns are omitted from the PDF; a bundle section with no selected columns is skipped.
- [x] Export downloads `<name>_<yyyy-mm-dd>.pdf` and closes the modal; a failure keeps the modal open with the selection intact and downloads nothing.
- [x] Export includes every entry regardless of filters, applies the collection's current or default sort, and a bundle export prints one page-broken section per collection in tab order whatever its visibility.
- [x] Large collections are formatted in chunks with visible progress while dismissal is disabled; the print view, its routes, and print CSS are removed.
- [x] Unit and rendered specs cover the pure export helpers, the PDF definition, the download helper, and the modal flows; the pdfmake chunk is lazy-loaded.

## Form and enum UX polish

Design: [Form and enum UX polish](./form-and-enum-ux-polish-implementation-design.md)

**Why:** Opening an entry or a column to edit immediately focuses the first input, `Enum` is jargon for non-technical users, and editing an enum column breaks the modal width on narrow phones.

**What to build:** Auto-focus the first field only on create (Add entry, Add column) and never on edit. Rename the user-facing enum type label to `Allowed values` while the stored type stays `enum`, falling back to `Choices` only if the longer label visibly squeezes the column list at 360px. Contain the collection definition modal and its enum value editor on phone widths: `min-width: 0` through the dialog and grid/flex chain, tighter mobile dialog padding, and per-value up/down/delete actions placed beneath the label input on narrow screens.

**Out of scope:** the dropdown restyle (custom chevron and content-sized selects) is dropped for now and tracked in [feedback](../features/feedback.md).

**Blocked by:** None — can start immediately

- [x] Opening Add entry still focuses the first field; opening Edit entry focuses no input.
- [x] Adding a column still focuses its label; editing a column focuses no input.
- [x] The enum type is labelled `Allowed values` in the type select, column list badge, and read-only column type (fallback `Choices` only if it squeezes the column list at 360px); stored type, order, ids, and sync payloads are unchanged.
- [x] Editing an enum column at 360–384px fits the phone viewport with no horizontal overflow, usable label inputs, actions beneath each input, and reachable Add value/Save; wide layout is unchanged.
- [x] Typecheck, unit/rendered specs, and the browser layout check pass.

Implementation note: the browser layout check at 360px showed `Allowed values` truncated the `Condition` column name in the list (`nameScroll` 70px vs rendered 31.8px), so the agreed fallback `Choices` is used in `COLUMN_CREATE_TYPES` and `columnTypeLabels`; the name then fits (70.4px) with no other change.

## Filters and sort on phones

Design: [Filters and sort on phones](./filters-and-sort-on-phones-implementation-design.md)

**Why:** Sort and filter controls exist only in the wide-screen table header, so on phones — where entries render as cards — a user cannot filter or change the sort at all.

**What to build:** A phone-only toolbar above the cards in the shared collection grid, shown when entries exist. Its button (`Filter & sort`, or `Sort` when no column is filterable, with the active filter count) opens a bottom sheet with a Sort by select for every column, an ascending/descending toggle, the same text starts-with inputs and enum multi-select checkbox groups as the desktop headers, Clear filters, and Done. Changes apply live through the grid's existing outputs into the parent-owned ephemeral view state, so owner collection views and both reader views need no interface changes. The sheet closes on Done, close, backdrop, Escape, resize to wide, entries emptying, or destruction, and restores focus to its trigger. Wide-screen behavior is unchanged.

**Blocked by:** None — can start immediately

- [x] On phones with entries, the toolbar opens a bottom sheet exposing sorting and every text/enum filter; without entries it is hidden; wide screens have no toolbar or sheet.
- [x] Changing Sort by sorts cards by that column ascending; the direction toggle flips ascending/descending; the sheet stays open and reflects the resolved sort.
- [x] Text filters match case-insensitively by starts-with and enum filters multi-select live; filters combine with AND, show chips with counts, and Clear filters clears filters while keeping sort.
- [x] Done, close, backdrop, Escape, resize to wide, and tab/collection changes close the sheet; state remains ephemeral and resets as before.
- [x] Rendered owner and reader specs cover the phone toolbar and sheet; existing wide-screen sort/filter and phone-card specs stay green.
- [x] Typecheck, unit/rendered specs, and the phone browser check pass.

## Back button and dialog history

Design: [Back button and dialog history](./back-button-and-dialog-history-implementation-design.md)

**Why:** Browser and phone Back navigate the underlying route instead of closing an open dialog, and bundle tab switches push history entries so both browser Back and the app Back link walk tabs backwards instead of returning to the previous screen.

**What to build:** Add a `DialogBackService` that arms a same-URL history sentinel per open dialog and keeps a stack of guards. On `popstate` only the topmost dialog's shared `handleBack()` runs (the same hierarchy as Escape: dismiss confirmation → internal sub-view → close), returning `close` or `stay`; `stay` re-arms with a fresh sentinel and `close` releases it; in-app closes remove the sentinel when it is still current. Apply it to the row form, collection definition modal (including the column form step), export modal, bundle settings (including add-collection sub-views), create collection/bundle modal forms, and the sign-in gate prompt (armed while a request is active; create collection only when not embedded). In both owner and reader bundle views, tab links use `replaceUrl` so switching tabs replaces the current history entry and Back returns to the previous screen (home when entered from home).

**Blocked by:** None — can start immediately

- [ ] Browser/phone Back while any dialog is open runs that dialog's back step (confirmation, sub-view, then close) and leaves the URL, collection, bundle tab, and entries unchanged.
- [ ] Closing a dialog by button, Escape, backdrop, save, or delete removes its sentinel; a later Back returns to the previous screen, not a dead entry.
- [ ] Stacked dialogs close top-most first (the sign-in gate over a dialog closes only the gate); embedded create collection inside bundle settings is guarded by bundle settings.
- [ ] Switching bundle tabs in owner or reader view replaces the current history entry; app Back and browser Back return to the previous screen instead of reversing through tabs.
- [ ] Service specs and rendered dialog/tab specs cover the outcomes; existing Escape, navigation, and back-navigation specs stay green.
- [ ] Typecheck, unit/rendered specs, and the phone/desktop browser check pass.
