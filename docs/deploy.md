## How to deploy new version

Run from the Angular project folder, `C:\Projects\MyCollections\ClientApp`:

```
ng build
npx angular-cli-ghpages --dir=dist/ClientApp/browser
```

`ng build` uses the `production` configuration by default. Its `baseHref` is already `/MyCollections/` in `angular.json`, so no `--base-href` flag is needed (the site is `https://jprpic.github.io/MyCollections/`). `angular-cli-ghpages` pushes `dist/ClientApp/browser` to the `gh-pages` branch and adds `.nojekyll` plus `404.html` (SPA deep-link fallback) automatically. Add `--dry-run` to build and inspect without pushing.

Deep links such as `/profile` or `/c/<id>` make the browser log `GET ... 404 (Not Found)`: GitHub Pages returns the `404.html` app shell with HTTP status 404. This is expected with the SPA fallback — the app still loads and routes normally.

### First time only

- Run the deploy command above once. `gh-pages` does not exist yet, so it will not appear in the Pages branch dropdown until that push creates it.
- GitHub repo Settings → Pages → Build and deployment → Source: **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`. (Until then, Pages is serving `main` as a Jekyll site.) Save and wait for the Pages build to finish.
- Push the database migrations to the hosted Supabase project (the production build calls `https://iycthwrskqadbqgzyzgv.supabase.co`, and a fresh project has no tables — every REST call 404s until this is done). Run in your own terminal because `login`/`link` prompt interactively:
  ```
  npx supabase login
  npx supabase link --project-ref iycthwrskqadbqgzyzgv
  npx supabase db push --remote --yes
  ```
  `db push` targets the local stack by default and prints "Local database is up to date."; pass `--remote` to target the linked hosted project. It applies `supabase/migrations/*.sql` only; the local `seed.sql` fixtures are not sent. Do not use `--include-seed`. Preview first with `npx supabase db push --remote --dry-run`.
- Supabase project Auth → URL Configuration: set Site URL to `https://jprpic.github.io/MyCollections/` and add Redirect URL `https://jprpic.github.io/MyCollections/**` so Google sign-in returns to the deployed app; enable the Google provider (client id/secret live in the Supabase Auth settings, not in app code).
