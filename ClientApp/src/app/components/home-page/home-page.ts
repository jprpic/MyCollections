import { Component, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import {
    BundleSummary,
    Collection,
    CreateBundleInput,
    CreateCollectionInput,
    HomeItem,
} from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { OwnerScopeService } from '../../services/owner-scope.service';
import { memberCountLabel, mergeHomeItems } from '../../utils/bundle.utils';
import { limitReachedMessage } from '../../utils/limits.utils';
import { CreateBundleFormComponent } from '../create-bundle-form/create-bundle-form';
import { CreateCollectionFormComponent } from '../create-collection-form/create-collection-form';

@Component({
    selector: 'app-home-page',
    standalone: true,
    imports: [RouterLink, CreateCollectionFormComponent, CreateBundleFormComponent],
    templateUrl: './home-page.html',
    styleUrl: './home-page.css',
})
export class HomePageComponent {
    private readonly library = inject(LibraryService);
    private readonly ownerScope = inject(OwnerScopeService);
    private readonly router = inject(Router);
    protected readonly items = signal<HomeItem[]>([]);
    protected readonly loaded = signal(false);
    protected readonly loadError = signal('');
    protected readonly choiceOpen = signal(false);
    protected readonly createMode = signal<'collection' | 'bundle' | null>(null);
    protected readonly creating = signal(false);
    protected readonly createError = signal('');
    protected readonly memberCountLabel = memberCountLabel;
    private loadGeneration = 0;

    constructor() {
        effect(() => {
            this.ownerScope.activeOwnerId();
            untracked(() => {
                void this.loadHome();
            });
        });

        effect(() => {
            const version = this.ownerScope.refreshVersion();
            if (version === 0) return;
            untracked(() => {
                void this.reloadHomeSilently();
            });
        });
    }

    protected async loadHome(): Promise<void> {
        const generation = ++this.loadGeneration;
        try {
            const items = await this.fetchHomeItems(generation);
            if (!items) return;
            this.items.set(items);
            this.loadError.set('');
        } catch {
            if (generation !== this.loadGeneration) return;
            this.loadError.set('Could not load your collections.');
        } finally {
            if (generation === this.loadGeneration) this.loaded.set(true);
        }
    }

    private async reloadHomeSilently(): Promise<void> {
        const generation = ++this.loadGeneration;
        try {
            const items = await this.fetchHomeItems(generation);
            if (!items) return;
            this.items.set(items);
            this.loadError.set('');
        } catch {
            if (generation !== this.loadGeneration) return;
            // Keep the visible list and show no error when a silent refresh fails.
        }
    }

    private async fetchHomeItems(generation: number): Promise<HomeItem[] | null> {
        const [collections, bundles] = await Promise.all([
            this.library.listStandaloneCollections(),
            this.library.listBundles(),
        ]);
        if (generation !== this.loadGeneration) return null;
        return mergeHomeItems(collections, bundles);
    }

    protected toggleChoice(): void {
        this.choiceOpen.update((open) => !open);
    }

    protected chooseCollection(): void {
        this.openCreateForm('collection');
    }

    protected chooseBundle(): void {
        this.openCreateForm('bundle');
    }

    protected closeCreateForm(): void {
        if (this.creating()) return;
        this.createMode.set(null);
        this.createError.set('');
    }

    protected async createCollection(input: CreateCollectionInput): Promise<void> {
        if (this.creating()) return;

        this.creating.set(true);
        this.createError.set('');
        try {
            const result = await this.library.createCollection(input);
            if (result.status === 'invalid-name') {
                this.createError.set('Give the collection a name.');
                return;
            }
            if (result.status === 'limit-reached') {
                this.createError.set(limitReachedMessage(result.limit, result.max));
                return;
            }
            if (result.status !== 'created') {
                this.createError.set('Could not save the collection. Please try again.');
                return;
            }
            this.createMode.set(null);
            await this.router.navigate(['/collections', result.collection.id]);
        } catch {
            this.createError.set('Could not save the collection. Please try again.');
        } finally {
            this.creating.set(false);
        }
    }

    protected async createBundle(input: CreateBundleInput): Promise<void> {
        if (this.creating()) return;

        this.creating.set(true);
        this.createError.set('');
        try {
            const result = await this.library.createBundle(input);
            if (result.status === 'invalid-name') {
                this.createError.set('Give the bundle a name.');
                return;
            }
            if (result.status === 'limit-reached') {
                this.createError.set(limitReachedMessage(result.limit, result.max));
                return;
            }
            if (result.status !== 'created') {
                this.createError.set('Could not save the bundle. Please try again.');
                return;
            }
            this.createMode.set(null);
            await this.router.navigate(['/bundles', result.bundle.id]);
        } catch {
            this.createError.set('Could not save the bundle. Please try again.');
        } finally {
            this.creating.set(false);
        }
    }

    protected itemKey(item: HomeItem): string {
        return item.kind === 'collection'
            ? `collection:${item.collection.id}`
            : `bundle:${item.bundle.bundle.id}`;
    }

    private openCreateForm(mode: 'collection' | 'bundle'): void {
        this.choiceOpen.set(false);
        this.createError.set('');
        this.createMode.set(mode);
    }
}
