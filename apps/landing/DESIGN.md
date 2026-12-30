---
name: WonderMoney Marketing Site
description: A conversion-first, Stripe/Linear-register marketing site on the product app's Direction A tokens, in the same restrained violet.
colors:
  background: "oklch(98.5% 0.006 290)"
  foreground: "oklch(14.5% 0 0)"
  card: "oklch(98.5% 0.006 290)"
  primary: "oklch(48% 0.17 290)"
  primary-foreground: "oklch(98.6% 0.005 235.46)"
  secondary: "oklch(97% 0.007 290)"
  secondary-foreground: "oklch(20.5% 0 0)"
  muted: "oklch(97% 0.007 290)"
  muted-foreground: "oklch(53% 0.012 290)"
  accent: "oklch(97% 0.007 290)"
  accent-foreground: "oklch(20.5% 0 0)"
  destructive: "oklch(54% 0.245 27.325)"
  destructive-foreground: "oklch(97.1% 0.013 17.38)"
  destructive-text: "oklch(53% 0.2 27.325)"
  warning: "oklch(70% 0.15 75)"
  warning-foreground: "oklch(27% 0.05 75)"
  warning-text: "oklch(52% 0.115 75)"
  info: "oklch(48% 0.2 240)"
  info-foreground: "oklch(98% 0.01 240)"
  info-text: "oklch(51% 0.12 240)"
  success: "oklch(72% 0.16 150)"
  success-foreground: "oklch(27% 0.05 150)"
  success-text: "oklch(50% 0.145 150)"
  overlay: "oklch(14.5% 0.012 290)"
  border: "oklch(92.2% 0.008 290)"
  input-stroke: "oklch(64% 0.012 290)"
  ring: "oklch(54% 0.2 290)"
  chart-1-violet: "oklch(52% 0.17 290)"
  chart-2-amber: "oklch(62% 0.14 70)"
  chart-3-teal: "oklch(50% 0.13 170)"
  chart-4-vermillion: "oklch(58% 0.19 30)"
  chart-5-sky: "oklch(54% 0.13 235)"
  fuel-diesel: "oklch(52% 0.11 65)"
  fuel-gasoline95: "oklch(50% 0.1 165)"
  fuel-lpg: "oklch(52% 0.13 245)"
  paper-2: "oklch(97% 0.007 290)"
  paper-3: "oklch(92.5% 0.008 290)"
  ink-2: "oklch(37% 0 0)"
  border-2: "oklch(95% 0.006 290)"
typography:
  display:
    fontFamily: "Geist Variable, Geist, sans-serif"
    fontSize: "clamp(2.5rem, 5vw + 0.5rem, 4.75rem)"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Geist Variable, Geist, sans-serif"
    fontWeight: 600
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Geist Variable, Geist, sans-serif"
    fontWeight: 400
  label:
    fontFamily: "Geist Variable, Geist, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
  financial:
    fontFamily: "Geist Mono Variable, Geist Mono, monospace"
    fontWeight: 400
    fontFeature: "tabular-nums"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
  card: "8px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.secondary-foreground}"
    border: "1px {colors.input-stroke}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "40px"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.card}"
    padding: "24px"
---

# Design System: WonderMoney Marketing Site

## Overview

**Creative North Star: "The Calm Ledger"** — shared with the product app (`../web/DESIGN.md`). This is the same product's public face, not a separate brand: same violet, same restraint, same Stripe/Linear-adjacent modern-minimal register, chosen over editorial (too literary for a conversion-first site), atmospheric (a dark-tool register wrong for a trust-first consumer finance product), and playful (undersells "precise").

`apps/web/DESIGN.md` is upstream, and since the 2026-11 Hallmark polish this file's tokens match the app's Direction A values (`apps/web/theme/globals.css`) one for one. Where this file is silent, that file rules; every place this file diverges is named below with its reason, so a real decision stays legible instead of reading as drift.

