import { afterEach, describe, expect, it, vi } from 'vitest';

import { LayoutService, WIDE_VIEWPORT_QUERY } from './layout.service';

const originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');

function installMatchMedia(initialMatches: boolean) {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const queryList = {
        media: WIDE_VIEWPORT_QUERY,
        matches: initialMatches,
        addEventListener: vi.fn((type: string, listener: (event: MediaQueryListEvent) => void) => {
            if (type === 'change') listeners.add(listener);
        }),
        removeEventListener: vi.fn((type: string, listener: (event: MediaQueryListEvent) => void) => {
            if (type === 'change') listeners.delete(listener);
        }),
        dispatch(matches: boolean): void {
            queryList.matches = matches;
            for (const listener of [...listeners]) listener({ matches } as MediaQueryListEvent);
        },
    };
    const matchMedia = vi.fn((query: string) => {
        queryList.media = query;
        return queryList as unknown as MediaQueryList;
    });
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: matchMedia,
    });
    return { queryList, matchMedia };
}

describe('LayoutService', () => {
    afterEach(() => {
        if (originalMatchMediaDescriptor) {
            Object.defineProperty(window, 'matchMedia', originalMatchMediaDescriptor);
        } else {
            delete (window as unknown as Record<string, unknown>)['matchMedia'];
        }
    });

    it('reports a wide viewport when the wide media query matches', () => {
        const { queryList, matchMedia } = installMatchMedia(true);
        const service = new LayoutService();

        expect(matchMedia).toHaveBeenCalledWith(WIDE_VIEWPORT_QUERY);
        expect(service.isWide()).toBe(true);

        service.ngOnDestroy();
        expect(queryList.removeEventListener).toHaveBeenCalledOnce();
    });

    it('reports a phone viewport when the wide media query does not match', () => {
        installMatchMedia(false);
        const service = new LayoutService();

        expect(service.isWide()).toBe(false);
        service.ngOnDestroy();
    });

    it('reacts to media query change events', () => {
        const { queryList } = installMatchMedia(false);
        const service = new LayoutService();
        expect(service.isWide()).toBe(false);

        queryList.dispatch(true);
        expect(service.isWide()).toBe(true);

        queryList.dispatch(false);
        expect(service.isWide()).toBe(false);
        service.ngOnDestroy();
    });

    it('falls back to the phone layout when matchMedia is unavailable', () => {
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            writable: true,
            value: undefined,
        });

        expect(() => new LayoutService()).not.toThrow();
        const service = new LayoutService();
        expect(service.isWide()).toBe(false);
        service.ngOnDestroy();
    });

    it('removes its change listener on destroy', () => {
        const { queryList } = installMatchMedia(false);
        const service = new LayoutService();
        const listener = queryList.addEventListener.mock.calls[0][1];

        service.ngOnDestroy();

        expect(queryList.removeEventListener).toHaveBeenCalledWith('change', listener);
        queryList.dispatch(true);
        expect(service.isWide()).toBe(false);
    });
});
