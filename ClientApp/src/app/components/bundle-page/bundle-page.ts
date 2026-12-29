import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { BundleDetails } from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { OwnerScopeService } from '../../services/owner-scope.service';
import { ExportTarget } from '../../utils/export.utils';
import { BackLinkComponent } from '../back-link/back-link';
import { BundleSettingsComponent } from '../bundle-settings/bundle-settings';
import { CollectionViewComponent } from '../collection-view/collection-view';
import { ExportModalComponent } from '../export-modal/export-modal';
import { NotFoundPageComponent } from '../not-found-page/not-found-page';

@Component({
    selector: 'app-bundle-page',
    standalone: true,
    imports: [
        RouterLink,
        BackLinkComponent,
        NotFoundPageComponent,
        CollectionViewComponent,
        BundleSettingsComponent,
        ExportModalComponent,
    ],
    templateUrl: './bundle-page.html',
    styleUrl: './bundle-page.css',
})
export class BundlePageComponent {
    private readonly library = inject(LibraryService);
    private readonly ownerScope = inject(OwnerScopeService);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    protected readonly details = signal<BundleDetails | null>(null);
    protected readonly activeId = signal<string | null>(null);
    protected readonly notFound = signal(false);
    protected readonly loadError = signal('');
    protected readonly settingsOpen = signal(false);
    protected readonly exportOpen = signal(false);
    protected readonly exportTarget = computed<ExportTarget>(() => ({
        kind: 'bundle',
        bundleId: this.details()?.bundle.id ?? '',
    }));
    private loadGeneration = 0;
    private currentBundleId = '';
    private lastOwnerId: string;

    constructor() {
        this.lastOwnerId = this.ownerScope.activeOwnerId();
        this.route.paramMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => {
                const bundleId = params.get('bundleId') ?? '';
                const requested = params.get('collectionId');
                void this.loadBundle(bundleId, requested);
            });

        effect(() => {
            const ownerId = this.ownerScope.activeOwnerId();
            untracked(() => {
                if (ownerId === this.lastOwnerId) return;
                this.lastOwnerId = ownerId;
                const bundleId = this.route.snapshot.paramMap.get('bundleId') ?? '';
                if (!bundleId) return;
                const requested = this.route.snapshot.paramMap.get('collectionId');
                void this.loadBundle(bundleId, requested);
            });
        });

        effect(() => {
            const version = this.ownerScope.refreshVersion();
            if (version === 0) return;
            untracked(() => {
                void this.reloadDetails();
            });
        });
    }

    protected tabRoute(bundleId: string, memberId: string, first: boolean): string[] {
        return first
            ? ['/bundles', bundleId]
            : ['/bundles', bundleId, 'collections', memberId];
    }

    protected openSettings(): void {
        this.settingsOpen.set(true);
    }

    protected closeSettings(): void {
        this.settingsOpen.set(false);
    }

    protected openExport(): void {
        this.settingsOpen.set(false);
        this.exportOpen.set(true);
    }

    protected closeExport(): void {
        this.exportOpen.set(false);
    }

    protected onBundleDeleted(): void {
        this.settingsOpen.set(false);
        this.exportOpen.set(false);
        void this.router.navigate(['/']);
    }

    protected async onCollectionDeleted(): Promise<void> {
        await this.reloadDetails();
    }

    protected async onSettingsChanged(): Promise<void> {
        await this.reloadDetails();
    }

    private async loadBundle(bundleId: string, requested: string | null): Promise<void> {
        const generation = ++this.loadGeneration;
        this.notFound.set(false);
        this.loadError.set('');
        try {
            const details = await this.library.getBundle(bundleId);
            if (generation !== this.loadGeneration) return;
            if (!details) {
                this.currentBundleId = '';
                this.details.set(null);
                this.activeId.set(null);
                this.settingsOpen.set(false);
                this.exportOpen.set(false);
                this.notFound.set(true);
                return;
            }
            this.currentBundleId = bundleId;
            this.details.set(details);
            this.applyTabResolution(details, requested);
        } catch {
            if (generation !== this.loadGeneration) return;
            this.currentBundleId = '';
            this.details.set(null);
            this.activeId.set(null);
            this.settingsOpen.set(false);
            this.exportOpen.set(false);
            this.loadError.set('Could not load this bundle.');
        }
    }

    private applyTabResolution(details: BundleDetails, requested: string | null): void {
        const members = details.collections;
        if (requested !== null && members.some((member) => member.id === requested)) {
            this.activeId.set(requested);
            return;
        }
        this.activeId.set(members[0]?.id ?? null);
        if (requested !== null) {
            void this.router.navigate(['/bundles', details.bundle.id], { replaceUrl: true });
        }
    }

    private async reloadDetails(): Promise<void> {
        const bundleId = this.currentBundleId;
        if (!bundleId) return;
        const generation = ++this.loadGeneration;
        try {
            const details = await this.library.getBundle(bundleId);
            if (generation !== this.loadGeneration) return;
            if (bundleId !== this.currentBundleId) return;
            if (!details) {
                this.notFound.set(true);
                this.currentBundleId = '';
                this.details.set(null);
                this.activeId.set(null);
                this.settingsOpen.set(false);
                this.exportOpen.set(false);
                return;
            }
            this.details.set(details);
            const active = this.activeId();
            if (active !== null && details.collections.some((member) => member.id === active)) {
                this.activeId.set(active);
                return;
            }
            this.activeId.set(details.collections[0]?.id ?? null);
            const requested = this.route.snapshot.paramMap.get('collectionId');
            if (requested !== null) {
                await this.router.navigate(['/bundles', bundleId], { replaceUrl: true });
            }
        } catch {
            if (generation !== this.loadGeneration) return;
            // Keep the bundle already visible when a reload fails.
        }
    }
}
