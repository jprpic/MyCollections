# Implementation Design: One entity graph for sync ordering

Source ticket: [One entity graph for sync ordering](./tickets.md#one-entity-graph-for-sync-ordering)

## Context

The client encodes "what depends on what, in what order" in five separate places: `hierarchyLevels` and the per-type `checkCreateDependencies`/`requireParent` switch in `SyncEngine`, `claimableEntityTypes`/`typeOrder` in `SyncRepository.claimScope`, the child lists built by `LibraryService.deleteEntry`/`deleteCollection`/`deleteColumn` and passed through `EntityDelete.children`, and the per-type parent checks and create-field whitelists in `sync_create_entity`.

This ticket adds one declarative entity graph descriptor as the client's single source for send/claim order, required and optional parent relations, create fields, and claimability. The engine, repository, and library delete paths derive from it, and delete cascades move into the repository, removing `EntityDelete.children` from the write interface. The SQL RPC's field whitelists stay the server authority and are guarded by a focused client contract test. No stored shapes, sync protocol, or user-visible behavior change.

## Module interface

### New descriptor module (`ClientApp/src/app/models/sync-entity-graph.ts`)

Pure data and types, importing only `SyncEntityType` from `./sync.model`:

```ts
export type SyncParentPresence = 'required' | 'optional';

export interface SyncParentRelation {
    entityType: SyncEntityType;
    /** The camelCase field on the child entity that holds the parent entity id. */
    field: string;
    presence: SyncParentPresence;
}

export interface SyncEntityDescriptor {
    entityType: SyncEntityType;
    /** Ascending send order; also the claim order for claimable types. */
    order: number;
    parents: readonly SyncParentRelation[];
    /** Field names accepted by sync_create_entity for this entity type. */
    createFields: readonly string[];
    /** Guest-scope entities of this type are claimed into the account scope. */
    claimable: boolean;
}

export const SYNC_ENTITY_GRAPH: Record<SyncEntityType, SyncEntityDescriptor> = {
    profile: {
        entityType: 'profile', order: 0, parents: [],
        createFields: ['displayName'], claimable: false,
    },
    bundle: {
        entityType: 'bundle', order: 1, parents: [],
        createFields: ['name', 'description', 'visibility', 'createdAt'],
        claimable: true,
    },
    collection: {
        entityType: 'collection', order: 2,
        parents: [{ entityType: 'bundle', field: 'bundleId', presence: 'optional' }],
        createFields: ['name', 'description', 'visibility', 'bundleId', 'bundlePosition', 'createdAt'],
        claimable: true,
    },
    column: {
        entityType: 'column', order: 3,
        parents: [{ entityType: 'collection', field: 'collectionId', presence: 'required' }],
        createFields: ['collectionId', 'label', 'dataType', 'position', 'enumValues', 'createdAt'],
        claimable: true,
    },
    entry: {
        entityType: 'entry', order: 4,
        parents: [{ entityType: 'collection', field: 'collectionId', presence: 'required' }],
        createFields: ['collectionId', 'createdAt'],
        claimable: true,
    },
    entry_value: {
        entityType: 'entry_value', order: 5,
        parents: [
            { entityType: 'collection', field: 'collectionId', presence: 'required' },
            { entityType: 'entry', field: 'entryId', presence: 'required' },
            { entityType: 'column', field: 'columnId', presence: 'required' },
        ],
        createFields: ['collectionId', 'entryId', 'columnId', 'value'],
        claimable: true,
    },
};
```

No DI token or registration is introduced; consumers import `SYNC_ENTITY_GRAPH` directly.

### Consumer interfaces

- **`SyncEngine` (`sync-engine.ts`)**
  - Send order: one comparator uses descriptor `order` then operation `createdAt` then operation `key` (profile 0 → bundle 1 → collection 2 → column 3 → entry 4 → entry_value 5), replacing `hierarchyLevels` and the profile/hierarchy split sorts.
  - Dependency gate: generic loop over `SYNC_ENTITY_GRAPH[entityType].parents`:
    - missing/empty/non-string parent id → `'missing'` for a required relation, `'ready'`-by-skip for an optional relation;
    - live parent with `serverRevision === null` → `'unacknowledged'`;
    - required relation whose parent is not live → `'missing'`;
    - returns the first non-ready relation in descriptor order (cells check collection, entry, column).
- **`SyncRepository` (`sync-repository.ts`)**
  - Claim order: claimable descriptors ordered by `order` (bundle 1 → collection 2 → column 3 → entry 4 → entry_value 5), then entity `fields.createdAt` string, then id; replaces `claimableEntityTypes`/`typeOrder`.
  - Delete interface: `EntityDelete` becomes `{ entityType, id }`; `EntityChild` and `EntityDelete.children` are removed. `apply` computes the cascaded live children for each delete inside its transaction from the descriptor: breadth-first over live (`!deletedLocally`) entities whose `required` parent relation points at the deleted id. The existing unsubmitted-create cancel and tombstone delete branches consume that computed child list.
- **`LibraryService` (`library.service.ts`)**
  - `deleteEntry`, `deleteCollection`, and `deleteColumn` stop pre-reading child entities and stop building `children`; they call `apply(ownerId, { deletes: [{ entityType, id }] })`. The `EntityChild` import and those child reads are removed.
- **SQL (`supabase/migrations/20261228020000_sync_create_entity.sql`)**
  - Unchanged; its create-field whitelists and parent checks remain server-side validation. A client contract test asserts descriptor `createFields` match each type's whitelist.

## Outcomes

| Situation | Result |
| --- | --- |
| Account outbox create ordering | profile → bundle → collection → column → entry → entry_value; within a type operation `createdAt` then key (unchanged) |
| Guest claim enqueue ordering | bundle → collection → column → entry → entry_value; within a type entity `fields.createdAt` then id (unchanged) |
| Required parent missing, deleted locally, or invalid id | Child create retired locally without calling the adapter (unchanged) |
| Required parent live but unacknowledged | Child deferred; check stops at the first non-ready relation in descriptor order (unchanged) |
| Optional bundle parent live but unacknowledged | Collection create deferred (unchanged) |
| Optional bundle parent missing/deleted | Collection create ready; server drops bundle membership (unchanged) |
| Delete collection | Submitted: tombstoned, delete op queued, live columns/entries/cells purged; unsubmitted: entity, children, and outbox ops removed (unchanged) |
| Delete entry or column | Submitted: tombstoned + delete op, live cells purged; unsubmitted: entity, cells, and outbox ops removed (unchanged) |
| Delete bundle | Bundle deleted; member collections remain detached via existing `LibraryService` patches (unchanged) |
| Child already marked `deletedLocally` when parent is deleted | Excluded from the live cascade (matches current `readLive`-based child queries) |
| Descriptor field lists vs SQL whitelist | Every `createFields` entry is accepted by `sync_create_entity` for that type |
| Adding/renaming a parent relation or create field | Edit the descriptor; SQL is edited only when the server it validates changes |

## Main path

```text
descriptor[type] = { order, parents: [{ entityType, field, presence }], createFields, claimable }

engine round:
    creates = listOutbox(ownerId) where kind == 'create'
    sort creates by descriptor[type].order, then createdAt, then key

    for each create:
        entity = getLive(ownerId, type, entityId)
        if entity is null: retireEntity; continue

        for relation in descriptor[type].parents:
            parentId = entity.fields[relation.field]
            if parentId is missing/empty/non-string:
                if relation.presence == 'required': return 'missing'
                continue
            parent = getLive(ownerId, relation.entityType, parentId)
            if relation.presence == 'required' and parent is null:
                return 'missing'
            if parent is live and parent.serverRevision is null:
                return 'unacknowledged'
        return 'ready'

repository claimScope:
    types = descriptors sorted by order where claimable
    guest entities filtered to claimable types sorted by type order,
        then fields.createdAt string, then id
    ... existing merge and guest cleanup ...

repository apply deletes:
    for each delete:
        children = liveCascade(view, delete.entityType, delete.id)
        ... existing unsubmitted-cancel and tombstone branches use children ...

liveCascade(view, parentType, parentId):
    children = []
    queue = [(parentType, parentId)]
    seen = { (parentType, parentId) }
    while queue not empty:
        (type, id) = queue.pop()
        for each descriptor in SYNC_ENTITY_GRAPH:
            for relation in descriptor.parents where presence == 'required'
                    and relation.entityType == type:
                for record in view.entities where record.type == descriptor.entityType
                        and !record.deletedLocally
                        and record.fields[relation.field] == id:
                    if (record.type, record.id) not in seen:
                        seen.add; children.push({ entityType: record.type, id: record.id })
                        queue.push((record.type, record.id))
    return children

library deleteEntry / deleteCollection / deleteColumn:
    apply(ownerId, { deletes: [{ entityType, id }] })    # no child queries
```

## Side-effect order and invariants

- **Descriptor ranks are total and ordered.** `order` is unique per type (profile 0 through entry_value 5), and every parent relation points to a lower-order type, so engine send order always satisfies the dependency gate.
- **First non-ready relation wins.** Dependency checking walks `parents` in descriptor order and returns immediately on the first `missing` or `unacknowledged`, preserving today's collection-before-entry-before-column behavior for cells.
- **Optional parents never retire a child.** Missing or deleted bundle membership leaves a collection ready for the server to drop; only a live unacknowledged bundle defers it.
- **Cascade follows required parents only.** Deleting a bundle does not cascade collections; existing detach patches in `LibraryService.deleteBundle` remain.
- **Cascade is atomic with the delete.** It is computed inside the same `apply` transaction from the runner's live entity view, before mutations, so a failed transaction removes no children.
- **Live-only cascade.** Children already `deletedLocally` are skipped, matching the previous `readLive` queries.
- **Behavior preserved.** Ordering, claim results, delete cleanup, and all outbox/entity shapes are unchanged.
- **SQL remains authority.** The descriptor is client configuration; the contract test guards drift against the create-field whitelists.

## Internal seams

- **`SYNC_ENTITY_GRAPH` descriptor** — single source for order, required/optional parents, create fields, and claimability.
- **`SyncEngine.checkCreateDependencies`** — generic parent-relation loop; `requireParent` and the type switch are deleted.
- **`SyncRepository.liveCascade` (private)** — descriptor-driven BFS over the transaction's live entity map; claim order derived from claimable descriptors.
- **`LibraryService` delete methods** — shrink to one `EntityDelete` without child queries.
- **SQL whitelists** — stay in SQL; guarded by a client contract test rather than shared code.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| Entity graph descriptor (pure) | new `ClientApp/src/app/models/sync-entity-graph.spec.ts` | all six types described; order ranks unique and ascending; every parent relation targets a lower-order type; collection → bundle is optional; column/entry require collection; cell requires collection, entry, column; each `createFields` list matches the keys in the corresponding `sync_create_entity` SQL validation block (read from `supabase/migrations/20261228020000_sync_create_entity.sql`) |
| `SyncEngine` over descriptor | extend `ClientApp/src/app/services/sync-engine.spec.ts` | existing ordering, parent failure deferral, retry, missing-parent retirement, cell id specs stay green; collection with a missing bundle is sent immediately; collection with a live unacknowledged bundle is deferred; ordering covers all six types |
| `SyncRepository` over descriptor | extend `ClientApp/src/app/services/sync-repository.spec.ts` | existing claim ordering spec stays green; delete calls no longer pass children; deleting a collection purges live columns, entries, and cells with their outbox ops; deleting an entry purges live cells; deleting a column purges live cells; already deleted children are not touched |
| `LibraryService` delete behavior | existing `library.service.spec.ts` | existing deleteCollection purge/tombstone specs stay green; deleteEntry/deleteColumn child purge specs stay green |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run` |

## Resolved decisions

Confirmed 2026-12-28:

1. **Descriptor location and shape.** `ClientApp/src/app/models/sync-entity-graph.ts` exports `SYNC_ENTITY_GRAPH` and its types; no DI registration.
2. **One explicit order rank.** `profile: 0, bundle: 1, collection: 2, column: 3, entry: 4, entry_value: 5`, preserving the existing observable order (profile first, column before entry) in both engine sends and guest claim enqueues.
3. **Delete cascades move into the repository.** `EntityDelete.children` and `EntityChild` are removed; the repository computes live descendants from the descriptor inside the delete transaction, and `LibraryService` stops pre-reading child records.
4. **Optional parents do not cascade.** Bundle deletion keeps its current detach patches in `LibraryService`; collections are never deleted with a bundle.
5. **SQL stays untouched.** The server keeps its per-type whitelists and checks; a focused client contract test asserts the descriptor's create fields match the migration's whitelists.
6. **No new `CONTEXT.md` terms.** Domain meaning and behavior are unchanged.
