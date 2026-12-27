import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { CollectionDetails } from '../../models/library.model';
import { LayoutService } from '../../services/layout.service';
import { LibraryService } from '../../services/library.service';
import { NotFoundPageComponent } from '../not-found-page/not-found-page';

@Component({
    selector: 'app-collection-page',
    standalone: true,
    imports: [RouterLink, NotFoundPageComponent],
    templateUrl: './collection-page.html',
    styleUrl: './collection-page.css',
})
export class CollectionPageComponent {
    protected readonly layout = inject(LayoutService);
    private readonly library = inject(LibraryService);
    private readonly route = inject(ActivatedRoute);
    private readonly destroyRef = inject(DestroyRef);
    protected readonly details = signal<CollectionDetails | null>(null);
    protected readonly notFound = signal(false);
    protected readonly loadError = signal('');
    private loadGeneration = 0;

    constructor() {
        this.route.paramMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => {
                const collectionId = params.get('collectionId');
                if (!collectionId) {
                    this.loadGeneration++;
                    this.details.set(null);
                    this.loadError.set('');
                    this.notFound.set(true);
                    return;
                }
                void this.load(collectionId);
            });
    }

    private async load(collectionId: string): Promise<void> {
        const generation = ++this.loadGeneration;
        this.notFound.set(false);
        this.loadError.set('');
        try {
            const details = await this.library.getCollection(collectionId);
            if (generation !== this.loadGeneration) return;
            if (!details) {
                this.details.set(null);
                this.notFound.set(true);
                return;
            }
            this.details.set(details);
        } catch {
            if (generation !== this.loadGeneration) return;
            this.details.set(null);
            this.loadError.set('Could not load this collection.');
        }
    }
}
