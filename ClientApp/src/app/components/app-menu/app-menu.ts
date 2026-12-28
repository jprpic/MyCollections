import { Component, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';

import { environment } from '../../../environments/environment';
import { AppUpdateService } from '../../services/app-update.service';
import { AuthService } from '../../services/auth.service';
import { LocalSignInComponent } from '../local-sign-in/local-sign-in.entry';

@Component({
    selector: 'app-app-menu',
    standalone: true,
    imports: [LocalSignInComponent],
    templateUrl: './app-menu.html',
    styleUrl: './app-menu.css',
})
export class AppMenuComponent {
    protected readonly auth = inject(AuthService);
    protected readonly localPasswordSignInEnabled = environment.localPasswordSignIn;
    private readonly updates = inject(AppUpdateService);
    private readonly router = inject(Router);
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
    protected readonly open = signal(false);
    protected readonly reloading = signal(false);
    protected readonly busy = signal(false);
    protected readonly errorMessage = signal('');

    protected toggleMenu(): void {
        this.open.update((open) => !open);
        this.errorMessage.set('');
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

    protected async signInWithGoogle(): Promise<void> {
        await this.performAuthAction(() => this.auth.signInWithGoogle(this.router.url || '/'));
    }

    protected async signOut(): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.errorMessage.set('');
        try {
            await this.auth.signOut();
        } catch (error) {
            this.errorMessage.set(
                error instanceof Error
                    ? error.message
                    : 'Could not sign out. Please try again.',
            );
        } finally {
            this.busy.set(false);
        }
        if (!this.errorMessage()) this.closeMenu(true);
    }

    protected onLocalSignedIn(): void {
        this.errorMessage.set('');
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

    private async performAuthAction(action: () => Promise<void>): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.errorMessage.set('');
        try {
            await action();
        } catch (error) {
            this.errorMessage.set(
                error instanceof Error
                    ? error.message
                    : 'Authentication failed. Please try again.',
            );
        } finally {
            this.busy.set(false);
        }
    }

    private closeMenu(restoreFocus = false): void {
        if (!this.open()) return;

        this.open.set(false);
        if (restoreFocus) {
            queueMicrotask(() => this.trigger()?.nativeElement.focus());
        }
    }
}
