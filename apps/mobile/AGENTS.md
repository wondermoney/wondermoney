# WonderMoney mobile

Expo SDK 58, React Native 0.88, React 19.3.0 (pinned workspace-wide; move it only together with
the Expo SDK, see the root `CLAUDE.md`). Node 24 (`apps/mobile/.nvmrc`; the rest of the repo is on 26) and pnpm from the repository
root; there is no app-local lockfile. Scripts are in `package.json`.

## Boundaries

- The app talks to the API over HTTP only. Never import source from `apps/api` or `apps/web`;
  follow the API's HTTP contract (`src/lib/api/` holds the endpoint schemas). `packages/*` are
  used only through a dependency-free workspace entry point, never by relative path: today
  `@wondermoney/shared/decimal`, which reads typed numbers (`src/lib/formatters/decimal-input.ts`),
  and its `amount-expression`, `bank-sync`, `crypto-wallet`, `csv-escape`, `dashboard-layout`,
  `onboarding-goals`, `portfolio-figures`, `realized-gains-csv` and `report-transactions` entries.
- A request that adds something each time it is sent is a `keyedWriteEndpoint`, sent by
  `useKeyedWrite` (`src/lib/api/keyed-write.ts`), so that a save repeated after a lost answer is made
  once. `src/features/request-key-forms.test.tsx` lists every one with its form, and every other
  `POST` with why it needs no key.
- Auth is the API's better-auth, at `<EXPO_PUBLIC_API_BASE_URL>/api/auth`. The base URL comes
  from `.env` (`EXPO_PUBLIC_API_BASE_URL`) or the sign-in screen's "Use a different server".
  `EXPO_PUBLIC_*` values ship in the client; no secret goes in them.
- Telemetry is bound by `docs/telemetry-adr.md` (PostHog event and property allowlist) and
  `docs/telemetry-adr-sentry.md` (Sentry). Change those boundaries only together with the ADR.
- Visual rules are in `DESIGN.md`; `DESIGN_HISTORY.md` holds the accepted-debt log and the
  cross-platform gaps code comments cite.
- Copy lives in `src/lib/i18n/resources/` (en, es, pt-PT, it, fr, de). The texts iOS shows in its
  own permission prompts are in `src/lib/i18n/native/`, one file per language; `app.config.ts`
  declares those languages to iOS and Android, and changing either needs a new native build. The
  language choice is the phone's own setting for the app (`src/lib/i18n/app-language.ts`, native part
  in `modules/app-language`); the country for banks and ready-made rules comes from `phoneRegion()`,
  never from `getLocales()`. pt-PT addresses the reader as
  **tu** ("Toca para atualizar", "a tua conta"), never "você" or the formal third person;
  labels stay infinitive. `CONTRIBUTING.md` has the rule and examples, and
  `src/lib/i18n/pt-form-of-address.test.ts` enforces it. Italian uses the informal **tu**
  ("Tocca per aggiornare", "il tuo conto"), never "Lei", greets without a gender ("Ti diamo il
  benvenuto") and keeps the web app's terms (`apps/web/messages/it`);
  `src/lib/i18n/it-form-of-address.test.ts` enforces the form of address. French uses **vous**
  ("Touchez pour actualiser", "votre compte") without a gender, takes its terms from
  `docs/french-terms.md` and the web app (`apps/web/messages/fr`), and has its own spacing before
  `; : ! ?` and `%`; `src/lib/i18n/fr-form-of-address.test.ts` enforces both. Its `_one` strings
  also stand for zero, so they write `{{count}}`, never "1". German uses **Sie** in sentences
  ("Tippen Sie auf …", "Ihr Konto") and the infinitive on buttons, without a gender, and takes its
  terms from `docs/german-terms.md` and the web app (`apps/web/messages/de`);
  `src/lib/i18n/de-form-of-address.test.ts` enforces the form of address, the quotation marks and
  the no-break spaces.

## UI captures

Find the affected journey in the [Atlas catalog](../../.atlas/COVERAGE.md). Update its
module with the feature, including native routes, accessible landmarks and parity checks.
Check iOS and Android separately. Phone web covers the browser only. Use Trazo for QA
and an OpenPencil working copy for exploration. See the [module workflow](../../.atlas/README.md).

Follow [WonderMoney UI sessions](../../.atlas/SETUP.md) for the disposable API, test users,
Metro port and dedicated simulator or emulator. Keep the same UDID or serial throughout a
run. Close interactive `atlas device` sessions before repeatable native captures.

## Expo

Read the versioned docs at https://docs.expo.dev/versions/v58.0.0/ before changing Expo or
React Native behaviour, and keep Expo packages SDK 58-compatible.

The Expo owner and the EAS project ID come from environment variables
(`WONDERMONEY_EXPO_OWNER`, `WONDERMONEY_EAS_PROJECT_ID`), loaded locally from the gitignored
`.env.local`; the App Store Connect API key lives on EAS. README.md, "EAS configuration",
explains both. Never write those values or the Apple team ID into `app.config.ts` or
`eas.json`, and give them no defaults. The exception is the App Store Connect app ID
(`submit.*.ios.ascAppId` in `eas.json`): it is public, and `eas submit` needs it to submit iOS
builds non-interactively.

## Checks

Before handing off, run `pnpm verify:changed` from the repository root: it runs the related Jest
tests, `type-check` and ESLint on Node 24 (the root `CLAUDE.md`, "Verifying a change"). CI also runs
`pnpm exec expo install --check` and Expo Doctor; run them when you change dependencies.

`pnpm reset-project` is Expo scaffold residue that moves application files. It is not setup;
leave it alone.
