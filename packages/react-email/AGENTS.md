# @wondermoney/react-email

Email templates (React Email) that the API renders and sends. A private workspace package: the
API depends on it as `workspace:*` and imports the built `dist/`, so run `pnpm build:lib` (or
the root `pnpm build:lib`) after changing `src/`.

**This package does not send email.** No queries, schedules, webhooks or provider calls live
here. Sending, subjects, triggers and the transport (Resend, SMTP or the log driver) belong to
the API (`apps/api/src/services/email/`, `apps/api/src/jobs/`); check there before adding a
template so it does not duplicate an existing send.

## Layout

- `src/`: the library the API imports (`src/templates/`, render functions).
- `emails/`: preview entries for the playground (`pnpm dev`).
- `snapshots/`: the subject, preheader and plain text each preview sends, in every language.
- `scripts/`: render, handoff and package checks.

## Commands

```bash
pnpm dev             # preview playground
pnpm run check       # typecheck, render every template, validate tracking/UTM/content, library checks
pnpm build:lib       # compile the library to dist/
pnpm check:package   # validate the packed dist/ in an isolated consumer
pnpm export          # render HTML + TXT to out/
pnpm snapshots       # rewrite snapshots/ after an intended copy change
pnpm build           # build the preview playground (what its deployment runs)
```

Run `pnpm run check` before calling a template change done.

## Conventions

- `react-email` (components and the `email` CLI) stays a **devDependency**: tsup inlines the
  components into `dist/index.js`, so the API's production install never gets the CLI or its
  esbuild. Only what `dist` imports at runtime (`@react-email/render`, `react`, `react-dom`)
  belongs in `dependencies`.
- Every user-facing template has EN, PT-PT, ES, IT and FR copy with the same keys and
  placeholders; `pnpm check:copy` fails when one is missing. Keep terminology consistent with
  the docs site glossary (`apps/docs/content/docs/pt/glossary.mdx`), the web app's
  `messages/es`, the Italian landing site, `docs/french-terms.md` and
  `docs/german-terms.md`. Never promise a feature that is not live.
- PT copy addresses the reader as **tu** ("Recebes este email porque…", "a tua conta"), never
  "você" or the formal third person (`CONTRIBUTING.md` has the rule and examples). ES copy is
  neutral Spanish in the **tú** form ("Recibes este correo porque…", "tu cuenta"), never "usted".
  IT copy uses the informal **tu** ("Ricevi questa email perché…", "il tuo account"), never the
  formal "Lei"; `pnpm check:copy` fails on a formal imperative ("Scelga", "Inserisca") or a
  capitalised Lei/Suo/Sua mid-sentence. FR copy uses **vous**, without a gender, in French
  typography; the same check fails on "tu", "(e)", a straight apostrophe and a missing narrow
  no-break space. DE copy uses **Sie**, without a gender; the same check fails on
  "du", "Nutzer:in", "Bitte", quotation marks other than „…“, a dash between clauses and a missing
  no-break space before % and €.
- A template owns every word of its email: subject, preheader, body and button, in a `COPY`
  table beside it. Props are facts (names, formatted amounts, `Date`s or ISO strings the
  template formats in its language, links, the instance name). The monthly story's narrative
  sentences are the one text the API writes. `apps/api` has a lint rule that fails when it
  builds an email body itself.
- Every template has a preview in `emails/` (English, plus a `-pt` one for each account email:
  verification, password reset, welcome, data export, API token expiry, bank setup link,
  household invite, security alert, account deleted);
  `pnpm run check` fails on a template without one, and renders every preview in every
  language of `EMAIL_LANGUAGES` (`src/types.ts`).
- `pnpm run check` also compares what each preview sends (subject, preheader and plain text, in
  every language) with `snapshots/<preview>.txt`, so a copy change shows up in review as a diff.
  After an intended change, run `pnpm snapshots` and commit the result.
- Every email ends with the shared `EmailFooter` (`src/components/EmailFooter.tsx`), of one of two
  kinds. An **account** email (verification, reset, welcome, data export, API token expiry,
  bank setup link, household invite, security alert, account deleted) says why it was sent and links the settings
  (except the account-deleted one: there is no account left); it has no
  unsubscribe, and the API sends no `List-Unsubscribe`. A **notification** (budget alerts, weekly insights, monthly
  story, bank connection alerts, bank recovery, card reminders, the activation nudges, the first-data email, the quiet email, the import reminder) adds an
  unsubscribe for its own kind only, named in the template's copy, beside the notification
  settings. The link opens the
  web app's confirmation page (`/{locale}/unsubscribe?token=…`); the API sends the same token in
  its one-click `List-Unsubscribe`. The team's internal alerts have their own footer
  with the instance name.
- `PreviewProps` use fictional names and values only.
- CTA, settings, privacy and unsubscribe URLs are absolute `https:` links.
- Every app link in a **notification** goes through `campaignUrl` (`src/campaign-url.ts`), the one
  place that sets the source and medium; the template names only its campaign. A new notification
  adds its campaign there and to `packages/shared/lib/analytics/email-campaigns.ts`. Account emails
  and the footer's links carry none, and a campaign never identifies the person;
  `pnpm run check` enforces the marking.
