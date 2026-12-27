# Limits in a Single Config Table

Limits (entries and columns per collection, collections per bundle, bundles per user) live as rows in one small database config table, which is the single source of truth: the database functions that enforce them read it, and the client reads the same rows and caches them locally. There are no limit numbers duplicated in client code or in check constraints.

The limits change easily by design, and a number written both as an env constant and as a database constraint drifts the moment one side changes. One readable table also removes the need for a build-time env value that the browser has to trust. The trade-off is that the client's pre-check depends on a successful read; it deliberately fails open before the first read, because the database rejects an over-limit write anyway and the client check is only there to give an immediate, friendly message.

## Guardrails

- The config table holds no user data and is the only table readable without a session.
- The client enforces a limit only from cached config; the database is authoritative on every synced write.
- A rejected action changes nothing and names the limit that was hit; there are no silent failures or partial writes.

## References

- Feature spec: [MyCollections](../features/my-collections.md)
- Domain rules in [CONTEXT.md](../../CONTEXT.md): Limit.
