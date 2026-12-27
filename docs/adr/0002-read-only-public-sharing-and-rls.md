# Read-Only Public Sharing Over Row-Level Security

Sharing is read-only and requires a signed-in reader. Public collections, bundles, and profiles are exposed as direct Supabase selects governed by row-level security; nothing anonymous can read any user data table, and every write still goes through the owner-checked sync RPCs. Public visibility is a per-record property, independent per collection and per bundle, so a public bundle can point at a private collection without exposing it.

Sign-in is a scraping barrier, not a permission: without it, a publishable key is enough to walk public data, and this app's creator does not want bots reading private-listing metadata or mass-exporting collections. Read-only is what makes sharing simple: there is no shared editing, no invitations, no membership, and no non-owner write path to reason about. Using RLS instead of a separate "share" read API keeps the reader views thin and makes the security rule live in one place the database enforces.

## Guardrails

- No `anon` policy exists on any user data table; only the limits config table is readable without a session.
- A reader can select a public bundle, a public collection, and the columns, entries, and cell values of a public collection — and nothing else. A private collection inside a public bundle is not readable and never appears as a tab.
- Every not-visible case (private, deleted, missing) yields the same row-less result and renders the same 404 page, so a reader cannot distinguish private from deleted.
- Reader views offer sort and filter only: no row form, no column editing, no PDF export.
- The security rule is proven by database tests, not by inspection: a signed-in non-owner reads public data, cannot read private data, cannot write, and `anon` reads no user table.

## Considered Options

- **Share tokens in the URL with a public read RPC**: rejected as extra surface and state (token issuance, revocation, rotation) for a two-user app whose goal is just "share a link with a signed-in collector".
- **Anonymous reading for public items**: rejected — it is what makes bots trivial; the cost is one sign-in step.

## References

- Feature spec: [MyCollections](../features/my-collections.md)
- Domain rules in [CONTEXT.md](../../CONTEXT.md): Reader, Visibility, Share link, Not visible.
