# Implementation Design: One transaction runner for the sync repository

Source ticket: [One transaction runner for the sync repository](./tickets.md#one-transaction-runner-for-the-sync-repository)

## Context

`SyncRepository` is the single owner of the local sync database (`entities`, `outbox`, `cursors` stores), but every public operation hand-rolls its own IndexedDB transaction. `apply`, `claimScope`, `markCreateSubmitted`, `markOperationFailed`, and `reconcileEntity` (behind `acknowledgeCreate` and `retireEntity`) each repeat the `finished` guard, `oncomplete`/`onabort` wiring, `pendingReads` counting, and abort-in-catch handling; `create` and the `write`/`readOne`/`readAll` helpers are additional variants of the same ceremony.

Six copies of the same transaction lifecycle mean an atomicity or error-handling fix must be replicated six times, and each new repository operation copies the pattern again. This ticket deepens `SyncRepository` with one private transaction runner and a synchronous, map-backed transaction view. The public interface, stored record shapes, and database schema stay unchanged; callers and existing specs see no behavioral change.

## Module interface

### Public interface (unchanged)

`SyncRepository` keeps every exported type, token, and method:

- `create(ownerId: string, entities: NewEntity[]): Promise<void>`
- `apply(ownerId: string, changeSet: RepositoryChangeSet): Promise<void>`
- `claimScope(guestOwnerId: string, accountOwnerId: string): Promise<GuestClaimResult>`
- `readLive(ownerId: string, entityType: SyncEntityType): Promise<EntityRecord[]>`
- `getLive(ownerId: string, entityType: SyncEntityType, id: string): Promise<EntityRecord | null>`
- `listOutbox(ownerId: string, entityType?: SyncEntityType): Promise<OutboxOperation[]>`
- `markCreateSubmitted(ownerId: string, operationKey: string): Promise<boolean>`
- `markOperationFailed(ownerId: string, operationKey: string): Promise<void>`
- `acknowledgeCreate(ownerId, entityType, entityId, result): Promise<void>`
- `retireEntity(ownerId, entityType, entityId): Promise<void>`
- DTOs `EntityRecord`, `OutboxOperation`, `NewEntity`, `EntityPatch`, `EntityChild`, `EntityDelete`, `RepositoryChangeSet`, `GuestClaimResult`, and token `SYNC_DATABASE_NAME`.

No new exported types, DI tokens, object stores, or schema version changes (`mycollections-sync-db`, version 1, stores `entities`/`outbox`/`cursors`).

### Internal seam (private)

One private transaction runner and one map-backed view, not exported from `sync-repository.ts`:

```ts
type SyncStoreName = 'entities' | 'outbox' | 'cursors';

interface StoreLoadPlan {
    store: SyncStoreName;
    /** Omit to load every record in the store; otherwise load only these keys. */
    keys?: readonly string[];
}

interface SyncTransactionView {
    getAll<S extends SyncStoreName>(store: S): SyncStoreRecord<S>[];
    get<S extends SyncStoreName>(store: S, key: string): SyncStoreRecord<S> | undefined;
    put<S extends SyncStoreName>(store: S, record: SyncStoreRecord<S>): void;
    delete(store: SyncStoreName, key: string): void;
}

private runTransaction<T>(
    mode: IDBTransactionMode,
    loads: readonly StoreLoadPlan[],
    work: (view: SyncTransactionView) => T,
): Promise<T>;
```

Runner rules:

- Opens one IndexedDB transaction over the union of planned stores in `mode`; issues every planned `get`/`getAll` request synchronously and waits for all of them.
- When all reads finish, builds the map-backed view and calls `work(view)` synchronously. `work` must not `await`; it reads from the maps and queues `put`/`delete` calls on the underlying object stores.
- If `work` throws, the runner rejects with the thrown error and aborts the transaction.
- The promise resolves with `work`'s return value only on `transaction.oncomplete`; `transaction.onabort` rejects with `transaction.error ?? new Error(...)`; a `finished` guard makes completion/failure single-shot.
- The view's maps stay in sync with queued `put`/`delete` calls, so later steps in the same `work` (for example `apply`'s patches after creates, or `claimScope`'s deletions after inserts) observe earlier mutations.

Each public operation becomes a short work callback:

| Operation | Transaction plan | Work |
| --- | --- | --- |
| `create` | readwrite: `entities`, `outbox`; no reads | put entity records + create outbox operations |
| `apply` | readwrite: load all `entities` and `outbox` | existing create → patch → delete logic over view maps |
| `claimScope` | readwrite: load all `entities`, `outbox`, `cursors` | existing claim ordering, fresh creates, guest cleanup over view maps |
| `markCreateSubmitted` | readwrite: load single `outbox` key | if present and owned, put `{ ...operation, submitted: true, failed: false }`; return found flag |
| `markOperationFailed` | readwrite: load single `outbox` key | if present and owned, put `{ ...operation, failed: true }` |
| `acknowledgeCreate` | readwrite: load single `entities` key + all `outbox` | existing accepted/dropped merge, pending-patch preservation, max revision |
| `retireEntity` | readwrite: load single `entities` key + all `outbox` | remove entity and all its outbox operations |
| `readLive` / `listOutbox` | readonly: load all `entities` or `outbox` | existing owner/type/live filters and sort |
| `getLive` | readonly: load single `entities` key | existing owner/type/deleted filter |

`reconcileEntity`'s five-parameter callback and the separate `write` helper are deleted; `acknowledgeCreate` and `retireEntity` keep focused private work closures over the view.

## Outcomes

| Situation | Result |
| --- | --- |
| Any public write succeeds | One transaction commits; promise resolves with the same value as before (`void`, boolean, or `{ claimed }`) |
| Work throws (including a simulated `put`/`delete` failure) | Transaction aborts; no entity, outbox, or cursor change persists; promise rejects with the thrown error |
| IndexedDB aborts the transaction asynchronously | Promise rejects with the transaction error or fallback message; no partial writes |
| Read operation | Resolves after the readonly transaction completes with identical filtered/sorted results |
| `markCreateSubmitted` for a missing or other-owner key | Returns `false`; nothing written |
| `markOperationFailed` for a missing or other-owner key | Resolves; nothing written |
| `apply` with an empty change set | Resolves without opening a transaction (unchanged) |
| `claimScope` with an empty guest scope | Resolves `{ claimed: 0 }`; stores unchanged (unchanged) |
| Existing database contents and schema | Unchanged; no migration, store, or index change |

## Main path

```text
runTransaction(mode, loads, work):
    database = openDatabase()
    transaction = database.transaction(storeNames(loads), mode)

    oncomplete -> resolve(workResult)              # once
    onabort    -> reject(transaction.error ?? fallback)

    remainingReads = count of planned read requests
    for each load in loads:
        if load.keys omitted: request = store.getAll()
        else:                 for key of load.keys: request = store.get(key)
        onsuccess: put record into its loaded map
                   remainingReads -= 1
                   if remainingReads == 0: runWork()

    runWork():
        try:
            view = SyncTransactionView(loaded maps, transaction stores)
            workResult = work(view)                 # synchronous
        catch error:
            reject(error)
            abort transaction
```

```text
create(ownerId, entities):
    runTransaction('readwrite', plans = [entities, outbox], view => {
        for entity in entities: put entity record; put create outbox operation
    })

apply(ownerId, changeSet):
    if creates, patches, and deletes are all empty: return
    runTransaction('readwrite', plans = load all entities + outbox, view => {
        existing creates -> patches -> deletes logic over view
    })

claimScope(guestOwnerId, accountOwnerId):
    runTransaction('readwrite', plans = load all entities + outbox + cursors, view => {
        existing claim ordering, fresh account creates, guest cleanup
        return { claimed }
    })

markCreateSubmitted / markOperationFailed:
    runTransaction('readwrite', plan = outbox key, view => { read, update, put })

acknowledgeCreate / retireEntity:
    runTransaction('readwrite', plans = entity key + all outbox, view => { reconcile })

readLive / getLive / listOutbox:
    runTransaction('readonly', plans = all / key, view => { filter, sort })
```

## Side-effect order and invariants

- **One transaction per public operation.** Every write commits all its entity, outbox, and cursor changes together or none.
- **Reads before work, writes during work.** The runner issues all planned reads synchronously, then invokes `work` from the last read's `onsuccess` callback so queued puts/deletes remain in the same transaction.
- **No awaits inside a transaction.** `work` is synchronous by contract; any new operation declares its reads in the load plan instead of starting nested transactions.
- **Commit before resolve.** Callers never observe a resolved `create`/`apply`/`claimScope` before commit.
- **Abort is total.** A thrown error, failed request, or asynchronous abort leaves no partial state and rejects; existing fallback error messages are preserved.
- **Existing semantics are preserved.** Record fields, key formats, outbox versions, claim ordering, tombstone behavior, and read filters/sorts do not change.
- **Schema stays at version 1.** `apply` and `claimScope` keep full-store loads as today; index/query optimisation is out of scope.

## Internal seams

- **`runTransaction` (private)** — the only place that opens a transaction, wires `oncomplete`/`onabort`, loads records, and handles abort-on-throw.
- **`SyncTransactionView` (private)** — map-backed store view keeping loaded records consistent with queued puts/deletes so chained mutations in one transaction see each other.
- **Per-operation work closures** — `create`, `apply`, `claimScope`, `mark*`, `acknowledgeCreate`, `retireEntity`, and read filters stay in `SyncRepository`; `acknowledgeCreate`/`retireEntity` may share one private helper for entity ownership and outbox cleanup.
- **No new public seam**: `SyncRepository`'s existing interface remains the test surface.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `SyncRepository` public interface (Vitest + `fake-indexeddb`) | extend `ClientApp/src/app/services/sync-repository.spec.ts` | all existing create/apply/claim/read/mark/ack/retire/abort specs stay green; abort during `markCreateSubmitted` leaves the operation unchanged; abort during `acknowledgeCreate` leaves entity and outbox unchanged; abort during `markOperationFailed` leaves the operation unchanged; empty `apply` and empty `claimScope` remain no-ops |
| `SyncEngine` over `SyncRepository` (Vitest + `fake-indexeddb`) | existing `sync-engine.spec.ts` | all scenarios stay green, proving public behavior unchanged |
| `LibraryService` and `OwnerScopeService` over `SyncRepository` | existing `library.service.spec.ts`, `owner-scope.service.spec.ts` | all scenarios stay green |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run` |

## Resolved decisions

Confirmed 2026-12-28:

1. **Public interface unchanged.** No new exported types, DI tokens, or schema changes; this is an internal refactor proven by existing specs.
2. **One runner for reads and writes.** `readLive`, `getLive`, and `listOutbox` also go through `runTransaction` in `readonly` mode so only one transaction lifecycle implementation remains.
3. **Keyed loads where they already exist.** `markCreateSubmitted` and `markOperationFailed` load only their outbox key and `getLive` loads one entity key; `apply` and `claimScope` keep full-store loads as today.
4. **No new `CONTEXT.md` terms.** Domain meaning and behavior are unchanged.