**Named divergences from web (upstream):**
- **Light theme only.** The product app treats dark mode as first-class and paired; the marketing site ships light only. This is a scope decision — the marketing site's job is conversion for a visitor who hasn't chosen a theme preference for a product they don't use yet — not an oversight or a "dark mode not implemented yet."
- **Token storage form differs, values don't.** This project runs Tailwind in compat-config mode (`tailwind.config.mjs`, not a native `@theme` block) and stores decomposed OKLCH triplets consumed via `oklch(var(--x))` — e.g. `--primary: 48% 0.17 290`, wrapped at the call site — rather than web's complete `oklch(0.48 0.17 290)` values. The two apps agree on every shared value; only the CSS syntax for expressing it differs.
- **Additive tokens** `--paper-2` (= the app's secondary surface), `--paper-3`, `--ink-2`, `--border-2` and `--radius-card` (= the app's 8px card radius) exist here without a web equivalent, for section-background layering and softer secondary text that a dense product UI doesn't need as often as a scrolling marketing page does.

The site keeps its long-standing violet identity rather than pivoting hue: a full switch to blue was considered and declined specifically to preserve existing brand recognition (logo, App Store listing, prior marketing). What changed in the current system is the *execution* — chroma, value, and how sparingly the accent is spent — not the hue family.

**Retired in the 2026-11 polish** (were divergences, now match the app): the 6px base radius and 10px card radius (now 8px / 8px, controls 6px); the universal red destructive (now the app's `oklch(54% 0.245 27.325)` with a `-text` variant); the violet-tinted ink (now achromatic `oklch(14.5% 0 0)`); the 78% hairline (now the app's 92.2% hairline, with a separate 64% input stroke for form controls); and Geist Mono uppercase labels (labels are now the body face, sentence case, untracked).

**Key Characteristics:**
- Modern-minimal, Stripe/Linear/Vercel-adjacent register, same violet 290 and same token values as the product app
- Light-only; radius 8px cards, 6px controls, 4px badges, as in the app
- Two-font split: Geist Sans for language, Geist Mono reserved for financial figures only (balances, amounts, percentages, prices) with tabular numerals; never for labels
- Real product screenshots as primary marketing content, never stock photography or invented metrics
- Long-form content pages may carry one Hairline line figure as their subject, in the tokens (see Components)
- Hairline-driven surface language — borders over shadows, same as web

## Colors

A near-monochrome violet-tinted neutral system with a single sparing accent, matching the product app's palette value for value.

### Primary
- **Restrained Violet** (`oklch(48% 0.17 290)`): CTA fill, active nav state, focus rings, one highlighted data point per view. Capped at roughly 5% of any viewport — the same footprint discipline as `web/`.

### Neutral
- **Violet-Tinted Paper** (`oklch(98.5% 0.006 290)`): page canvas, card, and popover surface — all three share this exact value; hierarchy comes from a hairline border, not a lighter fill.
- **Ink** (`oklch(14.5% 0 0)`): primary text. Achromatic, as in the app: the tint would be imperceptible in text and only muddy it.
- **Quiet Violet Surface** (`oklch(97% 0.007 290)`; secondary, muted, accent and `--paper-2` all share it): hover/selected neutral controls, quiet grouping, muted section backgrounds. A shape filled only with it (a secondary button) carries the Input Stroke border too, or it disappears.
- **Deeper Surface** (`oklch(92.5% 0.008 290)`, `--paper-3`, additive): a second surface step for bars and tracks.
- **Hairline Border** (`oklch(92.2% 0.008 290)`): dividers and card edges — decoration, allowed to be faint.
- **Input Stroke** (`oklch(64% 0.012 290)`, `--input`): the outline of a text field, select or the secondary button. Held to WCAG 1.4.11's 3:1, which a hairline is not.
- **Secondary Text** (`oklch(37% 0 0)`, `--ink-2`, additive): a softer text step for long marketing/content pages. Muted foreground (`oklch(53% 0.012 290)`) is the helper/metadata step, 5:1 on the canvas.
- **Lighter Divider** (`oklch(95% 0.006 290)`, `--border-2`, additive): internal table/prose dividers lighter than the hairline.
- **Focus Ring Violet** (`oklch(54% 0.2 290)`): every focusable element, instant, 2px with a 2px offset (a global `:focus-visible` rule backs up components that draw no ring).
- **Overlay** (`oklch(14.5% 0.012 290)`): scrims.

