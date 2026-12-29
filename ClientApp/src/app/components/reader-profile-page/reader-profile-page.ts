import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { PublicProfileDetails, PublicProfileItem } from '../../models/public-library.model';
import { PublicLibraryService } from '../../services/public-library.service';
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import { BackLinkComponent } from '../back-link/back-link';
import { NotFoundPageComponent } from '../not-found-page/not-found-page';

type ReaderProfileState =
    | { kind: 'loading' }
    | { kind: 'signed-out' }
    | { kind: 'not-found' }
    | { kind: 'error' }
    | { kind: 'ready'; details: PublicProfileDetails };

@Component({
    selector: 'app-reader-profile-page',
    standalone: true,
    imports: [RouterLink, BackLinkComponent, NotFoundPageComponent],
    templateUrl: './reader-profile-page.html',
    styleUrl: './reader-profile-page.css',
})
export class ReaderProfilePageComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly gate = inject(SignInGateService);
    private readonly publicLibrary = inject(PublicLibraryService);
    private readonly destroyRef = inject(DestroyRef);

    protected readonly state = signal<ReaderProfileState>({ kind: 'loading' });
    protected readonly readyDetails = computed(() => {
        const current = this.state();
        return current.kind === 'ready' ? current.details : null;
    });

    private generation = 0;
    private currentUserId = '';

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.generation++;
        });
        this.route.paramMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => {
                const userId = params.get('userId') ?? '';
                this.currentUserId = userId;
                void this.open(userId);
            });
    }

    protected retry(): void {
        if (!this.currentUserId) return;
        void this.open(this.currentUserId);
    }

    protected itemKey(item: PublicProfileItem): string {
        return item.kind === 'collection'
            ? `collection:${item.collection.id}`
            : `bundle:${item.bundle.id}`;
    }

    protected itemLink(item: PublicProfileItem): string[] {
        return item.kind === 'collection'
            ? ['/c', item.collection.id]
            : ['/b', item.bundle.id];
    }

    protected itemKindLabel(item: PublicProfileItem): string {
        return item.kind === 'collection' ? 'Collection' : 'Bundle';
    }

    protected itemName(item: PublicProfileItem): string {
        return item.kind === 'collection' ? item.collection.name : item.bundle.name;
    }

    protected itemDescription(item: PublicProfileItem): string | null {
        return item.kind === 'collection'
            ? item.collection.description
            : item.bundle.description;
    }

    private async open(userId: string): Promise<void> {
        const generation = ++this.generation;
        this.state.set({ kind: 'loading' });

        let outcome: SignInGateOutcome;
        try {
            outcome = await this.gate.ensureSignedIn('view this profile', `/u/${userId}`);
        } catch {
            if (generation !== this.generation) return;
            this.state.set({ kind: 'error' });
            return;
        }
        if (generation !== this.generation) return;
        if (outcome === 'cancelled') {
            this.state.set({ kind: 'signed-out' });
            return;
        }
        if (outcome !== 'signed-in') return;

        let details: PublicProfileDetails | null;
        try {
            details = await this.publicLibrary.getPublicProfile(userId);
        } catch {
            if (generation !== this.generation) return;
            this.state.set({ kind: 'error' });
            return;
        }
        if (generation !== this.generation) return;
        this.state.set(details ? { kind: 'ready', details } : { kind: 'not-found' });
    }
}
