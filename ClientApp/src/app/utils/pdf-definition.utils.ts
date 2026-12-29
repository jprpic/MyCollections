import type { Content, TDocumentDefinitions, TableCell } from 'pdfmake/interfaces';

import { ExportDocument } from './export.utils';

/**
 * Builds the pdfmake document definition for an export: A4 portrait, the title and optional
 * description at the top, and one table per section. A bundle adds a section heading per
 * collection with a page break before every section after the first. No header, footer, or
 * page numbers are drawn.
 */
export function buildPdfDefinition(document: ExportDocument): TDocumentDefinitions {
    const content: Content[] = [
        { text: document.title, fontSize: 18, bold: true, margin: [0, 0, 0, 4] },
    ];
    if (document.description) {
        content.push({
            text: document.description,
            fontSize: 10,
            color: '#555555',
            margin: [0, 0, 0, 4],
        });
    }

    document.sections.forEach((section, index) => {
        if (document.kind === 'bundle') {
            content.push({
                text: section.title,
                fontSize: 13,
                bold: true,
                margin: [0, index === 0 ? 16 : 0, 0, 2],
                ...(index > 0 ? { pageBreak: 'before' as const } : {}),
            });
            if (section.description) {
                content.push({
                    text: section.description,
                    fontSize: 9,
                    color: '#555555',
                    margin: [0, 0, 0, 4],
                });
            }
        }

        const header: TableCell[] = section.columns.map((column) => column.label);
        const body: TableCell[][] = [
            header,
            ...section.rows.map((row): TableCell[] =>
                row.cells.map((cell) => (cell === '' ? ' ' : cell)),
            ),
        ];
        content.push({
            table: {
                headerRows: 1,
                widths: section.columns.map(() => '*' as const),
                body,
            },
            layout: 'lightHorizontalLines',
            fontSize: 8,
            margin: [0, 6, 0, index === document.sections.length - 1 ? 0 : 12],
        });
    });

    return {
        pageSize: 'A4',
        pageMargins: [40, 48, 40, 48],
        info: { title: document.title },
        content,
        defaultStyle: { fontSize: 9 },
    };
}