### Semantic
The app's four semantic hues, each in two forms (**the Fill-vs-Text Rule**): a fill tuned to sit under its own `-foreground`, and a `-text` tuned to sit directly on the canvas or a 10% tint of itself. Never use a fill as text or a `-text` as a fill.
- **Alert Red** `destructive` `oklch(54% 0.245 27.325)` / `destructive-text` `oklch(53% 0.2 27.325)`: loss, debt, errors.
- **Amber Warning** `warning` `oklch(70% 0.15 75)` / `warning-text` `oklch(52% 0.115 75)`.
- **Cool Blue Info** `info` `oklch(48% 0.2 240)` / `info-text` `oklch(51% 0.12 240)`.
- **Positive Green** `success` `oklch(72% 0.16 150)` (dark ink foreground) / `success-text` `oklch(50% 0.145 150)`: gains, positive deltas.

Utilities: `bg-success`, `bg-success/10`, `text-success-text`, `border-destructive-text/30` and so on (`tailwind.config.mjs`). The product-preview mockups use only these and the chart tokens; a Tailwind stock palette class (`text-emerald-600`, `bg-slate-50`) is a bug.

### Chart palette
Same five slots as the app, hue fixed per slot, assigned in order and never cycled: `chart-1` violet `oklch(52% 0.17 290)` (single-series and net-worth lines take slot 1), `chart-2` amber `oklch(62% 0.14 70)`, `chart-3` bluish-green `oklch(50% 0.13 170)`, `chart-4` vermillion `oklch(58% 0.19 30)`, `chart-5` sky `oklch(54% 0.13 235)`. Recharts series take `oklch(var(--chart-n))`; legends render their text in `foreground`, never in the series colour. A reference line under the main series (the total invested under a portfolio's value) takes the next slot, dashed.

### Fuel colours
The fuel prices page gives each fuel one hue, used everywhere the fuel is drawn on that page: the fuel chips, the price badges in the station list, the map markers, the dot on each latest-price card and the price chart's lines. Tokens `--fuel-diesel` `oklch(52% 0.11 65)` (amber), `--fuel-gasoline95` `oklch(50% 0.1 165)` (bluish green) and `--fuel-lpg` `oklch(52% 0.13 245)` (blue); utilities `bg-fuel-diesel`, `text-fuel-lpg`, `bg-fuel-gasoline95/10` and so on, through `FUEL_COLOR_CLASSES` and `fuelColor()` (`components/calculators/fuelColors.ts`), never a chart slot. The hues are the colour-blind-safe orange, bluish green and blue pairing, apart from the brand violet. Each holds white text at 5.4:1 or more as a fill (the selected chip, the cheapest station's badge, a marker), reads as text at 4.8:1 or more on the canvas, `paper-2` and a 10% tint of itself (the other badges), and stands at 3.3:1 against a dark surface, so a badge or marker carries its own contrast whatever it sits on. Colour is never the only cue: the chips and badges carry the fuel's short name (`tools.fuelPrices.fuelsShort`), and a map shows one fuel at a time, named in the chip above it and in each popup. Where station pills would overlap, the map joins them in a cluster: the cheapest price in `foreground` mono on the `background` surface, ringed in the fuel's colour, with the station count in a dot of that colour, so it reads apart from a station's filled pill; tapping it zooms in.

## Typography

**Display Font:** Geist Variable (with Geist, then system sans-serif fallback)
**Body Font:** Geist Variable, weight 400
**Financial Font:** Geist Mono Variable, with tabular numerals (`.font-mono` sets `font-variant-numeric: tabular-nums` globally) — every balance, amount, percentage and price. Nothing else: not labels, not tickers set as names, not captions. One exception, a number all the same: the section index ("01", "02"…) over a Long Document's headings, in primary.

**Character:** Confident and precise, matching the app's pairing — a geometric sans for language, with the mono face reserved for the numbers so a figure always reads as a figure.

### Hierarchy
- **Display** (600–700, `clamp(2.5rem, 5vw + 0.5rem, 4.75rem)`, tracking -0.02em to -0.03em): hero headline only.
- **Body** (400): default paragraph text; running prose capped near 60–65ch.
- **Label** (Geist Sans, 400–500, one step smaller, sentence case, untracked): figure labels, column heads, footer column heads, captions. No uppercase transform and no letter-spacing — the tracked-caps label was retired in the 2026-11 polish, as in the app's 2026-10 one (Hallmark gate 67).
- **Kicker inside a heading:** where a page names its subject above a figurative headline ("Envelope budgeting" over "Give every euro a job before you spend it"), the name is the heading's first line, a `block` span inside the `h1`/`h2` at a smaller size in the same ink and weight — never a separate small label above it (gate 54).

