import '@angular/compiler';

import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { AuthService } from '../../services/auth.service';
import { SignInGateRequest, SignInGateService } from '../../services/sign-in-gate.service';
import { SignInGatePromptComponent } from './sign-in-gate-prompt';

describe('SignInGatePromptComponent', () => {
    let request: WritableSignal<SignInGateRequest | null>;
    let completeSignIn: ReturnType<typeof vi.fn<() => Promise<void>>>;
    let startGoogleSignIn: ReturnType<typeof vi.fn<() => Promise<void>>>;
    let cancel: ReturnType<typeof vi.fn<() => void>>;
    let signInWithPassword: ReturnType<typeof vi.fn<(email: string, password: string) => Promise<void>>>;

    beforeEach(async () => {
        TestBed.resetTestingModule();
        Object.assign(environment, { localPasswordSignIn: true });
        request = signal<SignInGateRequest | null>(null);
        completeSignIn = vi.fn(async () => {
            request.set(null);
        });
        startGoogleSignIn = vi.fn(async () => {
            request.set(null);
        });
        cancel = vi.fn(() => {
            request.set(null);
        });
        signInWithPassword = vi.fn(async () => undefined);

        await TestBed.configureTestingModule({
            imports: [SignInGatePromptComponent],
            providers: [
                {
                    provide: SignInGateService,
                    useValue: {
                        request: request.asReadonly(),
                        completeSignIn,
                        startGoogleSignIn,
                        cancel,
                    },
                },
                { provide: AuthService, useValue: { signInWithPassword } },
            ],
        }).compileComponents();
    });

    function openPrompt(action = 'share a collection'): void {
        request.set({ action, returnTarget: '/collections/collection-1' });
    }

    function render(): { fixture: ComponentFixture<SignInGatePromptComponent>; host: HTMLElement } {
        const fixture = TestBed.createComponent(SignInGatePromptComponent);
        fixture.detectChanges();
        return { fixture, host: fixture.nativeElement as HTMLElement };
    }

    function browserBack(pageState: unknown): void {
        window.history.replaceState(pageState, '');
        window.dispatchEvent(new PopStateEvent('popstate'));
    }

    function submitLocalSignIn(
        fixture: ComponentFixture<SignInGatePromptComponent>,
        host: HTMLElement,
        email: string,
        password: string,
    ): void {
        host.querySelector<HTMLInputElement>('input[type="email"]')!.value = email;
        host.querySelector<HTMLInputElement>('input[type="password"]')!.value = password;
        host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }

    it('renders no dialog while no request is open', () => {
        const { host } = render();

        expect(host.querySelector('[role="dialog"]')).toBeNull();
        expect(host.textContent?.trim()).toBe('');
    });

    it('names the requested action and exposes dialog ARIA attributes', () => {
        openPrompt('publish a bundle');
        const { host } = render();

        const dialog = host.querySelector('[role="dialog"]');
        expect(dialog).not.toBeNull();
        expect(dialog?.getAttribute('aria-modal')).toBe('true');
        expect(dialog?.getAttribute('aria-labelledby')).toBe('sign-in-gate-title');
        expect(host.querySelector('#sign-in-gate-title')?.textContent).toContain('Sign in required');
        expect(dialog?.textContent).toContain('Sign in to publish a bundle.');
    });

    it('shows the local email/password form with Sign in and Cancel in development', () => {
        openPrompt();
        const { host } = render();

        const form = host.querySelector('form');
        expect(form).not.toBeNull();
        expect(host.querySelector('input[type="email"]')).not.toBeNull();
        expect(host.querySelector('input[type="password"]')?.getAttribute('autocomplete'))
            .toBe('current-password');
        expect(form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.textContent)
            .toContain('Sign in');
        expect(host.querySelector('.sign-in-gate-cancel')?.textContent).toContain('Cancel');
        expect(host.querySelector('.sign-in-gate-google')).toBeNull();
    });

    it('closes the prompt and cancels from the Cancel button', () => {
        openPrompt();
        const { fixture, host } = render();

        host.querySelector<HTMLButtonElement>('.sign-in-gate-cancel')!.click();
        fixture.detectChanges();

        expect(cancel).toHaveBeenCalledOnce();
        expect(completeSignIn).not.toHaveBeenCalled();
        expect(host.querySelector('[role="dialog"]')).toBeNull();
    });

    it('cancels on Escape', () => {
        openPrompt();
        const { fixture, host } = render();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(cancel).toHaveBeenCalledOnce();
        fixture.detectChanges();
        expect(host.querySelector('[role="dialog"]')).toBeNull();
    });

    it('ignores Escape and disables Cancel while Google sign-in is busy', async () => {
        Object.assign(environment, { localPasswordSignIn: false });
        let releaseGoogle!: () => void;
        startGoogleSignIn.mockReturnValueOnce(new Promise<void>((resolve) => {
            releaseGoogle = resolve;
        }));
        openPrompt('publish a bundle');
        const { fixture, host } = render();

        host.querySelector<HTMLButtonElement>('.sign-in-gate-google')!.click();
        fixture.detectChanges();
        expect(startGoogleSignIn).toHaveBeenCalledOnce();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(cancel).not.toHaveBeenCalled();
        expect(host.querySelector<HTMLButtonElement>('.sign-in-gate-cancel')?.disabled).toBe(true);

        releaseGoogle();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(host.querySelector('.sign-in-gate-cancel')).not.toBeNull();
    });

    it('completes sign-in after a valid local submit and closes the prompt', async () => {
        openPrompt();
        const { fixture, host } = render();

        submitLocalSignIn(fixture, host, '  collector@mycollections.test  ', 'LocalCollector123!');
        await fixture.whenStable();
        fixture.detectChanges();

        expect(signInWithPassword).toHaveBeenCalledWith(
            'collector@mycollections.test',
            'LocalCollector123!',
        );
        expect(completeSignIn).toHaveBeenCalledOnce();
        expect(host.querySelector('[role="dialog"]')).toBeNull();
    });

    it('keeps the prompt open with the local form error when sign-in fails', async () => {
        signInWithPassword.mockRejectedValue(new Error('Invalid login credentials'));
        openPrompt();
        const { fixture, host } = render();

        submitLocalSignIn(fixture, host, 'collector@mycollections.test', 'wrong-password');
        await fixture.whenStable();
        fixture.detectChanges();

        expect(completeSignIn).not.toHaveBeenCalled();
        expect(host.querySelector('.local-sign-in-error[role="alert"]')?.textContent)
            .toContain('Invalid login credentials');
        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    });

    it('shows a quiet alert and stays open when the claim fails after local sign-in', async () => {
        completeSignIn.mockRejectedValue(new Error('Claim failed'));
        openPrompt();
        const { fixture, host } = render();

        submitLocalSignIn(fixture, host, 'collector@mycollections.test', 'LocalCollector123!');
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('.sign-in-gate-error[role="alert"]')?.textContent)
            .toContain('Claim failed');
        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    });

    it('offers the Google button in production and starts Google sign-in', async () => {
        Object.assign(environment, { localPasswordSignIn: false });
        openPrompt('publish a bundle');
        const { fixture, host } = render();

        expect(host.querySelector('input[type="password"]')).toBeNull();
        const google = host.querySelector<HTMLButtonElement>('.sign-in-gate-google');
        expect(google?.textContent).toContain('Sign in with Google');

        google!.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(startGoogleSignIn).toHaveBeenCalledOnce();
        expect(host.querySelector('[role="dialog"]')).toBeNull();
    });

    it('keeps the prompt open with a quiet alert when Google sign-in fails', async () => {
        Object.assign(environment, { localPasswordSignIn: false });
        startGoogleSignIn.mockRejectedValueOnce(new Error('OAuth unavailable'));
        openPrompt();
        const { fixture, host } = render();

        host.querySelector<HTMLButtonElement>('.sign-in-gate-google')!.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('.sign-in-gate-error[role="alert"]')?.textContent)
            .toContain('OAuth unavailable');
        expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    });

    it('arms a Back guard only while a request is active and cancels on Back', () => {
        const { fixture, host } = render();
        const pageState = window.history.state;

        expect(host.querySelector('[role="dialog"]')).toBeNull();
        expect(window.history.state).toEqual(pageState);

        openPrompt();
        fixture.detectChanges();
        expect(window.history.state).not.toEqual(pageState);

        browserBack(pageState);
        fixture.detectChanges();

        expect(cancel).toHaveBeenCalledOnce();
        expect(host.querySelector('[role="dialog"]')).toBeNull();
        expect(window.history.state).toEqual(pageState);
    });

    it('releases the Back guard when the gate request clears', () => {
        openPrompt();
        const { fixture } = render();
        fixture.detectChanges();
        const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);

        request.set(null);
        fixture.detectChanges();

        expect(backSpy).toHaveBeenCalledOnce();
        backSpy.mockRestore();
    });

    it('ignores Back and stays guarded while sign-in is busy', async () => {
        Object.assign(environment, { localPasswordSignIn: false });
        let releaseGoogle!: () => void;
        startGoogleSignIn.mockReturnValueOnce(new Promise<void>((resolve) => {
            releaseGoogle = resolve;
        }));
        openPrompt('publish a bundle');
        const pageState = window.history.state;
        const { fixture, host } = render();
        host.querySelector<HTMLButtonElement>('.sign-in-gate-google')!.click();
        fixture.detectChanges();
        const beforeBackState = window.history.state;

        browserBack(pageState);
        fixture.detectChanges();

        expect(cancel).not.toHaveBeenCalled();
        expect(window.history.state).not.toEqual(pageState);
        expect(window.history.state).not.toEqual(beforeBackState);

        releaseGoogle();
        await fixture.whenStable();
        fixture.detectChanges();
        const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
        request.set(null);
        fixture.detectChanges();
        expect(backSpy).toHaveBeenCalledOnce();
        backSpy.mockRestore();
    });
});
