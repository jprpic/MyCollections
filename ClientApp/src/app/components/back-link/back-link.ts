import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';

import { BackNavigationService } from '../../services/back-navigation.service';

/**
 * A Back link that returns to the previous in-app screen when there is one, and
 * otherwise navigates to the fallback route (home by default).
 */
@Component({
    selector: 'app-back-link',
    standalone: true,
    template: `
        <a class="back-link" [attr.href]="href()" (click)="onClick($event)">
            <span aria-hidden="true">&larr;</span> Back
        </a>
    `,
})
export class BackLinkComponent {
    readonly fallback = input<string | readonly string[]>('/');
    private readonly router = inject(Router);
    private readonly navigation = inject(BackNavigationService);

    protected readonly href = computed(() => {
        const target = this.fallback();
        return typeof target === 'string'
            ? target
            : this.router.serializeUrl(this.router.createUrlTree(target));
    });

    protected onClick(event: MouseEvent): void {
        if (
            event.button !== 0
            || event.ctrlKey
            || event.metaKey
            || event.shiftKey
            || event.altKey
        ) {
            return;
        }
        event.preventDefault();
        this.navigation.goBack(this.href());
    }
}
