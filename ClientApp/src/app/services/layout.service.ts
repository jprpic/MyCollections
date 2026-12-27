import { Injectable, OnDestroy, signal } from '@angular/core';

export const WIDE_VIEWPORT_QUERY = '(min-width: 720px)';

@Injectable({ providedIn: 'root' })
export class LayoutService implements OnDestroy {
    private mediaQuery: MediaQueryList | null = null;
    private readonly wide = signal(false);
    readonly isWide = this.wide.asReadonly();

    constructor() {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        this.mediaQuery = window.matchMedia(WIDE_VIEWPORT_QUERY);
        this.wide.set(this.mediaQuery.matches);
        this.mediaQuery.addEventListener?.('change', this.handleChange);
    }

    ngOnDestroy(): void {
        this.mediaQuery?.removeEventListener?.('change', this.handleChange);
        this.mediaQuery = null;
    }

    private readonly handleChange = (event: MediaQueryListEvent): void => {
        this.wide.set(event.matches);
    };
}
