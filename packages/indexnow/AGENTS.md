# @wondermoney/indexnow

IndexNow for the two sites WonderMoney builds on Vercel, the landing site (`apps/landing`) and the
docs site (`apps/docs`): the key route's response and the build's last step, which sends the URLs
a production deploy adds, removes or re-dates to `api.indexnow.org`. A private workspace package
with no dependencies. Setup and operation: `docs/ai-referral-measurement.md`, step 4.

## How the apps use it

- **The key route**, `GET /indexnow-key.txt`, returns `indexNowKeyResponse(process.env)`: the
  `INDEXNOW_KEY` value read at request time, or 404 when it is unset or malformed
  (`apps/landing/src/pages/indexnow-key.txt.ts`, `apps/docs/app/indexnow-key.txt/route.ts`).
- **The submit step** is each app's `scripts/indexnow-submit.mjs`, run after the build. It calls
  `runIndexNow` with the site, its live sitemap URL, its own user agent and a reader for the
  sitemap the build wrote; everything else (the production gate, the live key check, the diff, the
  POSTs and the never-fail rule) is here.

## Rules

- `index.ts` is the whole package, and plain Node runs it through the apps' build scripts with
  type stripping: erasable TypeScript only (`erasableSyntaxOnly`), no imports, no dependencies.
  Next transpiles it for the docs site (`transpilePackages`) and Vite for the landing site.
- The step never fails a build and never throws; a new failure path returns through `skip`.
- A change here changes both sites' builds: run this package's tests and the landing's
  `src/lib/indexNow.test.ts`, which tests the landing step end to end through this package.

## Commands

```bash
pnpm test         # vitest
pnpm type-check
pnpm lint
```
