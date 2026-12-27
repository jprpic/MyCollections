# Dynamic-Column Schema in a Generic Sync Protocol

Collections have user-defined columns, so unlike OurLife's fixed todo/shopping entities the server cannot know a row's shape. Represent everything as generic, client-identified records: bundles, collections, columns, entries, cell values, and profiles each sync as their own entity type through one protocol; every entity receives a client-generated UUID up front, and every cell value receives a deterministic id derived from its entry and column pair. The server validates each cell value against the stored column definition (type, enum membership) and enforces limits on every write, instead of having a per-type SQL branch.

Client-generated ids are what make offline-first work with cross-entity references: a collection can reference its bundle, a cell can reference its entry and column, all before the first server round-trip. Deterministic cell ids mean two devices writing the same cell converge on one record rather than creating duplicates. The generic protocol also means adding an entity type later does not mean writing a new RPC family.

## Considered Options

- **One JSONB document per collection** (columns and entries in one record): rejected because a whole-collection document collides constantly across devices and defeats the per-cell last-write-wins rule.
- **A real Postgres table per collection**: rejected because a schema-per-collection backend is a database admin tool, not this app, and Supabase migrations cannot be driven by user taps.
- **Per-type validation RPCs like OurLife**: rejected as a maintenance dead end for an open-ended column set; one generic protocol with server-side validation against stored column definitions carries the same guarantees.

## Guardrails

- Cell writes against a deleted column, entry, or collection are answered as dropped, not rejected, so a stale client retires the local write instead of retrying forever.
- A create that lands on an existing live entity id re-applies as a last-write-wins update, so two devices creating the same cell converge.
- Column type is immutable after creation; changing it means delete and re-add.
- Deletes cascade down the hierarchy: collection → columns, entries, cells; column → cells; entry → cells; bundle → detach collections.

## References

- Feature spec: [MyCollections](../features/my-collections.md)
- Domain rules in [CONTEXT.md](../../CONTEXT.md): Entry, Cell value, Enum value, Conflict.
