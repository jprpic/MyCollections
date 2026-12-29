# Print-Based PDF Export

Superseded by [0005 Browser-Generated PDF Export](./0005-browser-generated-pdf-export.md).

Collection and bundle PDF export is the browser's own print dialog over a dedicated print view, driven by print CSS — no PDF library, no server-side generation, no downloaded file. Export always renders the full collection regardless of the active filters, and a bundle export renders one page-broken section per collection, every collection included whatever its visibility.

A hand-written PDF layout engine is a second rendering system to maintain and the one place a free, dependency-free app would most plausibly pull in a large library; the print dialog already gives page size, orientation, margins, and paper selection for free, and it works offline. The trade-off is that page numbers and running headers/footers belong to the browser, so the app does not draw its own. Large collections (up to the entry limit) render into the print document in chunks before printing is invoked, so the browser stays responsive instead of freezing on one enormous layout.

## Guardrails

- No PDF library, no generated PDF files, no custom page numbers or running headers.
- Export of another user's collection is not offered; reader views have no export.
- Rows are never virtualized out of the print document; every entry is present when printing is invoked.

## References

- Feature spec: [MyCollections](../features/my-collections.md)
- Domain rules in [CONTEXT.md](../../CONTEXT.md): Print view.
