import { Injectable, InjectionToken, inject } from '@angular/core';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';

import { ExportDocument } from '../utils/export.utils';
import { buildPdfDefinition } from '../utils/pdf-definition.utils';

export interface PdfExporter {
    generate(document: ExportDocument): Promise<Blob>;
}

interface PdfDocumentHandle {
    getBlob(): Promise<Blob>;
}

interface PdfMakeModule {
    createPdf(definition: TDocumentDefinitions): PdfDocumentHandle;
    addVirtualFileSystem(files: Record<string, string>): void;
}

type PdfFontsVfs = Record<string, string>;

function moduleValue<T>(module: T | { default: T }): T {
    return (module as { default?: T }).default ?? (module as T);
}

/** The only module that knows pdfmake; loads the library and fonts on first use. */
@Injectable({ providedIn: 'root' })
export class PdfmakePdfExporter implements PdfExporter {
    private pdfMakeReady: Promise<PdfMakeModule> | null = null;

    async generate(document: ExportDocument): Promise<Blob> {
        const pdfMake = await this.loadPdfMake();
        return pdfMake.createPdf(buildPdfDefinition(document)).getBlob();
    }

    private loadPdfMake(): Promise<PdfMakeModule> {
        if (!this.pdfMakeReady) {
            this.pdfMakeReady = this.importPdfMake().catch((error: unknown) => {
                this.pdfMakeReady = null;
                throw error;
            });
        }
        return this.pdfMakeReady;
    }

    private async importPdfMake(): Promise<PdfMakeModule> {
        const [pdfMakeModule, fontsModule] = await Promise.all([
            import('pdfmake/build/pdfmake'),
            import('pdfmake/build/vfs_fonts'),
        ]);
        const pdfMake = moduleValue(
            pdfMakeModule as unknown as PdfMakeModule | { default: PdfMakeModule },
        );
        const fonts = moduleValue(
            fontsModule as unknown as PdfFontsVfs | { default: PdfFontsVfs },
        );
        pdfMake.addVirtualFileSystem(fonts);
        return pdfMake;
    }
}

export const PDF_EXPORTER = new InjectionToken<PdfExporter>('PDF_EXPORTER', {
    providedIn: 'root',
    factory: () => inject(PdfmakePdfExporter),
});
