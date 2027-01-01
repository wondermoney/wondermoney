# Documentation content conventions

## Localized content

- Each page has paired `en`, `pt`, and `es` siblings under `content/docs/`. Never ship a change to one locale without verifying the other two.
- An `it`, `de` or `fr` page is optional: a missing one shows the English text with a notice. One that exists must match the English page, with its anchor (`[#english-anchor]`) on every heading; `CONTRIBUTING.md`, "Italian, German and French documentation", has the rules.
- Locale navigation order is defined per-section in each section's `meta.json`. Add new pages there, not just on disk.
- After adding, editing, moving or deleting a page, run `pnpm --filter @wondermoney/docs lastmod` and commit `content/lastmod.json`: it dates the page in the sitemap, and the docs lint fails while it is stale.
- `de` pages address the reader as **Sie** and use the terms in `docs/german-terms.md`. `CONTRIBUTING.md` has the rules, and `lib/de-form-of-address.test.ts` checks them.
- `pt` pages are European Portuguese and address the reader as **tu** ("Abre as Definições", "a tua conta", "Se quiseres…"), never "você" or the formal third person. `CONTRIBUTING.md` has the rule and examples. The legal pages under `app/(legal-pt)/` are the exception: they keep the formal "o utilizador" register.

## Images

- **Required:** `alt` text on every image. No decorative-only images without `alt=""` (and only if the image is truly decorative).
- **Recommended:** a one-line caption that names what the reader is looking at.
- **Format:** PNG only. Do not use SVG for UI captures.
- **Resolution:** capture at 2× device scale on a 1440×900 viewport.
- **Path convention:** `/images/docs/<section>/<page-slug>-<step>.png` (where `<step>` is a short kebab-case name like `overview`, `pick-bank`, `review-transaction`). The file lives at `apps/docs/public/images/docs/<section>/<page-slug>-<step>.png`.
- **Aspect ratio:** include `width` and `height` props so the renderer reserves space and avoids layout shift.

## How to add a new screenshot

1. Capture the raw full-page PNG into `apps/dogfood-output/docs-screens/<section>/<page-slug>-<step>.png` (gitignored; both scripts resolve it two levels above `apps/docs/scripts/`); `scripts/capture-screens.ts` automates this.
2. Crop to the relevant UI bounds with `scripts/crop-screens.ts`, which writes the cropped PNG to `public/images/docs/<section>/<page-slug>-<step>.png`.
3. Add a `<DocsImage>` reference in the matching MDX file under `content/docs/en/`. Include `alt`, `width`, `height`, and a one-line `caption`.
4. Mirror the reference in the matching `content/docs/pt/` and `content/docs/es/` files when the corresponding screenshot has been captured in that locale.
5. Run `pnpm --filter @wondermoney/docs type-check` and `build` to confirm no broken refs.
