import { Component, DestroyRef, HostListener, effect, inject, signal, untracked } from '@angular/core';

import { environment } from '../../../environments/environment';
import {
    DialogBackGuard,
    DialogBackOutcome,
    DialogBackService,
} from '../../services/dialog-back.service';
import { SignInGateService } from '../../services/sign-in-gate.service';
import { LocalSignInComponent } from '../local-sign-in/local-sign-in.entry';

@Component({
    selector: 'app-sign-in-gate-prompt',
    standalone: true,
    imports: [LocalSignInComponent],
    templateUrl: './sign-in-gate-prompt.html',
    styleUrl: './sign-in-gate-prompt.css',
})
export class SignInGatePromptComponent {
    protected readonly gate = inject(SignInGateService);
    protected readonly localPasswordSignInEnabled = environment.localPasswordSignIn;
    protected readonly busy = signal(false);
    protected readonly errorMessage = signal('');
    private readonly dialogBack = inject(DialogBackService);
    private readonly destroyRef = inject(DestroyRef);
    private dialogBackGuard: DialogBackGuard | null = null;

    constructor() {
        this.destroyRef.onDestroy(() => this.releaseGuard());
        effect(() => {
            const request = this.gate.request();
            untracked(() => {
                this.busy.set(false);
                this.errorMessage.set('');
                if (request) this.armGuard();
                else this.releaseGuard();
            });
        });
    }

    private armGuard(): void {
        if (this.dialogBackGuard) return;
        this.dialogBackGuard = this.dialogBack.guard(() => this.handleBack());
    }

    private releaseGuard(): void {
        if (!this.dialogBackGuard) return;
        this.dialogBackGuard.dispose();
        this.dialogBackGuard = null;
    }

    protected async onSignedIn(): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.errorMessage.set('');
        try {
            await this.gate.completeSignIn();
        } catch (error) {
            this.errorMessage.set(
                error instanceof Error
                    ? error.message
                    : 'Could not finish signing in. Please try again.',
            );
            this.busy.set(false);
            return;
        }
        this.busy.set(false);
    }

    protected async onGoogleSignIn(): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.errorMessage.set('');
        try {
            await this.gate.startGoogleSignIn();
        } catch (error) {
            this.errorMessage.set(
                error instanceof Error
                    ? error.message
                    : 'Could not start Google sign-in. Please try again.',
            );
            this.busy.set(false);
            return;
        }
        this.busy.set(false);
    }

    protected cancel(): void {
        if (this.busy()) return;
        this.gate.cancel();
    }

    protected handleBack(): DialogBackOutcome {
        if (this.busy()) return 'stay';
        this.cancel();
        return 'close';
    }

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        if (!this.gate.request()) return;
        this.handleBack();
    }
}
