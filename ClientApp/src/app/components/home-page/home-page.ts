import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import {
    BundleSummary,
    Collection,
    CreateBundleInput,
    CreateCollectionInput,
    HomeItem,
} from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { memberCountLabel, mergeHomeItems } from '../../utils/bundle.utils';
import { CreateBundleFormComponent } from '../create-bundle-form/create-bundle-form';
import { CreateCollectionFormComponent } from '../create-collection-form/create-collection-form';

@Component({
    selector: 'app-home-page',
    standalone: true,
    imports: [RouterLink, CreateCollectionFormComponent, CreateBundleFormComponent],
    templateUrl: './home-page.html',
    styleUrl: './home-page.css',
})
export class HomePageComponent implements OnInit {
    private readonly library = inject(LibraryService);
    private readonly router = inject(Router);
    protected readonly items = signal<HomeItem[]>([]);
    protected readonly loaded = signal(false);
    protected readonly loadError = signal('');
    protected readonly choiceOpen = signal(false);
    protected readonly createMode = signal<'collection' | 'bundle' | null>(null);
    protected readonly creating = signal(false);
    protected readonly createError = signal('');
    protected readonly memberCountLabel = memberCountLabel;

    ngOnInit(): void {
        void this.loadHome();
    }

    protected async loadHome(): Promise<void> {
        try {
            const [collections, bundles] = await Promise.all([
                this.library.listStandaloneCollections(),
                this.library.listBundles(),
            ]);
            this.items.set(mergeHomeItems(collections, bundles));
            this.loadError.set('');
        } catch {
            this.loadError.set('Could not load your collections.');
        } finally {
            this.loaded.set(true);
        }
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
