# WonderMoney web

Next.js 16 App Router on React 19.3.0, Tailwind CSS 4, next-intl. Node 26 (root `.nvmrc`) and
pnpm from the repository root. The scripts are in `package.json`; CI runs `type-check`, `lint`,
`test` and `build` (`next build --webpack`) through Turborepo, plus a Cypress smoke lane.

Next.js has breaking changes since most training data. Before writing Next-specific code, read
the guide for the installed version in `../../node_modules/next/dist/docs/` (the install is
hoisted to the repository root). `agentRules: false` and `experimental.agentUpgrade: false` in the Next config stop `next dev` from
adding its own copy of this note to this file.

## Sources of truth

- **Visual and interaction rules: `DESIGN.md`** (tokens, typography, components, do's and
  don'ts). `DESIGN_HISTORY.md` holds the numbered data-presentation rules that code comments
  cite ("rule 3"); `DESIGN.md` wins where they disagree. Tokens live in `theme/globals.css`;
  there is no Tailwind config file.
- All data comes from the API over HTTP; web has no database access. Never import API source:
  `tsconfig.json` has no path into `apps/api` (only `@/*`) and must stay that way.

## Where to look

| Task | Location |
|---|---|
| Routes, layouts, providers | `app/AGENTS.md` |
| Shared UI primitives | `components/ui/AGENTS.md` |
| API hooks, query keys, mutations | `lib/api/AGENTS.md` |
| Feature UI | `components/{domain}/` |
| Auth | `lib/auth/`, `proxy.ts` |
| Translations | `messages/{en,pt,es,it,fr}/*.json`, registered in `i18n/` |
| Environment | `.env.example` (copy to `.env.local`) |

## Auth model

better-auth runs inside the API; web uses `authClient` (`lib/auth/client.ts`, base URL
`NEXT_PUBLIC_API_URL`) for every client-side flow. Sessions are opaque cookies, shared across
subdomains when `NEXT_PUBLIC_AUTH_COOKIE_DOMAIN` is set.

- `proxy.ts` → `lib/auth/middleware.ts#updateSession` does i18n routing and an **optimistic**
  redirect on session-cookie presence only (`getSessionCookie`, no network call). It is UX,
  not authorization; keep it free of network round-trips.
- `requireServerAuth` (`lib/auth/server-auth.ts`) is the one **authoritative** check: a
  `cache()`-wrapped call to `/api/auth/get-session`. `getServerApi()` (`lib/api/api-server.ts`)
  and the `(full-layout)` layout gate on it. A rejected stale cookie redirects to login with
  `reason=session-expired`, and the middleware clears the cookies (`lib/auth/stale-session.ts`).
- A single transient 401, or an analytics or storage failure, never logs the user out.

## Conventions

- Server Components by default; `"use client"` only for hooks, interaction or browser APIs.
- Server state in React Query, navigable filters in the URL, UI-only state in Zustand (a store beside its feature, as in
  `app/[locale]/(no-layout)/budgets/wizard/store.ts`),
  forms in React Hook Form + Zod.
- `@/*` imports. Merge classes with `cn()`; variants with `cva`.
- All customer-facing copy goes through next-intl, in **en, pt, es, it, fr and de**; the
  i18n-message-key check in `pnpm test` enforces key parity.
- fr addresses the reader as **vous**, without a gender and with French typography (U+202F
  before `; : ! ?`, curly apostrophes). `CONTRIBUTING.md` has the rules, `docs/french-terms.md`
  the terms, and `i18n/fr-form-of-address.test.ts` enforces the form.
- de addresses the reader as **Sie**, without a gender and with German typography („…“, U+00A0
  before `%` and `€`). `CONTRIBUTING.md` has the rules, `docs/german-terms.md` the terms, and
  `i18n/de-form-of-address.test.ts` enforces the form. German nouns keep their capital, so never
  put a translated label in lower case yourself: use `midPhrase()` (`lib/utils/midPhrase.ts`).
- pt is European Portuguese and addresses the reader as **tu** ("Introduz o teu email",
  "Podes alterar isto mais tarde"), never "você" or the formal third person; labels stay
  infinitive. `CONTRIBUTING.md` has the rule and examples; `i18n/pt-form-of-address.test.ts`
  enforces it.
- Financial values: `font-mono`, locale-aware formatting (`lib/utils/formatCurrency.ts`,
  `formatDate.ts`), and a non-color cue beside every gain/loss color.
- Calm, data-first UI: semantic tokens only; no emoji, promotional badges, generic
  illustrations or decorative gradients. Accessible labels and focus, keyboard access, 44px
  mobile targets.
- Tables are TanStack Table v9: import `ColumnDef`, `Row`, `Table`, `createColumnHelper` from
  `components/ui/Table/features.ts`, not from `@tanstack/react-table`. Charts are Recharts
  through `components/ui/chart.tsx`.
- Product analytics: `track()` from `lib/analytics/track.ts`, with an event from the catalogue in
  `@wondermoney/shared/analytics` (`packages/shared/lib/analytics/README.md`); lint bans
  `posthog.capture` elsewhere.
- Security headers come from the app itself (`lib/security/`): `next.config.ts` sets the static
  ones, `proxy.ts` a nonce-based Content-Security-Policy per page. Scripts run only when nonced
  or loaded by a nonced script, so an inline `<script>` you render needs the nonce (`x-nonce`,
  read in `app/[locale]/layout.tsx`), and `eval`/`new Function` is refused. A new third-party
  frame needs its host in `frame-src`. Cypress does not enforce the policy in the page it drives;
  `security-headers.cy.ts` checks the headers and the nonce on every server-rendered script.
- `pnpm lint` is check-only with zero warnings; `pnpm lint:fix` and `pnpm format` write files.

## Households

A tenant is a household: one owner plus admins, members and viewers, up to the API's
`maxMembers` (pending invites take a place). Who may invite, change roles, remove or transfer
ownership is in `lib/household/permissions.ts`, which mirrors the API's rule (a manager acts on
roles strictly below their own, never on themself). Web pieces: `lib/api/household/`,
`components/settings/Household.tsx`, the `/join` page (`app/[locale]/(no-layout)/join/`). A new
account joins at signup (`inviteToken` rides into `/v1/auth/callback`); a signed-in account joins
only by pressing Join on `/join`, which calls `POST /v1/household/invites/:token/accept` and reloads
the app. A viewer's writes answer `household_read_only`, explained by
`components/household/HouseholdReadOnlyNotifier.tsx`.
Per-account sharing: the account edit sheet lists every member as Hidden, Can view or Can edit
(a viewer never edits) and saves it with `PUT /v1/account/:accountId/shares`
(`lib/account/account-sharing.ts` maps the control to the body); only the account owner or the
household owner gets the controls (`canManage`). Accounts carry `myAccess`; every edit action
is hidden when it is `read` (`lib/account/account-access.ts`; transaction lists look each
row's account up by `accountKey`), and a write that slips through answers `account_read_only`,
explained by the same notifier. Members never receive accounts hidden from them.

## Tests

`pnpm test` is the whole Vitest suite: every `*.test.ts(x)`, mostly written with `test` from
`vitest` and `node:assert/strict`. Tests assert behaviour (render it, call it); never read source
text off disk. Narrow a run by path (`pnpm test lib/budget`), never with Vitest's `-t`, which
exits 0 when it matches nothing.
TDD is optional here; validate UI changes by running the app.

Find the affected journey in the [Atlas catalog](../../.atlas/COVERAGE.md). Update its module
with the feature, including desktop and phone layouts, navigation and parity checks.
Use Trazo for QA and an OpenPencil working copy for exploration. See the
[module workflow](../../.atlas/README.md).

For UI captures follow [WonderMoney UI sessions](../../.atlas/SETUP.md) for per-run ports,
test accounts and device isolation. Use the dedicated portfolio fixture only for that E2E lane.

**Cypress runs against a local stack, never staging or production.** The smoke specs need only
the web dev server (`pnpm e2e:headless`). The portfolio-import lane needs a disposable local
Postgres, API, worker and S3-compatible store, set up as in `docs/qa/worktree-e2e.md`
(`E2E_API_PORT=3101 pnpm e2e:worktree:preflight` for that setup). Pass
environment on the command line, not through a `.env` that may point at a shared database.
`cypress/support/better-auth.ts` signs up through `/api/auth/sign-up/email` and provisions the
user with `POST /v1/auth/callback`. Use a fresh `test-<uuid>@wonder.money` account per run, as in
the `test-accounts` skill (`.claude/skills/test-accounts/SKILL.md`).

`pnpm qa:smoke` (`scripts/e2e-smoke-agent-browser.sh`) drives a real browser against a live
deployment (`WM_BASE_URL`, `WM_EMAIL`, `WM_PASSWORD`) with an existing account; its header
documents the quirks it works around.
