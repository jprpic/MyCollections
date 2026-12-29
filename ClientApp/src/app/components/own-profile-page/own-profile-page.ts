import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Profile, UpdateProfileResult } from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { OwnerScopeService } from '../../services/owner-scope.service';
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import { capitalizeFirstLetter } from '../../utils/text.utils';
import { BackLinkComponent } from '../back-link/back-link';

type OwnProfileState =
    | { kind: 'loading' }
    | { kind: 'signed-out' }
    | { kind: 'unavailable' }
    | { kind: 'ready'; profile: Profile };

@Component({
    selector: 'app-own-profile-page',
    standalone: true,
    imports: [RouterLink, BackLinkComponent],
    templateUrl: './own-profile-page.html',
    styleUrl: './own-profile-page.css',
})
export class OwnProfilePageComponent {
    private readonly gate = inject(SignInGateService);
    private readonly library = inject(LibraryService);
    private readonly ownerScope = inject(OwnerScopeService);
    private readonly destroyRef = inject(DestroyRef);

    protected readonly state = signal<OwnProfileState>({ kind: 'loading' });
    protected readonly displayNameDraft = signal('');
    protected readonly saving = signal(false);
    protected readonly nameError = signal('');
    protected readonly saveFailure = signal('');
    protected readonly savedNotice = signal('');
    protected readonly readyProfile = computed(() => {
        const current = this.state();
        return current.kind === 'ready' ? current.profile : null;
    });

    private generation = 0;
    private loadedName: string | null = null;

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.generation++;
        });

        this.open();

        let firstOwnerValue = true;
        effect(() => {
            this.ownerScope.activeOwnerId();
            if (firstOwnerValue) {
                firstOwnerValue = false;
                return;
            }
            untracked(() => {
                this.open();
            });
        });

        effect(() => {
            const version = this.ownerScope.refreshVersion();
            if (version === 0) return;
            untracked(() => {
                if (this.state().kind !== 'ready') return;
                void this.reloadForRefresh();
            });
        });
    }

    protected open(): void {
        void this.runOpen();
    }

    protected onDisplayNameInput(value: string): void {
        this.displayNameDraft.set(capitalizeFirstLetter(value));
        if (this.nameError()) this.nameError.set('');
        if (this.savedNotice()) this.savedNotice.set('');
    }

    protected async onSubmit(event?: Event): Promise<void> {
        event?.preventDefault();
        await this.save();
    }

    private async runOpen(): Promise<void> {
        const generation = ++this.generation;
        this.state.set({ kind: 'loading' });
        this.nameError.set('');
        this.saveFailure.set('');
        this.savedNotice.set('');
        this.loadedName = null;

        let outcome: SignInGateOutcome;
        try {
            outcome = await this.gate.ensureSignedIn('view your profile', '/profile');
        } catch {
            if (generation !== this.generation) return;
            this.state.set({ kind: 'unavailable' });
            return;
        }
        if (generation !== this.generation) return;
        if (outcome === 'cancelled') {
            this.state.set({ kind: 'signed-out' });
            return;
        }
        if (outcome !== 'signed-in') return;

        await this.loadProfile(generation);
    }

    private async loadProfile(generation: number): Promise<void> {
        let profile: Profile | null;
        try {
            profile = await this.library.getProfile();
        } catch {
            if (generation !== this.generation) return;
            this.state.set({ kind: 'unavailable' });
            return;
        }
        if (generation !== this.generation) return;

        if (!profile) {
            await this.ownerScope.refreshData();
            if (generation !== this.generation) return;
            try {
                profile = await this.library.getProfile();
            } catch {
                if (generation !== this.generation) return;
                this.state.set({ kind: 'unavailable' });
                return;
            }
            if (generation !== this.generation) return;
        }

        if (!profile) {
            this.state.set({ kind: 'unavailable' });
            return;
        }
        this.applyLoadedProfile(profile);
    }

    private async reloadForRefresh(): Promise<void> {
        const generation = ++this.generation;
        let profile: Profile | null;
        try {
            profile = await this.library.getProfile();
        } catch {
            return;
        }
        if (generation !== this.generation) return;
        if (!profile) return;
        this.applyLoadedProfile(profile);
    }

    private applyLoadedProfile(profile: Profile): void {
        const draftDirty = this.loadedName !== null
            && this.displayNameDraft() !== this.loadedName;
        this.loadedName = profile.displayName;
        this.state.set({ kind: 'ready', profile });
        if (!draftDirty) {
            this.displayNameDraft.set(profile.displayName);
        }
    }

    private async save(): Promise<void> {
        if (this.saving()) return;
        this.saving.set(true);
        this.nameError.set('');
        this.saveFailure.set('');
        this.savedNotice.set('');
        try {
            let result: UpdateProfileResult;
            try {
                result = await this.library.updateProfile({
                    displayName: this.displayNameDraft(),
                });
            } catch {
                this.saveFailure.set('Could not save your display name.');
                return;
            }
            switch (result.status) {
                case 'saved':
                    this.loadedName = result.profile.displayName;
                    this.displayNameDraft.set(result.profile.displayName);
                    this.state.set({ kind: 'ready', profile: result.profile });
                    this.savedNotice.set('Display name saved.');
                    return;
                case 'invalid-name':
                    this.nameError.set('Enter a display name.');
                    return;
                case 'not-signed-in':
                    this.state.set({ kind: 'signed-out' });
                    return;
                case 'profile-unavailable':
                    this.state.set({ kind: 'unavailable' });
                    return;
            }
        } finally {
            this.saving.set(false);
        }
    }
}
