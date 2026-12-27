import { Component, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';

import { AppUpdateService } from '../../services/app-update.service';

@Component({
    selector: 'app-app-menu',
    standalone: true,
    templateUrl: './app-menu.html',
    styleUrl: './app-menu.css',
})
export class AppMenuComponent {
    private readonly updates = inject(AppUpdateService);
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
    protected readonly open = signal(false);
    protected readonly reloading = signal(false);

    protected toggleMenu(): void {
        this.open.update((open) => !open);
    }

    protected async reloadApp(): Promise<void> {
        if (this.reloading()) return;

        this.reloading.set(true);
        try {
            await this.updates.reloadApp();
        } finally {
            this.reloading.set(false);
        }
    }

    @HostListener('document:click', ['$event'])
    protected closeOnOutsideClick(event: MouseEvent): void {
        if (event.target instanceof Node && !this.host.nativeElement.contains(event.target)) {
            this.closeMenu();
        }
    }

    @HostListener('document:keydown.escape')
    protected closeOnEscape(): void {
        this.closeMenu(true);
    }

    private closeMenu(restoreFocus = false): void {
        if (!this.open()) return;

        this.open.set(false);
        if (restoreFocus) {
            queueMicrotask(() => this.trigger()?.nativeElement.focus());
        }
    }
}
