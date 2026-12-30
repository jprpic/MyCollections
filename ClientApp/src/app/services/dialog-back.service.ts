import { DestroyRef, Injectable } from '@angular/core';

export type DialogBackOutcome = 'close' | 'stay';

export interface DialogBackGuard {
    /** Releases the guard; called automatically when the supplied DestroyRef destroys. */
    dispose(): void;
}

interface ActiveGuard {
    markerId: string;
    onBack: () => DialogBackOutcome;
    active: boolean;
}

const GUARD_STATE_KEY = '__mycollectionsDialogBackGuard';

/**
 * Owns same-URL history sentinels for open dialogs so the browser or phone Back
 * button runs the topmost dialog's back step instead of navigating the route.
 * The sentinel URL equals the page URL, so the router ignores the same-URL
 * navigation and the page underneath stays put.
 */
@Injectable({ providedIn: 'root' })
export class DialogBackService {
    private readonly stack: ActiveGuard[] = [];
    private listenerAttached = false;
    private markerSequence = 0;

    /**
     * Arms a Back guard for an open dialog. `onBack` is invoked only for the
     * topmost guard when its sentinel is popped by the browser Back action.
     * It returns 'close' when the dialog is closing because of Back, or 'stay'
     * when Back was consumed inside the dialog and the dialog remains open.
     */
    guard(onBack: () => DialogBackOutcome, destroyRef?: DestroyRef): DialogBackGuard {
        const entry: ActiveGuard = { markerId: '', onBack, active: true };
        this.stack.push(entry);
        this.attachListener();
        this.pushSentinel(entry);
        const dispose = (): void => this.release(entry);
        destroyRef?.onDestroy(dispose);
        return { dispose };
    }

    private readonly handlePopState = (): void => {
        const top = this.stack[this.stack.length - 1];
        if (!top) return;
        if (this.currentMarker() === top.markerId) return;
        const outcome = top.onBack();
        if (!top.active) return;
        if (outcome === 'stay') {
            this.pushSentinel(top);
        } else {
            this.release(top);
        }
    };

    private pushSentinel(entry: ActiveGuard): void {
        const markerId = this.nextMarkerId();
        entry.markerId = markerId;
        const current = (window.history.state ?? {}) as Record<string, unknown>;
        window.history.pushState({ ...current, [GUARD_STATE_KEY]: markerId }, '');
    }

    private release(entry: ActiveGuard): void {
        if (!entry.active) return;
        const wasTop = this.stack[this.stack.length - 1] === entry;
        entry.active = false;
        const index = this.stack.indexOf(entry);
        if (index >= 0) this.stack.splice(index, 1);
        if (this.stack.length === 0) this.detachListener();
        if (wasTop && this.currentMarker() === entry.markerId) {
            window.history.back();
        }
    }

    private currentMarker(): string | null {
        const state = window.history.state as Record<string, unknown> | null;
        const marker = state ? state[GUARD_STATE_KEY] : undefined;
        return typeof marker === 'string' ? marker : null;
    }

    private nextMarkerId(): string {
        this.markerSequence += 1;
        return `dialog-back-${Date.now().toString(36)}-${this.markerSequence}`;
    }

    private attachListener(): void {
        if (this.listenerAttached) return;
        window.addEventListener('popstate', this.handlePopState);
        this.listenerAttached = true;
    }

    private detachListener(): void {
        if (!this.listenerAttached) return;
        window.removeEventListener('popstate', this.handlePopState);
        this.listenerAttached = false;
    }
}
