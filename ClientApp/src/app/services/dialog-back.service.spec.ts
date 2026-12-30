import '@angular/compiler';
import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DialogBackGuard, DialogBackOutcome, DialogBackService } from './dialog-back.service';

function fakeDestroyRef(): { destroyRef: DestroyRef; destroy: () => void } {
    const callbacks: (() => void)[] = [];
    const destroyRef = {
        destroyed: false,
        onDestroy(callback: () => void) {
            callbacks.push(callback);
            return () => undefined;
        },
    } as unknown as DestroyRef;
    return {
        destroyRef,
        destroy: () => {
            for (const callback of callbacks) callback();
        },
    };
}

function stateWithoutMarker(fallback: unknown): void {
    window.history.replaceState(fallback, '');
}

describe('DialogBackService', () => {
    let service: DialogBackService;
    let backSpy: ReturnType<typeof vi.spyOn>;
    let guards: DialogBackGuard[];
    const initialHref = window.location.href;

    beforeEach(() => {
        TestBed.resetTestingModule();
        window.history.replaceState(null, '', initialHref);
        backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
        service = TestBed.inject(DialogBackService);
        guards = [];
    });

    afterEach(() => {
        for (const guard of [...guards].reverse()) guard.dispose();
        vi.restoreAllMocks();
    });

    function arm(onBack: () => DialogBackOutcome, destroyRef?: DestroyRef): DialogBackGuard {
        const guard = service.guard(onBack, destroyRef);
        guards.push(guard);
        return guard;
    }

    function back(): void {
        window.dispatchEvent(new PopStateEvent('popstate'));
    }

    it('pushes a same-URL sentinel that preserves the existing history state', () => {
        window.history.replaceState({ navigationId: 7, keep: 'me' }, '');
        const urlBefore = window.location.href;
        const stateBefore = window.history.state as Record<string, unknown>;

        arm(() => 'close');

        const stateAfter = window.history.state as Record<string, unknown>;
        expect(window.location.href).toBe(urlBefore);
        expect(stateAfter['navigationId']).toBe(7);
        expect(stateAfter['keep']).toBe('me');
        expect(stateAfter).not.toEqual(stateBefore);
        expect(Object.keys(stateAfter).length).toBe(Object.keys(stateBefore).length + 1);
    });

    it('does nothing when a popstate still carries the top guard marker', () => {
        const onBack = vi.fn((): DialogBackOutcome => 'close');
        arm(onBack);
        const sentinelState = window.history.state;

        back();

        expect(onBack).not.toHaveBeenCalled();
        expect(window.history.state).toEqual(sentinelState);
    });

    it('invokes the top guard when its sentinel is popped and releases on close', () => {
        const onBack = vi.fn((): DialogBackOutcome => 'close');
        const pageState = { navigationId: 3 };
        window.history.replaceState(pageState, '');
        arm(onBack);

        stateWithoutMarker(pageState);
        back();

        expect(onBack).toHaveBeenCalledOnce();
        expect(window.history.state).toEqual(pageState);
        expect(backSpy).not.toHaveBeenCalled();

        // The guard is gone: another popstate does not invoke it again.
        back();
        expect(onBack).toHaveBeenCalledOnce();
    });

    it('re-arms with a fresh sentinel when the guard returns stay', () => {
        const onBack = vi.fn((): DialogBackOutcome => 'stay');
        const pageState = { navigationId: 5 };
        window.history.replaceState(pageState, '');
        arm(onBack);
        const firstSentinel = window.history.state;

        stateWithoutMarker(pageState);
        back();

        expect(onBack).toHaveBeenCalledOnce();
        expect(window.history.state).not.toEqual(pageState);
        expect(window.history.state).not.toEqual(firstSentinel);
        expect((window.history.state as Record<string, unknown>)['navigationId']).toBe(5);

        // A second popped sentinel invokes the guard again.
        stateWithoutMarker(pageState);
        back();
        expect(onBack).toHaveBeenCalledTimes(2);
    });

    it('removes the sentinel with history.back when disposed while its sentinel is current', () => {
        const guard = arm(() => 'close');

        guard.dispose();

        expect(backSpy).toHaveBeenCalledOnce();
    });

    it('does not touch history when disposed while its sentinel is not current', () => {
        const pageState = { navigationId: 9 };
        window.history.replaceState(pageState, '');
        const guard = arm(() => 'close');
        window.history.replaceState(pageState, '');

        guard.dispose();

        expect(backSpy).not.toHaveBeenCalled();
        expect(window.history.state).toEqual(pageState);
    });

    it('is idempotent when disposed more than once', () => {
        const guard = arm(() => 'close');

        guard.dispose();
        guard.dispose();

        expect(backSpy).toHaveBeenCalledOnce();
    });

    it('releases the guard when the supplied DestroyRef destroys', () => {
        const { destroyRef, destroy } = fakeDestroyRef();
        arm(() => 'close', destroyRef);

        destroy();
        destroy();

        expect(backSpy).toHaveBeenCalledOnce();
    });

    it('invokes only the top guard when stacked, then the lower guard on the next back', () => {
        const pageState = { navigationId: 11 };
        window.history.replaceState(pageState, '');
        const lower = vi.fn((): DialogBackOutcome => 'close');
        const upper = vi.fn((): DialogBackOutcome => 'close');
        arm(lower);
        const lowerSentinelState = window.history.state;
        arm(upper);

        // Back pops the upper sentinel and lands on the lower sentinel.
        window.history.replaceState(lowerSentinelState, '');
        back();

        expect(upper).toHaveBeenCalledOnce();
        expect(lower).not.toHaveBeenCalled();
        expect(window.history.state).toEqual(lowerSentinelState);
        expect(backSpy).not.toHaveBeenCalled();

        // The next back pops the lower sentinel.
        window.history.replaceState(pageState, '');
        back();

        expect(lower).toHaveBeenCalledOnce();
        expect(window.history.state).toEqual(pageState);
    });

    it('detaches the popstate listener when the guard stack empties', () => {
        const removeSpy = vi.spyOn(window, 'removeEventListener');
        const onBack = vi.fn((): DialogBackOutcome => 'close');
        const guard = arm(onBack);

        guard.dispose();

        expect(removeSpy).toHaveBeenCalledWith('popstate', expect.any(Function));
        stateWithoutMarker(null);
        back();
        expect(onBack).not.toHaveBeenCalled();
    });
});
