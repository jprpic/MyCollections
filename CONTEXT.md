# MyCollections Context

MyCollections helps people create and keep lists of items in their collections — vinyl records first — without an account, a network, or spreadsheet software getting in the way.

## Collections

**Collection**:
A user-owned table of entries with its own columns, a name, a description, and a visibility. A collection belongs to at most one bundle.
_Avoid_: List, table, sheet, database

**Column**:
One field of a collection, with a label, a data type (text, number, decimal, enum, date, bool), and a position from 1 to the number of columns. The initial name column is a column like any other.
_Avoid_: Field, property, attribute

**Collection definition**:
A collection's name, description, visibility, and its ordered columns, edited together in the Edit collection modal.
_Avoid_: Schema, table structure

**Enum value**:
A choice in an enum column, with a hidden internal id, a label, and an order starting at 1. An entry refers to the value by its id, so renaming the label keeps every entry's value.
_Avoid_: Option, enum item

**Entry**:
One row of a collection: a creation time and a set of cell values. Its identity is the row itself, not the form that edits it.
_Avoid_: Record, item

**Cell value**:
The value an entry has for a column, or empty. It is identified by its entry and its column.
_Avoid_: Cell, field value

**Row form**:
The single form that creates or edits an entry in full, showing every column in column order. Cells are never edited outside it.
_Avoid_: Row editor, edit dialog, grid cell edit

**Preset**:
A named, fixed set of starter columns offered as a Start from choice when creating a collection. It only pre-fills columns; nothing is locked.
_Avoid_: Template, collection type

## Bundles

**Bundle**:
An optional, named, described group of at most ten collections, presented as tabs across the top. A collection either stands alone or belongs to exactly one bundle.
_Avoid_: Group, folder, workbook

## Viewing and Export

**Default sort**:
The view a collection opens with: the first column by column order, ascending, with no filters. Sort and filter state is ephemeral and returns to the default whenever the user leaves the collection.
_Avoid_: Saved view, persisted sort

**PDF export**:
The PDF file downloaded for a collection or a bundle. Export opens a column-selection modal (all columns checked; unchecked columns omitted; a bundle section with no selected column skipped), always includes every entry regardless of the active filters, and names the file `<name>_<yyyy-mm-dd>.pdf`. A collection exports under its current or default sort; a bundle exports one section per collection in tab order, each under its default sort.
_Avoid_: Print view, print dialog, PDF report

## Ownership and Sharing

**Owner**:
The user who created a collection or bundle, and the only one who can change it. In the guest scope, the guest is the owner.
_Avoid_: Author, creator

**Reader**:
A signed-in user who is not the owner of the collection, bundle, or profile being viewed. A reader can sort and filter a shared collection or bundle and nothing else.
_Avoid_: Viewer, guest, visitor

**Visibility**:
Whether a collection or bundle is private or public. Visibility is set independently per collection and per bundle, so a public bundle can contain a private collection.
_Avoid_: Sharing level, access mode

**Share link**:
The public route to a public collection, bundle, or profile, opened by signed-in users only. Sharing is read-only.
_Avoid_: Public URL, invitation

**Profile**:
A user's public card: display name, public collections, and public bundles, visible to anyone signed in. A profile is created at first sign-in, with a display name copied from the account's given name or a generated name when the account has none.
_Avoid_: Account page, user page

**Guest**:
The local-only scope before sign-in. A guest can use every collection and bundle feature, store everything locally, and export; syncing, publishing, share links, and profiles require signing in.
_Avoid_: Anonymous user, local user, free tier

**Guest claim**:
The automatic move of a guest's local data into the signed-in account on first sign-in, so nothing the guest built is lost.
_Avoid_: Migration, import

**Not visible**:
A collection, bundle, or profile the current user may not read because it is private, deleted, or does not exist. Every such case shows the same 404 page, so a reader cannot tell private from deleted.
_Avoid_: Hidden, unavailable

**Owner scope**:
The data space a screen reads and writes: the guest scope or the signed-in account's scope. Signing out returns to the guest scope; an account's local data is never visible to the guest or to another account on the same device.
_Avoid_: Tenant, workspace, data partition

**Sign-in gate**:
The single prompt raised when a guest tries something that needs an account, naming that action and offering Sign in and Cancel. Cancelling leaves the guest exactly where they were; signing in continues the action.
_Avoid_: Login wall, auth modal, sign-up nag

## Offline Synchronization

**Unsynced change**:
A local change that has not yet been accepted by the server. It is shown at collection level only after a sync attempt fails or the device is confirmed offline; a normal fast save shows nothing and a successful acknowledgment clears it.
_Avoid_: Pending write, failed write, offline item

**Refresh data**:
The menu action that catches up on changes made on another device, re-checked automatically when the app returns to the foreground and when connectivity returns. A refresh updates open screens in place without reloading the screen or discarding an open row form.
_Avoid_: Sync now, pull to refresh, reload

**Conflict**:
What happens when the same user edits on two devices: the later write wins for the same field, and a delete always wins over a concurrent edit. A write to a column deleted elsewhere is dropped.
_Avoid_: Merge, conflict dialog

## Limits

**Limit**:
A configurable cap on the app's data: 10k entries and 10 columns per collection, 10 collections per bundle, 10 bundles per user. Hitting a limit blocks the action with a clear message and changes nothing.
_Avoid_: Quota, ceiling
