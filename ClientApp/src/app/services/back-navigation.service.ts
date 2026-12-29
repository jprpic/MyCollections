import { Location } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';

type BackNavigationTrigger = 'imperative' | 'popstate' | 'hashchange';

/**
 * History-aware Back navigation. Remembers the in-app screens visited in this
 * session so Back returns to the previous screen (a shared profile, a collection,
 * and so on) rather than always going home. When the screen was opened directly
 * (no earlier in-app screen), Back falls back to the supplied route.
 */
@Injectable({ providedIn: 'root' })
export class BackNavigationService {
    private readonly router = inject(Router);
    private readonly location = inject(Location);
    private readonly visited: string[] = [];
    private pendingTrigger: BackNavigationTrigger | undefined;
    private pendingReplace = false;

    constructor() {
        this.router.events.subscribe((event) => {
            if (event instanceof NavigationStart) {
                this.pendingTrigger = event.navigationTrigger;
                this.pendingReplace = this.router.currentNavigation()?.extras.replaceUrl === true;
                return;
            }
            if (!(event instanceof NavigationEnd)) return;
            this.recordVisited(event.urlAfterRedirects);
        });
    }

    canGoBack(): boolean {
        return this.visited.length > 1;
    }

    goBack(fallbackUrl: string): void {
        if (this.canGoBack()) {
            this.location.back();
            return;
        }
        void this.router.navigateByUrl(fallbackUrl);
    }

    private recordVisited(url: string): void {
        const top = this.visited[this.visited.length - 1];
        if (this.pendingTrigger === 'popstate') {
            const previous = this.visited[this.visited.length - 2];
            if (this.visited.length > 1 && previous === url) {
                this.visited.pop();
                return;
            }
            if (top !== url) this.visited.push(url);
            return;
        }
        if (this.pendingReplace && this.visited.length > 0) {
            this.visited[this.visited.length - 1] = url;
            return;
        }
        if (top !== url) this.visited.push(url);
    }
}
