import { describe, expect, it } from 'vitest';

import { ExportDocument, ExportSection } from './export.utils';
import { buildPdfDefinition } from './pdf-definition.utils';

function section(overrides: Partial<ExportSection> = {}): ExportSection {
    return {
        collectionId: 'collection-1',
        title: 'Vinyls',
        description: 'Records I own',
        columns: [
            { id: 'column-name', label: 'Name' },
            { id: 'column-year', label: 'Year' },
        ],
        rows: [{ cells: ['Kind of Blue', '1959'] }],
        ...overrides,
    };
}

function collectionDocument(overrides: Partial<ExportDocument> = {}): ExportDocument {
    return {
        kind: 'collection',
        title: 'Vinyls',
        description: 'Records I own',
        sections: [section()],
        ...overrides,
    };
}

function bundleDocument(sections: ExportSection[] = [
    section(),
    section({
        collectionId: 'collection-2',
        title: 'Wishlist',
        description: null,
        columns: [{ id: 'column-name', label: 'Name' }],
        rows: [{ cells: ['Blue Train'] }],
    }),
]): ExportDocument {
    return {
        kind: 'bundle',
        title: 'Records',
        description: 'My vinyls',
        sections,
    };
}

interface ContentBlock {
    text?: string;
    pageBreak?: string;
    headerRows?: number;
    widths?: string[];
    body?: (string | { text: string })[][];
    table?: { headerRows: number; widths: string[]; body: (string | { text: string })[][] };
}

function contentOf(document: ExportDocument): ContentBlock[] {
    const definition = buildPdfDefinition(document);
    return definition.content as unknown as ContentBlock[];
}

describe('buildPdfDefinition', () => {
    it('lays out a collection export on A4 with its title, description, and one table', () => {
        const definition = buildPdfDefinition(collectionDocument());
        const content = contentOf(collectionDocument());

        expect(definition.pageSize).toBe('A4');
        expect(definition.info).toEqual({ title: 'Vinyls' });
        expect(definition.header).toBeUndefined();
        expect(definition.footer).toBeUndefined();
        expect(content).toHaveLength(3);
        expect(content[0].text).toBe('Vinyls');
        expect(content[1].text).toBe('Records I own');

        const table = content[2].table!;
        expect(table.headerRows).toBe(1);
        expect(table.widths).toEqual(['*', '*']);
        expect(table.body).toEqual([
            ['Name', 'Year'],
            ['Kind of Blue', '1959'],
        ]);
        expect(content[2].pageBreak).toBeUndefined();
    });

    it('omits the description block when there is none', () => {
        const content = contentOf(collectionDocument({ description: null }));

        expect(content.map((block) => block.text)).toEqual(['Vinyls', undefined]);
        expect(content).toHaveLength(2);
    });

    it('renders a table header only for a collection with no entries', () => {
        const content = contentOf(collectionDocument({
            sections: [section({ rows: [] })],
        }));

        expect(content[2].table!.body).toEqual([['Name', 'Year']]);
    });

    it('renders blank cells as a single space to keep the row height', () => {
        const content = contentOf(collectionDocument({
            sections: [section({ rows: [{ cells: ['', '1959'] }] })],
        }));

        expect(content[2].table!.body[1]).toEqual([' ', '1959']);
    });

    it('adds a section heading for every bundle collection and page-breaks after the first', () => {
        const content = contentOf(bundleDocument());

        expect(content[0].text).toBe('Records');
        expect(content[1].text).toBe('My vinyls');

        // First section: heading, description, table with no page break.
        expect(content[2].text).toBe('Vinyls');
        expect(content[2].pageBreak).toBeUndefined();
        expect(content[3].text).toBe('Records I own');
        expect(content[4].table!.body).toEqual([
            ['Name', 'Year'],
            ['Kind of Blue', '1959'],
        ]);

        // Second section: heading carries the page break, no description block.
        expect(content[5].text).toBe('Wishlist');
        expect(content[5].pageBreak).toBe('before');
        expect(content[6].table!.body).toEqual([
            ['Name'],
            ['Blue Train'],
        ]);
        expect(content).toHaveLength(7);
    });

    it('uses the selected columns for the star widths', () => {
        const content = contentOf(collectionDocument({
            sections: [section({
                columns: [
                    { id: 'column-name', label: 'Name' },
                    { id: 'column-condition', label: 'Condition' },
                    { id: 'column-year', label: 'Year' },
                ],
                rows: [{ cells: ['Kind of Blue', 'M', '1959'] }],
            })],
        }));

        expect(content[2].table!.widths).toEqual(['*', '*', '*']);
        expect(content[2].table!.body[0]).toEqual(['Name', 'Condition', 'Year']);
    });

    it('renders only the title and description for a bundle with no sections', () => {
        const content = contentOf(bundleDocument([]));

        expect(content.map((block) => block.text)).toEqual(['Records', 'My vinyls']);
    });
});
