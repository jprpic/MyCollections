import { Component, DestroyRef, HostListener, OnInit, computed, inject, input, output, signal } from '@angular/core';

import { EntryRow } from '../../models/library.model';
import { DialogBackOutcome, DialogBackService } from '../../services/dialog-back.service';
import { LibraryService } from '../../services/library.service';
import { PDF_EXPORTER } from '../../services/pdf-exporter';
import { orderBundleMembers } from '../../utils/bundle.utils';
import { orderColumns } from '../../utils/column-editing.utils';
import { downloadBlob } from '../../utils/download.utils';
import {
    ExportDocument,
    ExportRow,
    ExportSourceSection,
    ExportTarget,
    buildExportChunks,
    buildExportDocument,
    exportFilename,
    exportViewState,
    selectExportSections,
} from '../../utils/export.utils';
import { applyTableView } from '../../utils/table-view.utils';

type ExportPhase = 'loading' | 'selecting' | 'rows' | 'pdf' | 'missing' | 'failed';

interface ExportProgress {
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
    selector: 'app-export-modal',
    standalone: true,
    templateUrl: './export-modal.html',
    styleUrl: './export-modal.css',
})
export class ExportModalComponent implements OnInit {
    readonly target = input.required<ExportTarget>();
    readonly closed = output<void>();

