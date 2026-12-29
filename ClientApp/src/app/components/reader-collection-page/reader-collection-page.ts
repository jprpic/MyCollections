import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { PublicCollectionDetails } from '../../models/public-library.model';
import { PublicLibraryService } from '../../services/public-library.service';
import { SignInGateService, SignInGateOutcome } from '../../services/sign-in-gate.service';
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

type ReaderState =
    | { kind: 'loading' }
    | { kind: 'signed-out' }
    | { kind: 'not-found' }
    | { kind: 'error' }
    | { kind: 'ready'; details: PublicCollectionDetails };

@Component({
    selector: 'app-reader-collection-page',
    standalone: true,
    imports: [RouterLink, BackLinkComponent, CollectionGridComponent, NotFoundPageComponent],
    templateUrl: './reader-collection-page.html',
    styleUrl: './reader-collection-page.css',
})
export class ReaderCollectionPageComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly gate = inject(SignInGateService);
    private readonly publicLibrary = inject(PublicLibraryService);
    private readonly destroyRef = inject(DestroyRef);

    protected readonly state = signal<ReaderState>({ kind: 'loading' });
    protected readonly viewState = signal<TableViewState>(defaultViewState());
    protected readonly readyDetails = computed(() => {
        const current = this.state();
        return current.kind === 'ready' ? current.details : null;
    });
    protected readonly columns = computed(() => orderColumns(this.readyDetails()?.columns ?? []));
    protected readonly entries = computed(() => this.readyDetails()?.entries ?? []);

    private generation = 0;
    private currentCollectionId = '';

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.generation++;
        });
        this.route.paramMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => {
                const collectionId = params.get('collectionId') ?? '';
                this.currentCollectionId = collectionId;
                this.viewState.set(defaultViewState());
                void this.open(collectionId);
            });
    }

    protected retry(): void {
        if (!this.currentCollectionId) return;
        void this.open(this.currentCollectionId);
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

    private async open(collectionId: string): Promise<void> {
        const generation = ++this.generation;
        this.state.set({ kind: 'loading' });
        this.viewState.set(defaultViewState());

        let outcome: SignInGateOutcome;
        try {
            outcome = await this.gate.ensureSignedIn(
                'view this shared collection',
                `/c/${collectionId}`,
            );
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

        try {
            const details = await this.publicLibrary.getPublicCollection(collectionId);
            if (generation !== this.generation) return;
            this.state.set(details ? { kind: 'ready', details } : { kind: 'not-found' });
        } catch {
            if (generation !== this.generation) return;
            this.state.set({ kind: 'error' });
        }
    }
}
