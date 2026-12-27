import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { Collection, CreateCollectionInput } from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { CreateCollectionFormComponent } from '../create-collection-form/create-collection-form';

@Component({
    selector: 'app-home-page',
    standalone: true,
    imports: [RouterLink, CreateCollectionFormComponent],
    templateUrl: './home-page.html',
    styleUrl: './home-page.css',
})
export class HomePageComponent implements OnInit {
    private readonly library = inject(LibraryService);
    private readonly router = inject(Router);
    protected readonly collections = signal<Collection[]>([]);
    protected readonly loaded = signal(false);
    protected readonly loadError = signal('');
    protected readonly choiceOpen = signal(false);
    protected readonly createOpen = signal(false);
    protected readonly creating = signal(false);
    protected readonly createError = signal('');

    ngOnInit(): void {
        void this.loadCollections();
    }

    protected async loadCollections(): Promise<void> {
        try {
            this.collections.set(await this.library.listCollections());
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
        this.choiceOpen.set(false);
        this.createError.set('');
        this.createOpen.set(true);
    }

    protected closeCreateForm(): void {
        if (this.creating()) return;
        this.createOpen.set(false);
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
            this.createOpen.set(false);
            await this.router.navigate(['/collections', result.collection.id]);
        } catch {
            this.createError.set('Could not save the collection. Please try again.');
        } finally {
            this.creating.set(false);
        }
    }
}
