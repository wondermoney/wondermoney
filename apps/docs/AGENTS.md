# DOCUMENTATION SITE KNOWLEDGE BASE

## OVERVIEW

Next.js 16/Fumadocs 17 site with React 19 and MDX content, `en`, `pt`, `es`,
`it`, `de` and `fr` locales (`en` is default; `it`, `de` and `fr` are translated page by page), and generated search/LLM/OG endpoints. Node 26 (root `.nvmrc`)
and pnpm from the repository root; `pnpm dev:docs` at the root starts it.

Next.js has breaking changes since most training data. Before writing Next-specific code, read the guide for the installed version in `../../node_modules/next/dist/docs/` (the install is hoisted to the repository root). `agentRules: false` and `experimental.agentUpgrade: false` in the Next config stop `next dev` from adding its own notes to this file.

## STRUCTURE

```text
app/[lang]/docs/       # Fumadocs layout and catch-all content page
app/api/search/        # Search endpoint
app/llms*.{txt,mdx}/   # LLM-readable content endpoints
app/og/                # Generated Open Graph images
app/indexnow-key.txt/  # IndexNow key from INDEXNOW_KEY, read per request (packages/indexnow)
app/(legal)/           # en legal pages; (legal-pt) and (legal-es) mirror them
content/docs/          # Paired en, pt, and es MDX content; it, de and fr page by page
content/lastmod.json   # Each page source's hash and the date it last changed (sitemap lastmod)
lib/content.ts         # The content files and their frontmatter schemas
lib/source.ts          # Shared Fumadocs loader
lib/search.ts          # Search endpoint, one index per locale
lib/metadata.ts        # Canonical/hreflang helpers
lib/schema.ts          # Structured data
lib/lastmod.ts         # Sitemap dates from content/lastmod.json
proxy.ts               # Next 16 request gate/rewrites, not middleware.ts
```

## WHERE TO LOOK

| Task | Location | Notes |
|------|----------|-------|
| Documentation content | `content/docs/AGENTS.md` | Locale parity and MDX rules |
| Content loader | `lib/source.ts`, `lib/content.ts` | Feeds docs/search/LLM/OG |
| Request rewrites | `proxy.ts` | Legal-page pass-through, `/en/about/*` redirect, Markdown requests |
| SEO | `lib/metadata.ts`, `lib/schema.ts`, `app/sitemap.ts` | Canonical, hreflang, JSON-LD |
| Sitemap dates and IndexNow | `scripts/lastmod.mjs`, `content/lastmod.json`, `scripts/indexnow-submit.mjs`, `app/indexnow-key.txt/` | Setup in `docs/ai-referral-measurement.md` at the repository root, step 4; the shared step is `packages/indexnow` |
| Screenshots | `content/docs/AGENTS.md`, `scripts/capture-screens.ts`, `scripts/crop-screens.ts` | Image conventions; `docs/brand-checklist.md` for visuals |

## CONVENTIONS

- Documentation voice is calm, precise, and non-promotional: no hype, emoji, exclamation-heavy copy, gradients, badges, or generic illustrations.
- Use screenshots and flow diagrams when they clarify behavior; keep legal/product claims aligned with canonical root documents.
- `proxy.ts` is the request interception entry. Preserve the legal-page pass-through (and the `/en/about/<page>` → `/about/<page>` redirect) and explicit Markdown/`Accept: text/markdown` rewrites.
- The legal pages exist in all three locales and are **not** Fumadocs content — they are route groups under `app/`. A change to one must be mirrored in the other two, and each carries a governing-language clause naming the English version as authoritative.
- The Privacy Policy's sub-processor list is a GDPR Article 13/14 disclosure, not copy. `content/sub-processors.json` is its source of truth and `pnpm check:sub-processors` diffs it against all three locale documents in both directions. Adding a third party that touches customer data (anywhere in `apps/api`, `apps/web`, the marketing site or here) means adding it there and disclosing it in all three locales.
- `pnpm lint` deliberately runs that check as well as ESLint, because CI runs `lint`. If it ever moves, it must stay in something CI runs: a disclosure guard nobody executes is the failure it exists to prevent.
- `lib/source.ts` is shared by pages, search, Markdown/LLM output, and OG generation; content-shape changes affect all surfaces.
- `lib/content.ts` says which files are docs content and how they are checked. The bundler expands its `defineDocs` call, so there is no generated collection to run or commit, and nothing outside a build or `next dev` can import `lib/source.ts`.
- A sitemap `lastmod` is the date the page's source last changed, never the build time: `app/sitemap.ts` reads it from `content/lastmod.json`. After adding, editing, moving or deleting a docs page, a legal page or the home page, run `pnpm --filter @wondermoney/docs lastmod` and commit the manifest; `pnpm lint` (and `lib/lastmod.test.ts`) fail while it is stale. On a merge conflict in it, take either side and run the command again. The image build has no git history, so nothing reads git at build time.
- `pnpm build` ends with `scripts/indexnow-submit.mjs`, which sends the URLs whose sitemap entry changed since the live deploy to IndexNow. It submits only with `INDEXNOW_SUBMIT=1` (or `VERCEL_ENV=production`) and never fails the build. The image build sets `INDEXNOW_SUBMIT=0`, and the deploy job of `docs-image.yml` submits instead, once the new version is live (`packages/indexnow/deploy.ts`).

## ANTI-PATTERNS

- Never add `middleware.ts` beside `proxy.ts` for the same routing concern.
- Never edit generated Next type output.
- Never ship a locale-specific content change without checking its paired document and navigation metadata.
- Never bypass metadata helpers with one-off canonical/hreflang/schema implementations.

## COMMANDS

```bash
pnpm dev
pnpm type-check   # Regenerates Next types before tsc
pnpm lint         # ESLint plus the sub-processor, locale-parity, rule-presets and lastmod checks
pnpm test         # vitest: lib/ and components/
pnpm lastmod      # update content/lastmod.json after changing pages
pnpm build        # next build, then the IndexNow step
```

CI runs type-check, lint, test and build. `NEXT_PUBLIC_SITE_URL` controls public canonical URL
generation.