### Named Rules
**The Single-Family Discipline Rule.** Geist Sans and Geist Mono only, sitewide — no serif, no second grotesque anywhere on the site, no exceptions for a single landing page.

## Layout

Three macrostructure families, chosen by page purpose rather than one shape stretched over everything:
- **Feature Stack** (homepage, since the 2026-11 full redesign): a hero with the headline, one line and the action on five columns beside the net worth card on seven; under it a strip of four figures (`HomeFacts.astro`), each a figure in the financial face opening a one-line sentence, over a source line naming and linking where it comes from, counted from the site's own data (`src/lib/homeFacts.ts`), never typed into the copy; then a sticky left pane (the section head and an index of the features, marking the one in view) beside the features scrolling on the right, each a title, a line, a link to its feature page and its product preview. Below it, left-aligned sections on the 12-column grid: works with, the privacy statement, free and open source, questions, and the hero's action again in a closing band.
- **Workbench** (pricing, about, features, `/go/` ad-landers, affiliates/referral): real dashboard and transaction-preview screenshots are the primary content — the page is a guided tour of the product in use. Page length varies by section-archetype selection (a `/go/` lander is shorter than the homepage) but the underlying shape is shared.
- **Workbench variant** (calculator tool pages): a sticky input panel plus a live-updating result panel — same tool-first shape as Workbench, adapted for an interactive instrument rather than a scroll. Since 2026-11 the calculator pages sit in the Long Document frame below: the hero split (breadcrumb, title, dek, chips to the calculator and its guide, the tool's subject figure), the calculator across the page container (`CalculatorLayout.tsx`: the inputs on five twelfths and the result on seven from `lg`, hairline panels with no shadow; `CalculatorResult.tsx` sets the figures as a ledger, label left and value right with a hairline between lines, and the answer large in primary under a firmer rule; a value that is words rather than a figure, such as "480 days (about 16 months)" or a month name, is a `text` item in the body face), then its guide across the same container (`ToolGuide.astro`, `.tool-guide`): from `lg` each section is two columns, its numbered head in the left third, sticky while the section scrolls, and its body in the right two thirds, running text held to a 42rem measure while figures, formulas and tables take the column's width. The guide's repeated parts are building blocks beside `ToolGuide.astro` (`guideBlocks.ts`): a term list (each term in bold over its explanation, two columns from `md`), worked-example figures (value cards with an inline icon, as a flow joined by operators or a grid with share bars, computed from the calculator itself; values are figures in the financial face, and a value, detail or share label that is words, such as "4 years and 10 months" or a band name, sets `text`, `detailText` or `shareLabelText` for the body face; a value stays on one line, and when a row's values do not fit the cards wrap, an operator moving with the card after it; a grid of two or four cards runs two to a row, so no column stays empty) and a formula block (one formula per line on the quiet surface, divisions as fractions, each variable a link to its note). Then the disclaimer, lined up with the guide's body column (with the calculator on a tool with no guide), the card CTA and the related tools as figure cards. The FIRE calculator, a standalone page rather than a `/tools` route (`FireCalculatorPage.astro`), has the same shape. The tools hub is a hub of the same shape.
  - **Comparator exception** (the electricity tariff comparator, since 2026-11): a tool whose list is the whole page takes the compact hero (`ArticleHero` `compact`: breadcrumb, a smaller title and the dek, no figure and no chips) so the tool starts on the first screen. Its input panel sticks from `lg` and scrolls on its own; on a phone a bar under the header holds the inputs in one line with a link back to the form. The results are dense rows, each the supplier's logo on a 40px tile with the rank on its corner (`BrandLogo`; the initials for a supplier without one), the name, the month in the financial face with the saving against the reference in `success-text`, the unit prices and contract behind small lucide icons, and one outline link to the offer; everything else (the breakdown, a bar of where the money goes in the chart slots, the conditions) waits behind "Details". The list's settings sit over it as two selects and a row of icon chips, which scrolls sideways on a phone. Help text stays out of the form: what a field means is in the guide.
  - **Brand logos and the data date** (data tools, since 2026-11): a list of banks or other brands puts each brand's logo at 24px beside its name, never instead of it (the electricity comparator's rows keep their 40px tile, and its option cards a 16px one) (`BrandLogo.tsx`, registry in `src/lib/brandLogos/`): a white tile with a hairline, decorative (`alt=""`), the name staying the label. The logos are local tiles from each brand's own site, never a logo service; a brand without one gets its initials on the quiet tile. The page then carries the generic trademark line. The note on when the data was compiled or checked sits after the list, with the notices, not above it; only a staleness warning stays at the top.
