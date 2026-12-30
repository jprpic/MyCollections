# Implementation Design: Back button and dialog history

Source ticket: [Back button and dialog history](./tickets.md#back-button-and-dialog-history)

## Context

Two related history problems from the [usability feedback](../features/feedback.md):

1. **Back does not close dialogs.** Dialogs are plain overlays with no browser-history entry. Pressing the phone or browser Back button while a dialog is open pops the underlying route instead: on a bundle's second tab, opening `Edit collection` and pressing Back both closes the modal (because the collection id input changes) and navigates to the first tab; on a standalone collection it leaves the collection entirely. The same gap exists for the row form, export modal, bundle settings, create collection/bundle modal forms, and the sign-in gate prompt.
2. **Bundle tab switches pollute history.** Tab links in [bundle-page.html](../../ClientApp/src/app/components/bundle-page/bundle-page.html) and [reader-bundle-page.html](../../ClientApp/src/app/components/reader-bundle-page/reader-bundle-page.html) use plain `routerLink`, pushing a history entry per tab switch. The in-app `app-back-link` delegates to `BackNavigationService.goBack`, which calls `Location.back()`, so it walks the tabs in reverse instead of returning to the screen the user came from (home when they came from home). Browser Back has the same problem.

Resolved decisions: browser Back closes every dialog (following the same hierarchy as Escape); bundle tab switches replace the current history entry so Back returns to the previous screen, which is the standard behavior.

## Module interface

### New `DialogBackService` — `ClientApp/src/app/services/dialog-back.service.ts`

A root-provided service that owns history sentinels for open dialogs. It keeps a stack of active guards, one `popstate` listener, and pushes/removes a same-URL sentinel entry per guard.

```ts
export type DialogBackOutcome = 'close' | 'stay';

export interface DialogBackGuard {
    /** Releases the guard; called automatically when the supplied DestroyRef destroys. */
    dispose(): void;
}

@Injectable({ providedIn: 'root' })
export class DialogBackService {
    /**
     * Arms a Back guard for an open dialog. `onBack` is invoked only for the
     * topmost guard when its sentinel is popped by the browser Back action.
     * It returns 'close' when the dialog is closing because of Back, or 'stay'
     * when Back was consumed inside the dialog (internal view, confirmation,
     * busy refusal) and the dialog remains open.
     */
    guard(onBack: () => DialogBackOutcome, destroyRef?: DestroyRef): DialogBackGuard;
}
```

Rules:

- Arming assigns a unique marker id, pushes a same-URL history entry whose state spreads the existing `history.state` (preserving Angular's `navigationId`) plus a private marker key with that id, adds the guard to the stack, and attaches the single `popstate` listener when the stack becomes non-empty.
- On `popstate`, only the topmost guard responds. If the current `history.state` still carries the top guard's marker, the event is not its sentinel being popped (for example, a programmatic sentinel removal) and it does nothing. Otherwise it calls the top guard's `onBack`:
  - `'stay'` — push a fresh sentinel with a new marker id for the same guard, keeping it guarded.
  - `'close'` — release the guard without touching history (the sentinel was already popped); if the dialog component is since destroyed, its `DestroyRef` disposal is a no-op.
- Releasing a guard removes it from the stack (detaching the listener when empty). If it was the top guard and the current history entry still carries its marker, call `history.back()` to remove the sentinel. This covers in-app closes (close button, Escape, save/delete, backdrop) where the component is destroyed while its sentinel is still current.
- `dispose()` and `DestroyRef` disposal release the guard idempotently. Guards close in stack order; a lower dialog never closes while a higher one is open.
- The service never changes the URL and never navigates. Because sentinel URLs equal the page URL, the router sees a same-URL `popstate` and ignores it (`onSameUrlNavigation: 'ignore'`), and `BackNavigationService` sees no navigation.

### Dialog components

Every dialog mirrors its existing Escape behavior in one `handleBack(): DialogBackOutcome` method used by both the Escape handler and the guard, and registers the guard in `ngOnInit` (or when the gate prompt becomes visible):

| Component | `handleBack` | Registration |
| --- | --- | --- |
| `RowFormComponent` | busy → `stay`; delete confirmation → cancel and `stay`; otherwise cancel and `close` | `ngOnInit` |
| `CollectionDefinitionModalComponent` | busy → `stay`; delete confirmations → clear and `stay`; column form's delete confirmation → dismiss and `stay`; column view → back to list and `stay`; otherwise close and `close` | `ngOnInit` |
| `ExportModalComponent` | generating → `stay`; otherwise close and `close` | `ngOnInit` (already there) |
| `BundleSettingsComponent` | busy → `stay`; delete confirmation → cancel and `stay`; sub-view (`new-collection`, `pick-collection`) → back to main and `stay`; otherwise close and `close` | `ngOnInit` (already there) |
| `CreateCollectionFormComponent` | only when `!embedded()`; submitting → `stay`; otherwise cancel and `close` | `ngOnInit` when not embedded |
| `CreateBundleFormComponent` | submitting → `stay`; otherwise cancel and `close` | `ngOnInit` |
| `SignInGatePromptComponent` | busy → `stay`; otherwise `gate.cancel()` and `close` | an effect on `gate.request()`: arm when a request appears, dispose when it clears (the component is always mounted) |

`CreateCollectionFormComponent` embedded inside bundle settings is not a separate dialog; the bundle settings guard owns that back step (back returns to the main settings view).

### Bundle tabs

Add `[replaceUrl]="true"` to the tab `routerLink` anchors in `bundle-page.html` and `reader-bundle-page.html`. `BackNavigationService` already treats a `replaceUrl` navigation as replacing the top visited screen, so its visited stack remains `[previous screen, bundle]` and `goBack` returns to the previous screen. Browser history likewise has one bundle entry regardless of tab switches.

## Outcomes

| Situation | Result |
| --- | --- |
| Browser/phone Back with a dialog open | The dialog's back step runs; the URL and underlying screen do not change |
| Back on Edit collection while editing a column | First Back returns to the column list (modal stays, guard re-armed); second Back closes the modal; screen unchanged |
| Back while a delete/keep confirmation is showing | Confirmation cancels (same as Escape); dialog stays and guard re-arms |
| Back while a dialog is busy or exporting | Ignored (same as Escape); dialog stays and guard re-arms |
| Back with the sign-in gate prompt over another dialog | Gate closes/cancels only; the lower dialog stays open and guarded |
| Close dialog via button, Escape, backdrop, save, or delete | Dialog closes and its sentinel is removed from history; pressing Back afterwards returns to the previous screen rather than a dead entry |
| Standalone collection, open row form or Edit collection, press Back | Modal closes; collection stays open with its entries and state |
| Bundle second tab, open Edit collection, press Back | Modal closes; still on the second tab; does not jump to the first tab |
| Switch bundle tabs in either owner or reader view | URL updates and replaces the current history entry; history and `BackNavigationService` visited stack grow by one screen, not per tab |
| Bundle entered from My collections, then Back | App Back link and browser Back return to My collections |
| Bundle opened directly, then Back | App Back falls back to My collections as before; browser Back follows normal browser behavior |
| Tab switch then open a dialog then Back | Back closes the dialog; another Back leaves the bundle to the previous screen |
| Refresh data / foreground refresh while a dialog is open | Existing in-place refresh behavior unchanged; dialog guard untouched |

## Main path

```text
open dialog:
    handleBack() returns 'close' | 'stay'   # same logic as Escape
    dialogBack.guard(handleBack, destroyRef)

guard(onBack, destroyRef):
    g = { markerId: newId(), onBack, active: true }
    stack.push(g)
    attach popstate listener if first guard
    pushSentinel(g)
    destroyRef.onDestroy(() => release(g))
    return { dispose: () => release(g) }

pushSentinel(g):
    g.markerId = newId()
    history.pushState({ ...(history.state ?? {}), [GUARD_KEY]: g.markerId }, '')

onPopState():
    top = stack.at(-1)
    if top is null: return
    if history.state?.[GUARD_KEY] == top.markerId: return   # not our sentinel popping
    outcome = top.onBack()
    if !top.active: return                                    # closed during callback
    if outcome == 'stay':
        pushSentinel(top)
    else:
        release(top)

release(g):
    if !g.active: return
    wasTop = stack.at(-1) == g
    g.active = false
    remove g from stack
    if stack is empty: detach popstate listener
    if wasTop and history.state?.[GUARD_KEY] == g.markerId:
        history.back()                                        # in-app close removes sentinel

bundle tab link:
    routerLink + [replaceUrl]="true"
```

## Side-effect order and invariants

- Every open dialog has exactly one sentinel entry above its page entry. Back consumes that entry; `'stay'` re-arms with a new one; `'close'` or in-app close removes it. No dialog changes the URL.
- Sentinel history state always spreads the existing state so Angular's `navigationId` is preserved; popped sentinels have the same URL as the page, so the router ignores the same-URL navigation and `BackNavigationService`'s visited list is unaffected.
- Dialog `handleBack` and the Escape handler share one method per component; they cannot drift. The back step hierarchy matches Escape: dismiss confirmation → internal sub-view → close.
- On back-initiated close the sentinel is already popped before the guard is released, so no extra `history.back()` is issued. On in-app close the component is destroyed first; the `DestroyRef` release pops the sentinel only when it is still the current top entry.
- Stacked dialogs close top-most first: a `popstate` invokes only the top guard; lower guards stay armed with their entries intact. (Current UI stacks at most the sign-in gate over one dialog.)
- The persistent sign-in gate prompt arms only while `gate.request()` is non-null and disposes when it clears, so no sentinel exists while the gate is hidden.
- Bundle tab switches always replace the current entry; no tab click adds a history entry or a visited screen. `BackNavigationService` itself is unchanged.
- No persistence, sync, or schema changes.

## Internal seams

- **`DialogBackService`** — owns the guard stack, marker key, sentinel push/remove, the single `popstate` listener, and `DestroyRef` disposal. This is the only place that touches history for dialogs.
- **Dialog components** — each owns one `handleBack()` shared by Escape and the guard; registration is a one-liner in `ngOnInit` (or the gate request effect for the sign-in prompt).
- **`bundle-page.html` / `reader-bundle-page.html`** — tab links opt into `replaceUrl`; no router or navigation-service changes.
- Existing `BackNavigationService`, `Router` configuration, and dialog outputs remain untouched.

## Test seam and matrix

| Seam | Spec | Scenarios |
| --- | --- | --- |
| `DialogBackService` unit tests with jsdom history + `PopStateEvent` | new `src/app/services/dialog-back.service.spec.ts` | Guard pushes a same-URL sentinel preserving existing state; a `popstate` with the sentinel still current does nothing; a popped sentinel calls `onBack`, `'close'` releases without re-pushing, `'stay'` re-arms with a fresh marker; `dispose()`/`DestroyRef` release without touching history when the sentinel is not current and call `history.back()` when it is; two stacked guards only invoke the top guard and a second back invokes the lower guard; listener is removed when the stack empties; disposal is idempotent |
| Rendered owner collection view with fake `LibraryService` and real router | extend `src/app/components/collection-page/collection-page.spec.ts` | Opening the row form and simulating Back closes it while the route and entries stay; opening Edit collection, entering a column form, first Back returns to the column list and re-arms, second Back closes the modal, route unchanged; delete confirmation cancels on Back; closing via the close button removes the sentinel (spy `history.back`) |
| Rendered bundle settings | extend `src/app/components/bundle-settings/bundle-settings.spec.ts` | Back on a sub-view returns to main and re-arms; Back at main closes the dialog; existing Escape behavior stays the same |
| Rendered export modal | extend `src/app/components/export-modal/export-modal.spec.ts` | Back is ignored while generating and stays guarded; Back in the selecting phase closes the modal |
| Rendered create forms and sign-in gate | extend `src/app/components/home-page/home-page.spec.ts` and `src/app/components/sign-in-gate-prompt/sign-in-gate-prompt.spec.ts` | Back closes the create collection/bundle modal; embedded create collection does not register its own guard; the gate prompt arms when a request appears, cancels on Back, and releases when the request clears |
| Rendered bundle tabs | extend `src/app/components/bundle-page/bundle-page.spec.ts` and `src/app/components/reader-bundle-page/reader-bundle-page.spec.ts` | Clicking a tab navigates with `replaceUrl: true` (spy `Router.navigateByUrl` options), the URL/active tab still update, and the tab-switch reset behavior stays green; existing `BackNavigationService` replaceUrl specs stay green |
| Browser check | local dev app, phone and desktop | On a bundle's second tab: open Edit collection, hardware/browser Back closes the modal and stays on the second tab; second Back leaves the bundle to the previous screen; app Back link returns to the previous screen after tab switching |
| Project checks | `ClientApp/` | `npm run typecheck`, `npx vitest run`, `npm test` |

## Open decisions

None.
