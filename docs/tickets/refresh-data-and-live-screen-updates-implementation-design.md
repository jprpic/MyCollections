# Implementation Design: Refresh data and live screen updates

Source ticket: [Refresh data and live screen updates](./tickets.md#refresh-data-and-live-screen-updates)

## Context

`SyncEngine` can push (`requestSync`, triggered after commits by `SyncWrites`) and pull (`pull(ownerId)`), and `SyncRepository.applyPull` already merges deltas/snapshots and advances cursors atomically. What is missing is freshness orchestration and feedback:

- Nothing runs on startup, foreground return, or connectivity return; the menu has only **Reload app**.
- Nothing bumps a generation after a pull settles, so open screens never show remote changes in place.
- A failed outbox operation is persisted (`OutboxOperation.failed`) but never surfaced: no sync state in the menu, no collection-level unsynced marker, no retry.
- `OwnerScopeService` is the spec's "scope and sync orchestration service" and already owns scope resolution, the guest claim, and session restore; it is the natural home for `refreshData()`, `refreshVersion`, and sync state.

## Module interface

### 1. Sync feedback helper — `src/app/utils/sync-feedback.utils.ts` (new, pure)

```ts
export type SyncState = 'synced' | 'pending' | 'failed'; // also exported from models/sync.model.ts

export const SYNC_OFFLINE_MESSAGE = 'Offline. Changes are saved on this device.';
export const SYNC_FAILED_MESSAGE = 'Not synced yet. Changes are saved on this device.';
export const SYNC_PENDING_MESSAGE = 'Saving changes…';
export const SYNC_SYNCED_MESSAGE = 'All changes saved';
export const SYNC_LOCAL_ONLY_MESSAGE = 'Saved on this device only';

export function isConfirmedOffline(): boolean; // navigator.onLine === false

export function summarizeSyncState(operations: readonly { failed: boolean }[]): SyncState;
// any failed -> 'failed'; any operation -> 'pending'; none -> 'synced'

export function describeSyncState(input: { state: SyncState; offline: boolean }):
    { unsynced: boolean; message: string };
// unsynced = state === 'failed' || (state === 'pending' && offline)
// message = '' when not unsynced; offline ? SYNC_OFFLINE_MESSAGE : SYNC_FAILED_MESSAGE

export function describeMenuSyncState(input: {
    signedIn: boolean; state: SyncState; offline: boolean;
}): string;
// !signedIn -> SYNC_LOCAL_ONLY_MESSAGE
// offline && (pending || failed) -> SYNC_OFFLINE_MESSAGE
// failed -> SYNC_FAILED_MESSAGE; pending -> SYNC_PENDING_MESSAGE; else SYNC_SYNCED_MESSAGE
```

### 2. `OwnerScopeService` — `src/app/services/owner-scope.service.ts`

```ts
export const REFRESH_TIMEOUT_MS = 10_000; // exported for fake-timer specs
export type RefreshOutcome = 'guest' | 'refreshed' | 'failed' | 'timed-out';

readonly activeOwnerId: Signal<string>;       // unchanged
readonly refreshVersion: Signal<number>;      // +1 when a refresh pass settles for the still-active owner
readonly syncVersion: Signal<number>;         // mirrors SyncEngine.syncVersion (push round settlements)
readonly syncState: Signal<SyncState>;        // active account's outbox state; 'synced' for guest
readonly offline: Signal<boolean>;            // navigator.onLine === false, updated from online/offline events

refreshData(): Promise<RefreshOutcome>;
```

- `refreshData()` returns the shared in-flight **bounded** promise to overlapping callers (in-flight slot set synchronously before the first `await`, cleared when the bounded promise settles, timeout included).
- Guest: resolves `'guest'` without calling the engine, bumping versions, or prompting. Only the menu action gates with the sign-in gate.
- Signed-in pass: `resolveOwnerId()` → `SyncEngine.requestSync(ownerId)` (flush queued/failed writes, reusing operation ids) → `SyncEngine.pull(ownerId)` (all six streams). Resolves `'refreshed'`, or `'failed'` on any error; never rejects.
- Bounded by `REFRESH_TIMEOUT_MS`: a hung pass resolves `'timed-out'` and releases the slot so a later trigger starts a fresh pass; the earlier pass is left to settle and still bumps `refreshVersion` when it does, provided the refreshed owner is still active.
- `refreshVersion` increments once per settled pass (success or failure), never for guest, never if the active owner changed during the pass.
- Triggers: (a) scope transition to an account (`applyTransition` after setting `ownerId`, fire-and-forget — never awaited, to avoid a resolve/transition deadlock), (b) `visibilitychange` → visible, (c) window `online` (also clears `offline`, then refreshes), (d) menu **Refresh data**. Window `offline` sets `offline = true`. Listeners removed on destroy.
- `syncState` is re-read asynchronously from `SyncRepository.listOutbox(ownerId)` + `summarizeSyncState` whenever `activeOwnerId`, `syncVersion`, `refreshVersion`, or `offline` changes; latest read wins per owner; guest is always `'synced'`. No new persistence: status is derived, never stored.

### 3. `SyncEngine` — `src/app/services/sync-engine.ts`

```ts
readonly syncVersion: Signal<number>; // +1 in runRound's finally (success or failure); guest never runs a round
```

`pull` does not bump `syncVersion`; `refreshData` owns `refreshVersion` for pull settlements.

### 4. `LibraryService` — `src/app/services/library.service.ts`

```ts
getCollectionSyncState(collectionId: string): Promise<SyncState>;
```

- Guest → `'synced'`.
- Reads the active owner's outbox and keeps operations belonging to the collection: operations on the collection itself; operations on columns/entries/entry values whose record's `collectionId` matches (resolved via `SyncRepository.getRecord`, including locally tombstoned records); bundle and profile operations never count.
- Returns `summarizeSyncState(belonging)`.

### 5. `AppMenuComponent` — `src/app/components/app-menu/*`

- Injects `OwnerScopeService` and `SignInGateService`.
- `syncMessage = computed(() => describeMenuSyncState({ signedIn: !!auth.user(), state: ownerScope.syncState(), offline: ownerScope.offline() }))`, rendered as a `role="status"` line in the panel.
- Adds a **Refresh data** row (`data-menu-action="refresh"`, disabled while `refreshing()`, label `Refresh data` / `Refreshing…`) before **Reload app**. Reload app stays independent and never refreshes.
- Refresh handler: `await signInGate.ensureSignedIn('Refresh data')`; only on `'signed-in'` does it `await ownerScope.refreshData()`. `'cancelled'`/`'redirected'` return without error. `'failed'` → quiet `role="alert"` message ("Could not refresh data. Check your connection and try again."); `'timed-out'` → "Refreshing took too long. Your saved data is still shown." Error clears on toggle and on the next attempt. Passive triggers are silent.

### 6. Page contracts

- **`CollectionViewComponent`** (`collection-view.ts/html/css`):
  - New effect on `ownerScope.refreshVersion()` (skip `0`) → silent `reloadInPlace()`; new effect on `ownerScope.syncVersion()` (skip `0`) → `refreshSyncState()`.
  - `syncState = signal<SyncState>('synced')`; `unsyncedMarker = computed(() => describeSyncState({ state: syncState(), offline: ownerScope.offline() }))`.
  - `reloadInPlace()`: bumps the shared `loadGeneration` (latest read wins), re-reads `getCollection`, `listEntries`, and `getCollectionSyncState`; applies details/entries/status only if current; reconciles `viewState` with the new columns (`reconcileViewState`) without resetting sort/filter; leaves `definitionOpen`, `rowForm` (including its draft), and other UI state untouched; closes the row form only if the entry it edits no longer exists; if the collection disappeared, closes forms and shows the not-found page; never emits `loaded` (no redirect/navigation on refresh); on failure keeps visible details/entries/status with no error banner, falling back to a full `load` if nothing was ever loaded.
  - Initial load and post-write/post-definition reads also read `getCollectionSyncState` (and bump `loadGeneration` so a pending read cannot overwrite a local write).
  - Header renders, when `unsyncedMarker().unsynced`: `.unsynced-marker` (`role="status"`) with the message and a `.unsynced-retry` button (`Retry` / `Retrying…`). `retrySync()` awaits `ownerScope.refreshData()` then re-reads status; never throws.
- **`BundlePageComponent`**: effect on `refreshVersion` → existing `reloadDetails()` made latest-wins (bump `loadGeneration`); keeps settings modal open and active tab when still present, falls back to the first tab / replaces URL when the active tab vanished (existing rule), keeps visible details on failure.
- **`HomePageComponent`**: effect on `refreshVersion` → silent reload (`loadGeneration` guard): success replaces `items` and clears `loadError`; failure keeps `items` and does not set `loadError`; `loaded` is never reset; create form state/drafts untouched.
- **`CollectionPageComponent`**: unchanged (refresh does not emit `loaded`, so no bundle redirect).

## Outcomes

### Or orchestration

| Situation | Result |
| --- | --- |
| Guest, passive trigger (startup/resume/online) | Resolves `'guest'`; no engine calls, no version bump, no prompt |
| Guest taps **Refresh data** in the menu | Sign-in gate prompt names "Refresh data"; **Cancel** → menu stays open, no refresh; local password sign-in completes → `'signed-in'` → account refresh runs; Google → `'redirected'`, no in-place refresh |
| Signed-in refresh succeeds | Pending/failed outbox writes pushed, then all six streams pulled; resolves `'refreshed'`; `refreshVersion` +1 once |
| Pull fails (one stream or several) | Resolves `'failed'` without throwing; partial merges stay; `refreshVersion` +1 so screens show what arrived; manual menu shows the failure, passive triggers stay silent |
| Push operation fails, pull succeeds | Resolves `'refreshed'`; failed operation stays in outbox; menu/marker show not synced |
| Pass hangs past timeout | Callers resolve `'timed-out'`; slot released so a later trigger starts fresh; late pass still bumps `refreshVersion` when it settles for the still-active owner |
| Startup with restored account session | Claim (if any) runs, then one refresh starts after the transition to the account |
| App returns to foreground / connectivity returns | One refresh starts (hidden transitions and `offline` event do not refresh) |
| Overlapping triggers (startup + visible + online + menu) | One pass; every caller gets the same outcome; each stream pulled once |
| Sign-out during a refresh pass | Pass settles; `refreshVersion` is not bumped for the former owner |

### Sync state and collection marker

| Situation | Result |
| --- | --- |
| Local save online, acknowledge fast | No marker at any point; menu shows "All changes saved" |
| Sync attempt fails while online | Collection status `'failed'`; marker "Not synced yet…" with Retry; menu shows the same message |
| Pending or failed changes with device confirmed offline | Marker "Offline…" with Retry; menu shows the offline message |
| Pending changes, online, no failure yet | No marker; menu shows "Saving changes…" |
| Retry succeeds | `syncVersion`/`refreshVersion` re-read shows `'synced'`; marker clears; menu shows "All changes saved" |
| Retry fails or times out | Marker stays; Retry re-enables |
| Guest scope | No marker; menu shows "Saved on this device only" |
| Pending ops on a column, entry, or cell value | Counts toward that collection; other collections, bundles, and profile do not |

### Open screens after a refresh settles

| Situation | Result |
| --- | --- |
| Remote collection/bundle/entry changes | Open collection view (standalone or tab), bundle view, and home list re-read in place; no navigation, reload, or loading flash |
| Sort/filter active | Preserved; reconciled only if the sorted column or filtered enum value vanished |
| Row form open with a draft | Form stays open, draft kept; remote values appear on other rows; form closes only if its edited entry was removed remotely |
| Definition modal, bundle settings, home create form open | Stay open with their drafts |
| Active bundle tab removed remotely | Bundle view falls back to the first tab (existing URL fallback); otherwise the route is unchanged |
| Open collection removed remotely | Not-found page rendered (forms close) |
| Silent re-read fails | Visible content kept, no error banner |
| Refresh settles while a local write re-read is in flight | Latest read wins; the local write result is not overwritten by an older read |

## Main path

```text
OwnerScopeService.applyTransition(target):
    target == guest -> ownerId = guest; return
    ownerId == target -> return
    await writes.claimScope(guest, target)      # push scheduled fire-and-forget
    ownerId = target
    void refreshData()                          # startup / post-sign-in trigger, never awaited here

OwnerScopeService.refreshData():
    if inFlight exists: return it
    pass = runRefreshPass()
    bounded = race(pass, REFRESH_TIMEOUT_MS -> 'timed-out')
    inFlight = bounded; clear inFlight when bounded settles
    return bounded

runRefreshPass():
    owner = await resolveOwnerId()
    if owner == guest: return 'guest'
    try:
        await syncEngine.requestSync(owner)     # flush queued and failed writes
        await syncEngine.pull(owner)            # pull every stream
        return 'refreshed'
    catch:
        return 'failed'
    finally:
        if activeOwnerId() == owner: refreshVersion++

triggers:
    visibilitychange (visible) -> void refreshData()
    online -> offline = false; void refreshData()
    offline -> offline = true
    menu Refresh data -> gate.ensureSignedIn('Refresh data'); if 'signed-in': outcome = await refreshData(); report failed/timed-out

OwnerScopeService sync-state effect:
    watch activeOwnerId, syncEngine.syncVersion, refreshVersion, offline
    guest -> syncState = 'synced'
    else -> ops = repository.listOutbox(owner); if still current: syncState = summarizeSyncState(ops)

CollectionView.reloadInPlace():
    token = ++loadGeneration
    (details, entries, status) = await (getCollection, listEntries, getCollectionSyncState)
    if token stale: discard
    if details == null: close forms; notFound = true; return
    details, entries, syncState = fresh
    viewState = reconcileViewState(details.columns, viewState)   # sort/filter kept
    if row form edits an entry no longer present: close row form   # create-mode form and drafts untouched
    (no loading state, no navigation, no emitted outputs)

CollectionView marker:
    descriptor = describeSyncState({ state: syncState(), offline: ownerScope.offline() })
    show marker only when descriptor.unsynced; Retry -> await ownerScope.refreshData(); re-read status
```

## Side-effect order and invariants

- **Push before pull.** A refresh pass fully awaits `requestSync` (which coalesces with any active round as a follow-up) before pulling, so this device's queued writes are acknowledged before deltas merge, matching OurLife's outbox-then-pull order and the sync protocol. Pulls still merge and advance cursors only through `SyncRepository.applyPull`'s existing transaction; refresh adds no persistence of its own.
- **Scope transition never awaits refresh.** `applyTransition` starts `refreshData()` fire-and-forget after setting `ownerId`; awaiting it inside the transition would deadlock with `resolveOwnerId()`.
- **Bounded and non-rejecting.** `refreshData()` always settles within `REFRESH_TIMEOUT_MS` and never rejects. The in-flight slot is set synchronously and cleared on bounded settlement; a timed-out underlying pass may still settle later and bump `refreshVersion` only if its owner is still active.
- **Version rules.** `refreshVersion` increments at most once per settled pass; `syncVersion` increments once per push round settlement (success or failure); guest never bumps either. Local writes and acknowledgments never bump `refreshVersion`; acknowledgment re-reads status through `syncVersion`.
- **Status is derived, not stored.** Sync state always comes from the current outbox read; async reads are owner/generation guarded so a stale read never overwrites a newer state or another owner's state. Guest is always `'synced'`.
- **Marker honesty.** The marker only shows when `failed`, or `pending` with the device confirmed offline. Online pending writes never flash a marker. Acknowledgment clears it only after a fresh status read — no optimistic hiding.
- **Refresh never disturbs UI state.** Silent re-reads never set loading, clear lists, show error banners, reset sort/filter, close the row form/definition/bundle settings/home create form, or navigate. Only an actually removed target (collection, edited entry, active bundle tab) changes what is shown, using the existing not-found/tab-fallback rules.
- **Visible failure is the menu's job.** Passive trigger outcomes are ignored; the menu action reports `'failed'`/`'timed-out'` quietly and re-enables.

## Internal seams

- `sync-feedback.utils.ts` — all sync-state wording and marker-visibility rules, pure and unit-testable.
- `OwnerScopeService` private `runRefreshPass`, `boundRefresh`, `readSyncState`, `handleVisibilityChange`, `handleOnline`, `handleOffline`; existing auth effect and `applyTransition` gain the startup trigger only.
- `SyncEngine.syncVersion` — the single settlement counter; no engine round logic changes.
- `LibraryService.getCollectionSyncState` with a private `belongsToCollection` helper (outbox operation → collection ownership).
- `CollectionViewComponent` shared `loadGeneration` token used by full load, silent refresh, post-write entry reload, and definition changes; `retrySync`.
- `BundlePageComponent.reloadDetails` reused by refresh; `HomePageComponent` silent reload; `AppMenuComponent.refreshData` handler.
- No new DI tokens, services, SQL migrations, or `SyncRepository`/`SyncWrites` interface changes.

## Test seam and matrix

Highest seams: `OwnerScopeService` public interface (fake `SyncEngine` + `fake-indexeddb` repository), `LibraryService` with `fake-indexeddb`, and rendered component specs with stubbed services/signals.

| Spec | Scenarios |
| --- | --- |
| `sync-feedback.utils.spec.ts` | Summaries (none/queued/failed); marker visible only on failed or pending+offline; offline message priority; menu labels for guest/synced/pending/failed/offline |
| `owner-scope.service.spec.ts` | Startup account transition triggers refresh; guest `refreshData` → `'guest'` with no engine calls/version bump; concurrent callers share one pass and outcome; pull failure → `'failed'` + version bump + next trigger allowed; timeout with fake timers → `'timed-out'`, slot released, late settle still bumps, new trigger starts a new pass; visibility visible triggers / hidden does not; `online` clears offline and refreshes, `offline` sets offline; owner change during pass skips version bump; `syncState` reflects outbox after `syncVersion`/refresh, guest stays synced; push-before-pull order |
| `sync-engine.spec.ts` | `syncVersion` increments after successful and failing push rounds; guest `requestSync` never bumps |
| `library.service.spec.ts` | `getCollectionSyncState` synced/pending/failed for own, column, entry, and cell ops; ignores other-collection, bundle, and profile ops; guest → synced |
| `app-menu.spec.ts` | Refresh data and Reload app are separate rows; refresh gates with "Refresh data" then calls `refreshData`; busy/disabled while pending; cancel does not refresh; failed/timed-out show quiet alert; reload never refreshes; sync-state line for guest/synced/pending/failed/offline |
| `collection-page.spec.ts` (rendered) | `refreshVersion` bump updates entries/name in place with no loading flash; sort/filter preserved; open row form with typed draft preserved; form closes only when its entry is deleted; not-found when collection disappears; silent re-read failure keeps content; marker hidden when synced or pending-online, shown on failed and pending-offline with Retry; Retry calls `refreshData` and clears when status turns synced; guest never shows marker |
| `bundle-page.spec.ts` | Refresh updates tabs in place, keeps active tab and open settings, falls back to first tab when active removed, keeps details on failure |
| `home-page.spec.ts` | Refresh updates list in place without loading state and keeps create-form draft; silent failure keeps items |
| `app.spec.ts` | Shell/menu still renders and runs Reload app with the new menu dependencies |

Plus `npm run typecheck` and `npx vitest run` from `ClientApp`.

## Open decisions

None blocking. Two chosen defaults, taken as approved:

1. **`refreshData()` pushes then pulls.** The ticket names pulling, but the marker's Retry and connectivity-return triggers must also flush pending/failed outbox operations; awaiting `requestSync` before `pull` matches OurLife's refresh pass and still satisfies "pulls all entity types under a timeout".
2. **Marker lives on the collection view only** (standalone or inside a bundle tab), not on home list cards or bundle rows; the collection view is the "collection level" screen, and bundles have no defined sync state. `CONTEXT.md` already defines **Unsynced change** and **Refresh data** consistently with this design, so no glossary change is planned.
