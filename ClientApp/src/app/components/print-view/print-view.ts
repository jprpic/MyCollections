import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { combineLatest } from 'rxjs';

import { Collection, Column, EntryRow } from '../../models/library.model';
import { LibraryService } from '../../services/library.service';
import { orderBundleMembers } from '../../utils/bundle.utils';
import { orderColumns } from '../../utils/column-editing.utils';
import { formatCellValue } from '../../utils/entry-values.utils';
import {
    PrintTargetKind,
    buildPrintChunks,
    parsePrintSort,
    printViewState,
} from '../../utils/print-view.utils';
import { TableSort, applyTableView } from '../../utils/table-view.utils';
import { NotFoundPageComponent } from '../not-found-page/not-found-page';

interface PrintDocumentDetails {
    kind: PrintTargetKind;
    title: string;
    description: string | null;
}

interface PrintSection {
    collection: Collection;
    columns: Column[];
    rows: EntryRow[];
}

interface PrintProgress {
    rendered: number;
    total: number;
}

function nextFrame(): Promise<void> {
    return new Promise((resolve) => {
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => resolve());
        } else {
            setTimeout(resolve, 0);
        }
    });
}

@Component({
    selector: 'app-print-view',
    standalone: true,
    imports: [RouterLink, NotFoundPageComponent],
    templateUrl: './print-view.html',
    styleUrl: './print-view.css',
})
export class PrintViewComponent {
    private readonly library = inject(LibraryService);
    private readonly route = inject(ActivatedRoute);
    private readonly destroyRef = inject(DestroyRef);
    protected readonly notFound = signal(false);
    protected readonly loadError = signal('');
    protected readonly document = signal<PrintDocumentDetails | null>(null);
    protected readonly sections = signal<PrintSection[]>([]);
    protected readonly progress = signal<PrintProgress | null>(null);
    private readonly target = signal<{ kind: PrintTargetKind; id: string }>({
        kind: 'collection',
        id: '',
    });
    protected readonly backRoute = computed<string[]>(() => {
        const { kind, id } = this.target();
        return kind === 'bundle' ? ['/bundles', id] : ['/collections', id];
    });
    private loadGeneration = 0;
    private destroyed = false;

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.destroyed = true;
            this.loadGeneration += 1;
        });

        combineLatest([this.route.paramMap, this.route.queryParamMap])
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(([params, query]) => {
                const kind = this.printTarget();
                const id = kind === 'bundle'
                    ? params.get('bundleId') ?? ''
                    : params.get('collectionId') ?? '';
                const requestedSort = kind === 'collection'
                    ? parsePrintSort(query.get('sort'), query.get('dir'))
                    : null;
                void this.start(kind, id, requestedSort);
            });
    }

    protected cellText(column: Column, row: EntryRow): string {
        return formatCellValue(column, row.values[column.id]);
    }

    private printTarget(): PrintTargetKind {
        return this.route.snapshot.data['printTarget'] === 'bundle' ? 'bundle' : 'collection';
    }

    private async start(
        kind: PrintTargetKind,
        id: string,
        requestedSort: TableSort | null,
    ): Promise<void> {
        const generation = ++this.loadGeneration;
        this.target.set({ kind, id });
        this.notFound.set(false);
        this.loadError.set('');
        this.document.set(null);
        this.sections.set([]);
        this.progress.set(null);
        try {
            if (kind === 'collection') {
                await this.prepareCollection(id, requestedSort, generation);
            } else {
                await this.prepareBundle(id, generation);
            }
        } catch {
            if (this.stale(generation)) return;
            this.loadError.set('Could not prepare this export.');
        }
    }

    private async prepareCollection(
        collectionId: string,
        requestedSort: TableSort | null,
        generation: number,
    ): Promise<void> {
        const section = await this.loadSection(collectionId, requestedSort);
        if (this.stale(generation)) return;
        if (!section) {
            this.notFound.set(true);
            return;
        }
        this.document.set({
            kind: 'collection',
            title: section.collection.name,
            description: section.collection.description,
        });
        await this.revealAndPrint([section], generation);
    }

    private async prepareBundle(bundleId: string, generation: number): Promise<void> {
        const details = await this.library.getBundle(bundleId);
        if (this.stale(generation)) return;
        if (!details) {
            this.notFound.set(true);
            return;
        }
        const prepared: PrintSection[] = [];
        for (const member of orderBundleMembers(details.collections)) {
            const section = await this.loadSection(member.id, null);
            if (this.stale(generation)) return;
            if (section) prepared.push(section);
        }
        this.document.set({
            kind: 'bundle',
            title: details.bundle.name,
            description: details.bundle.description,
        });
        await this.revealAndPrint(prepared, generation);
    }

    private async loadSection(
        collectionId: string,
        requestedSort: TableSort | null,
    ): Promise<PrintSection | null> {
        const [details, entries] = await Promise.all([
            this.library.getCollection(collectionId),
            this.library.listEntries(collectionId),
        ]);
        if (!details) return null;
        const columns = orderColumns(details.columns);
        const rows = applyTableView(columns, entries, printViewState(columns, requestedSort));
        return { collection: details.collection, columns, rows };
    }

    private async revealAndPrint(
        prepared: PrintSection[],
        generation: number,
    ): Promise<void> {
        const chunks = buildPrintChunks(prepared);
        const total = prepared.reduce((sum, section) => sum + section.rows.length, 0);
        const sections: PrintSection[] = prepared.map((section) => ({
            collection: section.collection,
            columns: section.columns,
            rows: [],
        }));
        this.sections.set(sections);
        this.progress.set({ rendered: 0, total });

        let rendered = 0;
        for (let index = 0; index < chunks.length; index++) {
            const chunk = chunks[index];
            if (index > 0) {
                await nextFrame();
                if (this.stale(generation)) return;
            }
            const current = sections[chunk.sectionIndex];
            sections[chunk.sectionIndex] = {
                ...current,
                rows: [...current.rows, ...chunk.rows],
            };
            this.sections.set([...sections]);
            rendered += chunk.rows.length;
            this.progress.set({ rendered, total });
        }

        await nextFrame();
        if (this.stale(generation)) return;
        this.progress.set(null);
        window.print();
    }

    private stale(generation: number): boolean {
        return this.destroyed || generation !== this.loadGeneration;
    }
}
