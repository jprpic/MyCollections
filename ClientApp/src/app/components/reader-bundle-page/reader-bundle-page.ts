import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import {
    PublicBundleDetails,
    PublicCollectionDetails,
} from '../../models/public-library.model';
import { PublicLibraryService } from '../../services/public-library.service';
import { SignInGateOutcome, SignInGateService } from '../../services/sign-in-gate.service';
import { orderColumns } from '../../utils/column-editing.utils';
import {
    TableViewState,
    clearAllFilters,
    clearFilter,
    defaultViewState,
    setTextFilter,
    toggleEnumFilterValue,
    toggleSort,
} from '../../utils/table-view.utils';
import { BackLinkComponent } from '../back-link/back-link';
import { CollectionGridComponent } from '../collection-grid/collection-grid';
import { NotFoundPageComponent } from '../not-found-page/not-found-page';

type ReaderBundleState =
    | { kind: 'loading' }
    | { kind: 'signed-out' }
    | { kind: 'not-found' }
    | { kind: 'error' }
    | { kind: 'ready'; details: PublicBundleDetails };

type ReaderTabState =
    | { kind: 'none' }
    | { kind: 'loading' }
    | { kind: 'error' }
    | { kind: 'ready'; details: PublicCollectionDetails };

@Component({
    selector: 'app-reader-bundle-page',
    standalone: true,
    imports: [RouterLink, BackLinkComponent, CollectionGridComponent, NotFoundPageComponent],
    templateUrl: './reader-bundle-page.html',
    styleUrl: './reader-bundle-page.css',
})
export class ReaderBundlePageComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly gate = inject(SignInGateService);
    private readonly publicLibrary = inject(PublicLibraryService);
    private readonly destroyRef = inject(DestroyRef);

    protected readonly state = signal<ReaderBundleState>({ kind: 'loading' });
    protected readonly tabState = signal<ReaderTabState>({ kind: 'none' });
    protected readonly activeId = signal<string | null>(null);
    protected readonly viewState = signal<TableViewState>(defaultViewState());

    protected readonly readyDetails = computed(() => {
        const current = this.state();
        return current.kind === 'ready' ? current.details : null;
    });
    protected readonly activeCollection = computed(() => {
        const tab = this.tabState();
        return tab.kind === 'ready' ? tab.details : null;
    });
    protected readonly columns = computed(() => orderColumns(this.activeCollection()?.columns ?? []));
    protected readonly entries = computed(() => this.activeCollection()?.entries ?? []);

    private generation = 0;
    private currentBundleId = '';
    private currentRequestedCollectionId: string | null = null;

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.generation++;
        });
        this.route.paramMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => {
                const bundleId = params.get('bundleId') ?? '';
                const requested = params.get('collectionId');
                this.currentBundleId = bundleId;
                this.currentRequestedCollectionId = requested;
                this.viewState.set(defaultViewState());
                void this.open(bundleId, requested);
            });
    }

    protected tabRoute(bundleId: string, memberId: string, first: boolean): string[] {
        return first
            ? ['/b', bundleId]
            : ['/b', bundleId, 'collections', memberId];
    }

    protected retry(): void {
        if (!this.currentBundleId) return;
        void this.open(this.currentBundleId, this.currentRequestedCollectionId);
    }

    protected retryTab(): void {
        const active = this.activeId();
        if (!active || !this.currentBundleId) return;
        const generation = ++this.generation;
        void this.loadTab(active, generation, this.currentBundleId);
    }

    protected onSort(columnId: string): void {
        this.viewState.update((state) => toggleSort(this.columns(), state, columnId));
    }

    protected onTextFilter(columnId: string, text: string): void {
        this.viewState.update((state) => setTextFilter(state, columnId, text));
    }

    protected onEnumFilterToggle(columnId: string, valueId: string): void {
        this.viewState.update((state) => toggleEnumFilterValue(state, columnId, valueId));
    }

    protected onClearFilter(columnId: string): void {
        this.viewState.update((state) => clearFilter(state, columnId));
    }

    protected onClearAllFilters(): void {
        this.viewState.update((state) => clearAllFilters(state));
    }

    private async open(bundleId: string, requested: string | null): Promise<void> {
        const generation = ++this.generation;
        this.state.set({ kind: 'loading' });
        this.tabState.set({ kind: 'none' });
        this.activeId.set(null);
        this.viewState.set(defaultViewState());

        const returnTarget = requested
            ? `/b/${bundleId}/collections/${requested}`
            : `/b/${bundleId}`;

        let outcome: SignInGateOutcome;
        try {
            outcome = await this.gate.ensureSignedIn('view this shared bundle', returnTarget);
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

        let details: PublicBundleDetails | null;
        try {
            details = await this.publicLibrary.getPublicBundle(bundleId);
        } catch {
            if (generation !== this.generation) return;
            this.state.set({ kind: 'error' });
            return;
        }
        if (generation !== this.generation) return;
        if (!details) {
            this.state.set({ kind: 'not-found' });
            return;
        }

        this.state.set({ kind: 'ready', details });
        const isPublicMember = requested !== null
            && details.collections.some((member) => member.id === requested);
        const active = isPublicMember && requested !== null
            ? requested
            : details.collections[0]?.id ?? null;
        this.activeId.set(active);
        if (requested !== null && active !== requested) {
            void this.router.navigate(['/b', bundleId], { replaceUrl: true });
        }
        if (active === null) {
            this.tabState.set({ kind: 'none' });
            return;
        }
        await this.loadTab(active, generation, bundleId);
    }

    private async loadTab(
        collectionId: string,
        generation: number,
        bundleId: string,
    ): Promise<void> {
        this.tabState.set({ kind: 'loading' });
        let collectionDetails: PublicCollectionDetails | null;
        try {
            collectionDetails = await this.publicLibrary.getPublicCollection(collectionId);
        } catch {
            if (generation !== this.generation) return;
            this.tabState.set({ kind: 'error' });
            return;
        }
        if (generation !== this.generation) return;
        if (collectionDetails) {
            this.tabState.set({ kind: 'ready', details: collectionDetails });
            return;
        }

        // The collection disappeared between the bundle and tab reads; re-read the
        // bundle once to decide whether it is still a public member.
        let refreshed: PublicBundleDetails | null;
        try {
            refreshed = await this.publicLibrary.getPublicBundle(bundleId);
        } catch {
            if (generation !== this.generation) return;
            this.tabState.set({ kind: 'error' });
            return;
        }
        if (generation !== this.generation) return;
        if (!refreshed) {
            this.activeId.set(null);
            this.tabState.set({ kind: 'none' });
            this.state.set({ kind: 'not-found' });
            return;
        }

        this.state.set({ kind: 'ready', details: refreshed });
        if (refreshed.collections.some((member) => member.id === collectionId)) {
            this.tabState.set({ kind: 'error' });
            return;
        }

        const next = refreshed.collections[0]?.id ?? null;
        this.activeId.set(next);
        if (next === null) {
            this.tabState.set({ kind: 'none' });
            void this.router.navigate(['/b', bundleId], { replaceUrl: true });
            return;
        }
        void this.router.navigate(['/b', bundleId], { replaceUrl: true });
        await this.loadTab(next, generation, bundleId);
    }
}