- **Long Document** (glossary, learn guides, monthly digest, lead-magnet guides, the savings guide, the net worth guide): continuous prose with inline section heads and no marketing scaffolding. Since the 2026-11 article redesign ("Direction B"), the learn guides, the lead-magnet, savings and net worth guides, the glossary and monthly pages, the learn, resources, glossary and monthly hubs and the "where to start" page share one shape (`ArticleHero.astro`, `FigureCards.astro`, `ContentLayout` with `layout="article"`; the standalone pages rendered by `TopLevelPage.astro` draw the same parts inside its document):
  - **Hero split** on the page container, a hairline under it: on the left the breadcrumb and the read time on one line, the H1 (52px at `lg`, tracking -0.035em, 36px on a phone), the dek (20px, `ink-2`) and, for two or more sections, quick-jump chips built from the H2s; on the right the page's subject figure, at most 520px wide, 5:4. Below `lg` the figure stacks under the title. A hub has no read time and may have no figure.
  - **Body** capped near 65ch (`.article-prose`, a 40rem column), 18px / 1.7 in `ink-2`, left-aligned with the hero. With more than one section the H2s carry their index ("01") on a line of their own, aria-hidden.
  - **End of the article:** glossary terms as chips, the one contextual CTA as a bordered card (`CTABanner variant="card"`), then "Keep reading": at most three cards, each its destination's figure as a thumbnail over the type label and the title. Hubs list their destinations as the same cards; "where to start" puts its two-question finder above them, its answer as one of those cards, and its quiz below. The tools hub, with forty-odd calculators in four task groups, lists each group as an index instead (`FigureCards variant="index"`): the group's first tool leads as a figure card, and the rest are rows beside and under it (title, the description clamped to two lines, an arrow; a hairline over each), two beside the card from `sm`, three from `xl`. A group of one tool is its figure card alone. The page then mounts one figure per group, not one per tool, and reads as a list to scan.

