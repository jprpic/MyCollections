# Browser-Generated PDF Export

Supersedes [0004 Print-Based PDF Export](./0004-print-based-pdf-export.md).

Collection and bundle PDF export generates a real PDF file in the browser and downloads it, instead of driving the browser's print dialog over a print view. Export opens a column-selection modal first: columns are checked per collection (all checked by default), unchecked columns are omitted, and a bundle section with no checked column is left out of the file. The file name is `<collection or bundle name>_<yyyy-mm-dd>.pdf`.

The print dialog put the file wherever the browser's "Save as PDF" printer lives and never told the app where, so the exported list could not be opened or found from the app and the flow felt foreign on both desktop and phone. A downloaded file is the expected export experience and still works offline with the PWA's cached lazy chunk. The cost is one PDF library (`pdfmake`, lazy-loaded) and a small layout definition to maintain; the library owns wrapping, column widths, and repeated table headers, and the document definition stays a pure, testable function. Page size is fixed to A4 and the embedded font covers Latin, Cyrillic, and Greek (CJK and emoji render blank).

## Guardrails

- No server-side generation, no non-PDF formats, no custom page numbers or running headers/footers.
- Export stays a read: no writes, no outbox operations, no remembered column selection.
- Export always includes every entry regardless of active filters; a collection export applies its active or default sort, a bundle export prints one section per collection in tab order each under its default sort, every collection included whatever its visibility.
- Export of another user's collection or bundle is not offered; reader views have no export.

## References

- Feature spec: [MyCollections](../features/my-collections.md)
- Design: [PDF export with column selection](../tickets/pdf-export-with-column-selection-implementation-design.md)
- Domain rules in [CONTEXT.md](../../CONTEXT.md): PDF export.