    private readonly library = inject(LibraryService);
    private readonly exporter = inject(PDF_EXPORTER);
    private readonly dialogBack = inject(DialogBackService);
    private readonly destroyRef = inject(DestroyRef);
    protected readonly phase = signal<ExportPhase>('loading');
    protected readonly documentTitle = signal('');
    protected readonly documentDescription = signal<string | null>(null);
    protected readonly sources = signal<ExportSourceSection[]>([]);
    protected readonly selection = signal<Record<string, string[]>>({});
    protected readonly progress = signal<ExportProgress | null>(null);
    protected readonly errorMessage = signal('');
    protected readonly missingMessage = signal('');
    protected readonly loadErrorMessage = signal('');
    protected readonly included = computed(() =>
        selectExportSections(this.sources(), this.selection()),
    );
    protected readonly generating = computed(() => {
        const phase = this.phase();
        return phase === 'rows' || phase === 'pdf';
    });
    protected readonly canExport = computed(
        () => this.phase() === 'selecting' && this.included().length > 0,
    );
    private loadGeneration = 0;
    private destroyed = false;

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.destroyed = true;
            this.loadGeneration += 1;
        });
    }

    ngOnInit(): void {
        this.dialogBack.guard(() => this.handleBack(), this.destroyRef);
        void this.load();
    }

    protected close(): void {
        if (this.generating()) return;
        this.closed.emit();
    }

    protected handleBack(): DialogBackOutcome {
        if (this.generating()) return 'stay';
        this.close();
        return 'close';
    }

    protected onBackdropClick(event: MouseEvent): void {
        if (event.target !== event.currentTarget) return;
        this.close();
    }

    @HostListener('document:keydown.escape')
    protected onEscape(): void {
        this.handleBack();
    }

    protected columnInputId(collectionId: string, columnId: string): string {
        return `export-column-${collectionId}-${columnId}`;
    }

    protected isSelected(collectionId: string, columnId: string): boolean {
        return (this.selection()[collectionId] ?? []).includes(columnId);
    }

    protected sectionSkipped(section: ExportSourceSection): boolean {
        return (this.selection()[section.collectionId] ?? []).length === 0;
    }

    protected toggleColumn(collectionId: string, columnId: string): void {
        if (this.generating()) return;
        const current = this.selection()[collectionId] ?? [];
        const next = current.includes(columnId)
            ? current.filter((id) => id !== columnId)
            : [...current, columnId];
        this.selection.set({ ...this.selection(), [collectionId]: next });
        if (this.errorMessage()) this.errorMessage.set('');
    }

    protected selectAllColumns(): void {
        if (this.generating()) return;
        const selection: Record<string, string[]> = {};
        for (const source of this.sources()) {
            selection[source.collectionId] = source.columns.map((column) => column.id);
        }
        this.selection.set(selection);
        if (this.errorMessage()) this.errorMessage.set('');
    }

    protected clearAllColumns(): void {
        if (this.generating()) return;
        const selection: Record<string, string[]> = {};
        for (const source of this.sources()) {
            selection[source.collectionId] = [];
        }
        this.selection.set(selection);
    }

    protected selectSectionColumns(collectionId: string): void {
        if (this.generating()) return;
        this.setSectionSelection(collectionId, this.sectionColumnIds(collectionId));
    }

    protected clearSectionColumns(collectionId: string): void {
        if (this.generating()) return;
        this.setSectionSelection(collectionId, []);
    }

    protected async exportPdf(): Promise<void> {
        if (this.phase() !== 'selecting' || this.included().length === 0) return;
        const generation = this.loadGeneration;
        const sections = this.included();
        const chunks = buildExportChunks(sections);
        const total = sections.reduce((sum, section) => sum + section.rows.length, 0);
        const rowsBySection: ExportRow[][] = sections.map(() => []);
        this.errorMessage.set('');
        this.phase.set('rows');
        this.progress.set({ rendered: 0, total });

        let rendered = 0;
        for (let index = 0; index < chunks.length; index++) {
            if (index > 0) {
                await nextFrame();
                if (this.stale(generation)) return;
            }
            const chunk = chunks[index];
            rowsBySection[chunk.sectionIndex].push(...chunk.rows);
            rendered += chunk.rows.length;
            this.progress.set({ rendered, total });
        }

        this.phase.set('pdf');
        this.progress.set(null);
        await nextFrame();
        if (this.stale(generation)) return;

        try {
            const document = buildExportDocument(
                this.target().kind,
                this.documentTitle(),
                this.documentDescription(),
                sections,
                rowsBySection,
            );
            const blob = await this.exporter.generate(document);
            if (this.stale(generation)) return;
            downloadBlob(blob, exportFilename(this.documentTitle()));
            this.closed.emit();
        } catch {
            if (this.stale(generation)) return;
            this.phase.set('selecting');
            this.progress.set(null);
            this.errorMessage.set('Could not create the PDF. Please try again.');
        }
    }

    private setSectionSelection(collectionId: string, columnIds: string[]): void {
        this.selection.set({ ...this.selection(), [collectionId]: columnIds });
        if (this.errorMessage()) this.errorMessage.set('');
    }

    private sectionColumnIds(collectionId: string): string[] {
        const source = this.sources().find((entry) => entry.collectionId === collectionId);
        return source ? source.columns.map((column) => column.id) : [];
    }

    private stale(generation: number): boolean {
        return this.destroyed || generation !== this.loadGeneration;
    }

    private async load(): Promise<void> {
        const generation = ++this.loadGeneration;
        try {
            const target = this.target();
            if (target.kind === 'collection') {
                const details = await this.library.getCollection(target.collectionId);
                if (this.stale(generation)) return;
                if (!details) {
                    this.missingMessage.set('This collection no longer exists.');
                    this.phase.set('missing');
                    return;
                }
                const entries = await this.library.listEntries(target.collectionId);
                if (this.stale(generation)) return;
                const columns = orderColumns(details.columns);
                const rows = applyTableView(
                    columns,
                    entries,
                    exportViewState(columns, target.sort),
                );
                this.present(
                    details.collection.name,
                    details.collection.description,
                    [{
                        collectionId: details.collection.id,
                        title: details.collection.name,
                        description: details.collection.description,
                        columns,
                        rows,
                    }],
                );
                return;
            }

            const bundleDetails = await this.library.getBundle(target.bundleId);
            if (this.stale(generation)) return;
            if (!bundleDetails) {
                this.missingMessage.set('This bundle no longer exists.');
                this.phase.set('missing');
                return;
            }
            const sources: ExportSourceSection[] = [];
            for (const member of orderBundleMembers(bundleDetails.collections)) {
                const [collectionDetails, entries] = await Promise.all([
                    this.library.getCollection(member.id),
                    this.library.listEntries(member.id),
                ]);
                if (this.stale(generation)) return;
                if (!collectionDetails) continue;
                const columns = orderColumns(collectionDetails.columns);
                const rows = applyTableView(columns, entries, exportViewState(columns, null));
                sources.push({
                    collectionId: collectionDetails.collection.id,
                    title: collectionDetails.collection.name,
                    description: collectionDetails.collection.description,
                    columns,
                    rows,
                });
            }
            this.present(bundleDetails.bundle.name, bundleDetails.bundle.description, sources);
        } catch {
            if (this.stale(generation)) return;
            this.loadErrorMessage.set('Could not prepare this export.');
            this.phase.set('failed');
        }
    }

    private present(
        title: string,
        description: string | null,
        sources: ExportSourceSection[],
    ): void {
        this.documentTitle.set(title);
        this.documentDescription.set(description);
        this.sources.set(sources);
        const selection: Record<string, string[]> = {};
        for (const source of sources) {
            selection[source.collectionId] = source.columns.map((column) => column.id);
        }
        this.selection.set(selection);
        this.phase.set('selecting');
    }
}