**Nav:** an edge-aligned bar, sticky at the top, full width with a hairline under it and the content on the page container: the wordmark, then the real destination set (Features, Tools and Comparators menus, FAQ, About), then Login and the one sign-up action at the far edge. Replaced the floating pill in the 2026-11 full redesign. The dropdowns open on hover after a short rest (120 ms) and close 150 ms after the pointer leaves, and still open by click, tap, Enter, Space and the arrow keys; touch never depends on hover. In the panels each link carries a thin outline lucide icon (1.5 stroke, muted, primary on hover) before its name:
- **Features** lists every feature page (`src/lib/featureMenu.ts`) in two columns, each an icon tile, the name and one line.
- **Tools** is a panel across the nav's content width with the hub link at the top: three columns of the tools hub's task groups (the two short groups share the last), the long groups split under subgroup headings in the label style (12px, muted, sentence case, never tracked caps), every tool by its short name, read from `src/lib/toolsCatalog.ts`.
- **Comparators** lists the pages that compare offers from providers (the catalog's `comparator` entries) in two columns, like Features, over a footer line; they leave the Tools menu but stay on the tools hub.

The mobile drawer carries the same three sections as accordions. Closed panels stay in the server-rendered page, hidden, so every page links to every tool.

**Layers:** one stacking order, top first: the cookie consent card, then the open mobile drawer and dialogs, then the sticky mobile CTA, then the header and its menus, then the page. The consent card stays answerable over everything, and the open drawer covers the header so its close button and rows take the tap. The z-index values live in `src/lib/layers.ts`; take a new floating layer's from there.

**Footer:** index columns: four link columns (Features, Resources, Open source, Company) and the free guide form across the top on the 12-column grid; under them the most-used tools, one column per task group of the tools hub (its heading links the group's section on the hub; the tools are the catalog's `footer` entries, two to four a group, by their short name), aligned with the columns above; then a hairline, the wordmark with what WonderMoney is and the app's store links, and the legal row with the 6-language switcher. Sentence-case column heads in the body face. The legal links, the guide capture and the language switcher are functional elements that don't shrink for minimalism's sake.

**Global chrome invariant.** The wordmark, Header, and Footer are one implementation reused across all 100+ routes and all 6 locales — redesigning any of the three re-skins the entire site at once, so changes to them are never page-scoped.

## Elevation & Depth

Hairlines over shadows, same strategy as `web/`: 1px `--border` divisions do the structural work; cards lean on a hairline before reaching for a shadow. The sticky nav bar carries a blur backdrop over a near-opaque canvas and a hairline under it, no shadow.

**The Pattern Rule.** Homepage sections may carry one background pattern each (a grid or a dot field, `BackgroundPattern.tsx` and the `.pattern-*` classes in `globals.css`), drawn in the hairline ink and masked to fade out, never at full strength behind text and never on two adjacent sections. Product previews sit on opaque card surfaces above them. Added at the owner's request in the 2026-11 redesign.

## Shapes

The app's radius scale, from one `--radius: 0.5rem`: `sm` 4px (badges), `md` 6px (buttons, inputs), `lg` 8px (cards, containers, preview frames; `--radius-card` is the same 8px), `xl` 12px. Borders are 1px hairlines.

## Components

### Buttons (CTA voice)
- **Shape:** 6px radius (`rounded-md`), 40px default height (the app's control height) — not a soft pill.
- **Primary:** solid Restrained Violet fill. Copy always names the action ("See why it's changing," "Open calculator") — never "Click here" or a bare "Learn more," and never an arrow glued to the label.
- **Secondary:** Quiet Violet Surface fill with an Input Stroke border and ink text; **Outline** is neutral (input-stroke border, canvas fill) on this site.
- **States:** hover shifts the fill, `focus-visible` ring instant, `active` scales to 0.98 (off under reduced motion), `disabled` drops opacity with `cursor: not-allowed`.
- **Rule:** exactly one primary-styled CTA per section/viewport — never two primary buttons side by side.
- **Demo:** "Try the demo" is always the secondary button right after sign-up (`DemoButton.tsx`; `HeroActions.tsx` sets the pair in feature, product and comparison heroes). Never next to a tool's result or in the sticky phone bar.
- **App stores:** "App Store" and "Google Play" are underlined text links in `muted-foreground` after one thin outline phone icon (`StoreLinks.tsx`), under the homepage hero's sign-up line and at the end of the footer's wordmark row. Never a button, a store badge or a store's logo, and never in the sticky phone bar. A phone shows its own store only.

### Text fields
- **One component:** every text, number, date and search field is `Input` (`src/components/ui/input.tsx`); a number field is `NumericInput`, which draws it, and `CalculatorInput` adds the label, help and error lines around that. `inputUsage.test.ts` fails on a raw text-like `<input>` anywhere else. Checkboxes, radios, file pickers and sliders keep their own controls.
- **Shape:** one box with the select (`fieldControlClass` in `src/components/ui/fieldControl.ts`): 40px tall, 6px radius, Input Stroke border, canvas fill, instant focus ring with a 2px offset; `disabled` dims the field and its adornments. No call site sets its own height or corner on a field or a select (`inputUsage.test.ts` fails on one), so a filter row of a search and dropdowns lines up.
- **Adornments:** a currency sign or an icon (`prefix`) 12px from the left edge and a percent sign or unit (`suffix`) 12px from the right, in muted 14px and never wrapped. They sit in the field's flow, 8px from the text, with the box drawn by the wrapper (`fieldGroupClass`): the text ends where the unit starts, however long the unit runs in the visitor's language ("L/100 km", "Jahre"), so no padding is sized for a guessed unit width. A press on an adornment puts the caret in the field.
- **Type:** the body face for words and dates; `NumericInput` sets the figure in Geist Mono. A number field states what it holds with `kind` (`amount` for money, `whole` for whole quantities that can pass a thousand); without it the field is a rate, a unit price or a quantity with decimals, where "1.500" is 1.5 (`amountFields.test.tsx`). An amount shows at most two decimals; a calculator that works one out for a field rounds it with `roundAmount`.
- **Invalid:** a field with `aria-invalid="true"` draws its border in `destructive-text`, and its message under it in the same token, tied to the field by `aria-describedby`. The focus ring stays violet.
- **Messages under a field:** one style, `FieldMessage` (`src/components/ui/fieldMessage.tsx`), for every help, error and status line under a text field, select, checkbox group or file picker: 12px, `help` in muted ink, `error` in `destructive-text` (never the `destructive` fill), `status` in ink. A call site sets only layout (an indent under a checkbox), never a size or colour; `fieldMessageUsage.test.ts` fails on a help or error line drawn as a raw `<p>`.
- **Accessible name:** every field has one: a `<label>`, or an `aria-label` where the design shows no label (the learn and glossary search, "Search guides"). A placeholder is a hint, never the name.

### Selects
- **One component:** every dropdown is `Select` (`src/components/ui/select.tsx`), a native `<select>` with the browser's arrow removed and its own chevron 12px from the right edge, the same inset as the text on the left. The native arrow sits flush with the border; `selectUsage.test.ts` fails on a raw `<select>` anywhere else.
- **Composed fields:** use `Field` (`src/components/ui/field.tsx`) for label + error + help wiring (`fieldDescribedBy`), `SelectField` (`src/components/ui/selectField.tsx`) for labelled dropdowns, and `DateField` (`src/components/ui/dateField.tsx`) for ISO date inputs — never re-declare file-local `SelectField`, `DateField`, or `ChoiceGroup` helpers (`fieldCompositionUsage.test.ts` enforces this).
- **Shape:** the text field's (`fieldControlClass`): 40px tall, 6px radius, Input Stroke border, canvas fill, instant focus ring with a 2px offset, the error border on `aria-invalid`; `disabled` dims the control and its chevron.
- **Type:** the body face, also for a list of years — the component keeps Geist Mono out, since a choice is not a figure.

### Checkboxes, radio groups, toggle groups and disclosures
- Keep 8px between a field label, control and help text. Use the same gap between an inline choice and its label, and between preset buttons. Below `sm`, give preset buttons, toggle chips and radio pills at least 44px of height and allow the group to wrap.
- **Checkboxes:** every React checkbox uses `Checkbox`, `CheckboxField` (inline or card), or `ToggleChip` (`src/components/ui/checkbox.tsx`); `checkboxUsage.test.ts` fails on a raw `<input type="checkbox">` elsewhere in React components.
- **Radio groups:** every React radio choice uses `RadioGroup` (`pills`, `segmented`, `cards`, or `list`) or `RadioInput` (`src/components/ui/radioGroup.tsx`); `radioUsage.test.ts` fails on a raw `<input type="radio">` elsewhere in React components.
- **Toggle / preset groups:** use `ToggleGroup` (`src/components/ui/toggleGroup.tsx`) for `role="group"` + `aria-pressed` preset and scenario pill bars.
- **Disclosures:** every React `<details>` block uses `Disclosure` (`src/components/ui/disclosure.tsx`, `card`, `muted`, or `plain`); `disclosureUsage.test.ts` fails on a raw `<details>` elsewhere in React components. Static Astro `.astro` pages keep zero-JS native `<details>`.

### Cards / Preview Frames
- **Corner Style:** 8px radius, the app's card radius.
- **Background:** identical value to the page canvas (`bg-card`, never `bg-white`).
- **Shadow Strategy:** none at rest — hairline border only.
- **No nesting:** a bordered card never holds a second bordered card; inner groups use a background step (`bg-muted`) or a divider, as in the app.
- **Change over a period:** a preview that follows a figure over time shows how far it moved beside it: a 4px badge with a trend icon and the percent in the financial face (`bg-success/10` and `text-success-text` for a gain, the destructive pair for a loss), then the absolute change; a row's change is a plain `-text` figure. The sign always stays, so colour is never the only cue, and a debt that shrank counts as a gain. The figures reconcile (`netWorthSample.ts` and its test).
- **Institution logos in previews:** an example account row carries its institution's logo (`BrandLogo`, 24 px) before the label, never instead of it, and only for banks and brokers the product supports (those in `InstitutionMarks.tsx`), as examples, never as partners.
- **Preview charts** sit on the card with no panel behind them: three light gridlines with their labels over them at the left, a smooth line in `chart-1` over a faint fill, and only the latest point marked (`NetWorthPreview.tsx`, on the homepage hero and the net worth feature page).
- **Status cards** use the quiet register: a `-text` border at low alpha and an inline icon beside the heading — no tinted coin, no thick side stripe.

### Result card
- **One per tool page**, under the result's figures (`ResultSaveCard.tsx`): one line in ink and one primary button, with a small bookmark icon in primary only when the card saves the result, on a `primary/10` surface with the 8px card radius. No border, so it can sit inside the result panel (the no-nesting rule), and the tint keeps it apart from the grey notes around it. The button drops under the line at full width on a phone. It is the panel's one primary button. No help text and no second link.

### Hairline figures
- **One subject figure per content page**, plus thumbnails on the related and hub cards (on the tools hub, the lead card of each group only). A figure is a Hairline line drawing (`src/lib/hairline`, the vendored MIT kernel): an object that stands for the page's subject (a jar for the emergency fund), drawn in strokes only, no fills of colour, no text.
- **In the tokens.** The plate is the page background, the one bright stroke is the primary violet, and the three line weights are ink greys from the input stroke down to the hairline (`.hl-figure` in `globals.css`). A figure sets no colour of its own. The site is light-only, so the figures are too; they read the tokens, so they follow if a dark theme ever lands.
- **The box is the server's.** It renders the empty 5:4 box, so the figure mounts without moving anything, when it nears the viewport; without JavaScript the box stays empty at its size. The subject figure is `role="img"` with a localized label that describes the drawing; a card's thumbnail is `aria-hidden` and does not react to the pointer (the card's text names the link). The figure's own read-out never shows.
- Which figure a page shows is `src/lib/hairline/articleFigures.ts`; one not delivered yet draws the stand-in and says so in its label.

### Motion
- Composed and minimal — pages are fully visible on load, never staged in with scroll-reveal choreography.
- Accordions open by animating `grid-template-rows` 0fr→1fr, never `height`; bars grow by `transform: scaleX`, never `width`.
- Charts draw at once, with no entry animation: a calculator's chart redraws on every input change and must never be caught half-drawn. Recharts is imported from `src/components/shared/charts.tsx`, whose series default to `isAnimationActive={false}`; ESLint rejects an import from `recharts` anywhere else.
- A chart's value axis is as wide as its longest label (the `YAxis` in the same file): a fixed width that fits "340 mil €" cuts "340.000 €", so a chart sets none. Its labels are never rounded to the point that even lines read as uneven: "1.3M", not "1M", and "2M", not "2.0M" (`formatMoney` with `compact`).
- One exception: a one-time number count-up on trust-bar/stat elements, playing once on first viewport entry and respecting `prefers-reduced-motion`.
- Micro-interactions only: hover states, instant `focus-visible` rings (never animated in), button press states, dropdown/accordion open-close. One exception: a content page's subject figure answers the pointer (the jar fills as the pointer rises), with the kernel's springs and its 700ms tween. It never plays on its own: no tour, no autoplay.
- Easing: `cubic-bezier(0.16, 1, 0.3, 1)` — no bounce, no overshoot, no parallax, no autoplay.
- `prefers-reduced-motion: reduce` collapses all motion to instant or a ≤150ms opacity crossfade; a Hairline figure still answers the pointer, but lands at once.
- Silent success over celebratory toasts for form submissions and copy actions. Hover-tooltip delay 800ms; focus-tooltip delay 0ms.

## Do's and Don'ts

### Do:
- **Do** keep the accent under ~5% of any viewport — CTA fill, active nav state, focus rings, one highlighted data point.
- **Do** use real product screenshots and hand-built SVG diagrams on marketing pages (Tier-A/B enrichment) — never stock photography, never an invented metric.
- **Do** keep tool pages function-first: the calculator input/output IS the content, with no decorative enrichment competing against it.
- **Do** keep content pages to typography and their one subject figure — no other hero imagery, no marketing CTA interrupting the reading flow beyond one contextual CTA at the end.
- **Do** treat the wordmark, Header, and Footer as one shared implementation — never fork them per page.
- **Do** preserve the violet hue family in any future re-tuning; a hue pivot away from it was considered once and declined to protect existing brand recognition.

### Don't:
- **Don't** double up two primary-styled CTA buttons side by side in one section.
- **Don't** add scroll-reveal choreography or staged-in page loads — the page is fully visible on load by design.
- **Don't** confuse the shadcn `--accent` token (a neutral hover surface) with "the accent" in casual conversation — the brand accent is `--primary`/`--ring`.
- **Don't** rename the existing shadcn-convention CSS variable names (`--background`, `--primary`, `--border`, etc.) — 100+ files consume them directly; only their values changed from HSL to OKLCH, not their names.
- **Don't** introduce a second display or body typeface — Geist Sans and Geist Mono only, sitewide.
