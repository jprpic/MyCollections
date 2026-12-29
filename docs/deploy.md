## How to deploy new version

Run from the Angular project folder, `C:\Projects\MyCollections\ClientApp`:

```
ng build
npx angular-cli-ghpages --dir=dist/ClientApp/browser
```

`ng build` uses the `production` configuration by default. Its `baseHref` is already `/MyCollections/` in `angular.json`, so no `--base-href` flag is needed (the site is `https://jprpic.github.io/MyCollections/`). `angular-cli-ghpages` pushes `dist/ClientApp/browser` to the `gh-pages` branch and adds `.nojekyll` plus `404.html` (SPA deep-link fallback) automatically. Add `--dry-run` to build and inspect without pushing.

### First time only

- GitHub repo Settings → Pages → Build and deployment → Source: **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`. The first deploy creates the `gh-pages` branch.
- Supabase project Auth → URL Configuration → Redirect URLs: add `https://jprpic.github.io/MyCollections/**` so Google sign-in returns to the deployed app.
