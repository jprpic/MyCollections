# Implementation Design: Trigger sync at the commit seam

Source ticket: [Trigger sync at the commit seam](./tickets.md#trigger-sync-at-the-commit-seam)

## Context

Post-commit sync scheduling is smeared across callers. `LibraryService` calls its private `notifyWritten(ownerId)` after repository writes at nineteen public-method sites, and `OwnerScopeService` separately fires `SyncEngine.requestSync(accountId)` after a committed guest claim. Both sites repeat the guest check and the fire-and-forget `catch(() => undefined)`. A write path added later can silently forget to schedule sync, and the scheduling policy has no single home.

This ticket introduces one small write module, `SyncWrites`, that owns the local write operations that must schedule sync: `create`, `apply`, and `claimScope`. Each method awaits the matching `SyncRepository` commit and then schedules `SyncEngine.requestSync` fire-and-forget for non-guest owners. `LibraryService` and `OwnerScopeService` call `SyncWrites` instead of scheduling sync themselves. `SyncRepository` stays storage-only, `SyncEngine` keeps its coalescing and guest guard, and no repository or engine interface changes.

## Module interface

### New module (`ClientApp/src/app/services/sync-writes.ts`)

```ts
@Injectable({ providedIn: 'root' })
export class SyncWrites {
    private readonly repository = inject(SyncRepository);
    private readonly syncEngine = inject(SyncEngine);

    create(ownerId: string, entities: NewEntity[]): Promise<void>;
    apply(ownerId: string, changeSet: RepositoryChangeSet): Promise<void>;
    claimScope(guestOwnerId: string, accountOwnerId: string): Promise<GuestClaimResult>;
}
```

Rules:

- `create`: if `entities` is empty, return immediately (repository no-op, no sync). Otherwise await `repository.create(ownerId, entities)`, then schedule sync for `ownerId`.
- `apply`: if `changeSet` has no creates, patches, or deletes, return immediately (repository no-op, no sync). Otherwise await `repository.apply(ownerId, changeSet)`, then schedule sync for `ownerId`.
- `claimScope`: await `repository.claimScope(guestOwnerId, accountOwnerId)`, schedule sync for `accountOwnerId` after the commit resolves, then return the `GuestClaimResult`.
- Scheduling is always fire-and-forget: non-guest owners only; `syncEngine.requestSync(ownerId)` is invoked without awaiting and its rejection is swallowed. Repository rejections propagate to the caller unchanged and never schedule sync.
- No new DI token; `SyncWrites` is a concrete root-injected module like `SyncEngine` and `SyncRepository`.

### Caller changes

- **`LibraryService` (`library.service.ts`)**: inject `SyncWrites` (`writes`); every `repository.create(...)` / `repository.apply(...)` write call becomes `writes.create(...)` / `writes.apply(...)`; delete `notifyWritten`, the `SyncEngine` injection, and the now-unused `GUEST_OWNER_ID` import. Reads keep using `SyncRepository`.
- **`OwnerScopeService` (`owner-scope.service.ts`)**: replace the `SyncRepository` and `SyncEngine` injections with `SyncWrites`; in `applyTransition`, call `writes.claimScope(GUEST_OWNER_ID, target)` then set `ownerId` to `target`; delete the direct `requestSync` call. The `GUEST_OWNER_ID` re-export stays.
- **`SyncEngine` and `SyncRepository`**: unchanged. Engine acknowledgments/retirements (`markCreateSubmitted`, `markOperationFailed`, `acknowledgeCreate`, `retireEntity`) call the repository directly and never pass through `SyncWrites`, so they cannot trigger another round.

## Outcomes

| Situation | Result |
| --- | --- |
| Account-scope `LibraryService` write commits | Repository transaction commits before the write promise resolves; `requestSync(ownerId)` scheduled once, fire-and-forget; caller does not wait on network |
| Guest-scope `LibraryService` write | Repository write commits; `requestSync` is not called; guest outbox untouched |
| `LibraryService` read or no-op update | No write, no `requestSync` |
| `apply` with no creates, patches, or deletes | No transaction, no `requestSync` |
| `create` with no entities | No transaction, no `requestSync` |
| Repository write rejects | Error propagates to caller unchanged; no `requestSync` |
| `requestSync` rejects | Rejection swallowed; committed write still resolves with its normal result |
| Guest claim to account commits | Claim transaction commits; `requestSync(accountOwnerId)` scheduled once; scope switches to the account immediately after `claimScope` returns |
| Empty guest claim (`claimed: 0`) commits | Claim transaction commits; `requestSync(accountOwnerId)` still scheduled (unchanged behavior); engine finds an empty outbox |
| Claim transaction fails | Error propagates to caller; active owner stays guest; no `requestSync` |
| Sign-out to guest | No claim, no `requestSync` |
| Overlapping writes during an active sync round | Each commit schedules `requestSync`; existing engine coalescing yields one active round plus one queued follow-up (unchanged) |
| Engine acknowledgment or retirement | Writes repository directly, not through `SyncWrites`; no re-trigger |

## Main path

```text
SyncWrites.create(ownerId, entities):
    if entities is empty: return
    await repository.create(ownerId, entities)
    schedule(ownerId)

SyncWrites.apply(ownerId, changeSet):
    if no creates and no patches and no deletes: return
    await repository.apply(ownerId, changeSet)
    schedule(ownerId)

SyncWrites.claimScope(guestOwnerId, accountOwnerId):
    outcome = await repository.claimScope(guestOwnerId, accountOwnerId)
    schedule(accountOwnerId)
    return outcome

schedule(ownerId):
    if ownerId == GUEST_OWNER_ID: return
    syncEngine.requestSync(ownerId)               # fire-and-forget
        .catch(() => undefined)

LibraryService write:
    ... build entities / patches ...
    await writes.create(ownerId, entities)        # or writes.apply(ownerId, changeSet)
    return result

OwnerScopeService transition to account:
    outcome = await writes.claimScope(GUEST_OWNER_ID, target)
    ownerId.set(target)
    return outcome
```

## Side-effect order and invariants

- **Commit before schedule.** `SyncWrites` awaits the repository write; sync is scheduled only after the transaction resolves. A rejected repository write never schedules sync.
- **Scheduling never blocks local UX.** `requestSync` is invoked without awaiting; its rejection is swallowed, so the caller gets the write result regardless of network or engine state.
- **One schedule per successful write call.** Guests are filtered before calling the engine; claims schedule the account owner, not the guest.
- **Scope switches after commit.** `OwnerScopeService` sets `activeOwnerId` in the same continuation immediately after `claimScope` returns; the scheduled round receives the account id as a parameter and does not read the scope signal.
- **No engine self-trigger.** Engine bookkeeping writes go straight to `SyncRepository`, bypassing `SyncWrites`.
- **No dependency cycle.** `SyncWrites` → `SyncRepository` + `SyncEngine`; `SyncEngine` → `SyncRepository` + `SYNC_RPC`; `LibraryService` → `SyncWrites` + `SyncRepository` (reads); `OwnerScopeService` → `SyncWrites`.
- **Existing engine behavior preserved.** Coalescing, retry, ordering, and guest no-op stay in `SyncEngine`; `SyncWrites` holds no round state.

## Internal seams

- **`SyncWrites` write interface** — the single post-commit scheduling seam (three methods: `create`, `apply`, `claimScope`).
- **`SyncWrites.schedule` (private)** — owns the guest guard and the fire-and-forget rejection swallow.
- **`SyncWrites.hasChanges` (private)** — mirrors the repository's empty-change-set no-op so a no-op `apply` does not schedule sync.
- **`LibraryService`** — keeps its public results and reads; write call sites now use `SyncWrites`.
- **`OwnerScopeService`** — keeps transition serialization and claim-before-scope-switch; delegates the write and schedule to `SyncWrites`.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `SyncWrites` interface with real `SyncRepository` (`fake-indexeddb`) and fake `SyncEngine` | new `ClientApp/src/app/services/sync-writes.spec.ts` | `create`/`apply`/`claimScope` schedule exactly once with the owner after commit; guest `create`/`apply` never schedule; `apply` with empty change set and `create` with empty entities do not schedule; repository rejection propagates without scheduling; `requestSync` rejection is swallowed and the write resolves; `claimScope` schedules the account owner and returns `{ claimed }`; `claimScope` rejection propagates without scheduling |
| `LibraryService` integration | existing `ClientApp/src/app/services/library.service.spec.ts` | existing trigger specs stay green: account write triggers once with owner, guest write and reads never trigger, no-op update does not trigger; repository spies on `create`/`apply` still observe the writes |
| `OwnerScopeService` integration | existing `ClientApp/src/app/services/owner-scope.service.spec.ts` | claim schedules sync once after commit; failed claim schedules nothing; sign-out schedules nothing; existing claim-scope spies on `SyncRepository` still observe the claim |
| `SyncEngine` direct-storage tests | existing `sync-engine.spec.ts` | unchanged and green; repository writes in engine specs do not auto-schedule because `SyncWrites` is not involved |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run` |

## Resolved decisions

Confirmed 2026-12-28:

1. **Seam is a concrete `SyncWrites` module, not a repository listener or a new DI token.** `SyncRepository` stays storage-only, the dependency graph stays acyclic (`SyncEngine` already injects `SyncRepository`), and engine specs that seed storage directly through `SyncRepository` keep working without auto-triggering rounds.
2. **Three write methods only.** `create`, `apply`, and `claimScope` are the operations that must schedule sync; `markCreateSubmitted`, `markOperationFailed`, `acknowledgeCreate`, and `retireEntity` remain engine/private write paths straight to `SyncRepository`.
3. **Guest guard lives in `SyncWrites.schedule`.** Guest writes never call `requestSync`; `SyncEngine.requestSync` keeps its own guest no-op for direct callers.
4. **Empty writes schedule nothing.** Empty `create`/`apply` mirror repository no-ops and return without scheduling; `claimScope` schedules after any committed claim, including `claimed: 0`, preserving current behavior.
5. **Fire-and-forget stays.** Scheduling never blocks the write result and swallows engine rejections; overlapping rounds remain handled by existing engine coalescing.
6. **No SQL or `CONTEXT.md` changes.** Protocol, storage, and domain meaning are unchanged.
