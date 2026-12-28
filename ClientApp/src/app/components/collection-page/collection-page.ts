import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';

import { Collection } from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { CollectionViewComponent } from '../collection-view/collection-view';
import { NotFoundPageComponent } from '../not-found-page/not-found-page';

@Component({
    selector: 'app-collection-page',
    standalone: true,
    imports: [CollectionViewComponent, NotFoundPageComponent],
    templateUrl: './collection-page.html',
})
export class CollectionPageComponent {
    private readonly library = inject(LibraryService);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    protected readonly collectionId = signal<string | null>(null);
    protected readonly redirecting = signal(false);

    constructor() {
        this.route.paramMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => {
                this.redirecting.set(false);
                this.collectionId.set(params.get('collectionId'));
            });
    }

    protected async onLoaded(collection: Collection): Promise<void> {
        const bundleId = collection.bundleId;
        if (!bundleId) return;
        this.redirecting.set(true);
        try {
            const bundle = await this.library.getBundle(bundleId);
            if (this.collectionId() !== collection.id) return;
            if (!bundle) {
                this.redirecting.set(false);
                return;
            }
            const first = bundle.collections[0];
            const target = first && first.id === collection.id
                ? ['/bundles', bundleId]
                : ['/bundles', bundleId, 'collections', collection.id];
            await this.router.navigate(target, { replaceUrl: true });
        } catch {
            // Render the collection standalone when the bundle lookup fails.
            if (this.collectionId() === collection.id) {
                this.redirecting.set(false);
            }
        }
    }

    protected onDeleted(): void {
        void this.router.navigate(['/']);
    }
}
