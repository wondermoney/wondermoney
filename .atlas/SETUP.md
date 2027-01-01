# WonderMoney UI sessions

Start with the [screen and journey catalog](COVERAGE.md). Use `atlas catalog --journey ID --json`
to check the supported profiles, fixture, precondition and flow file. The
[fixture guide](fixtures/README.md) covers synthetic households, sample ID mapping and
local sessions. Run compatible profiles together and separate different roles and writes.

Use `capture-screens` for local startup, device selection and teardown. Use `discover-journeys`
to add missing states. The `sign-in` and `sign-up` flows stop on the English forms before
typing credentials. Registration needs an initialized server with open email sign-up.
The `sign-up` journey starts at Welcome, chooses “See everything in one place”, opens the
security explanation during registration and returns to choose email. On native, start with
the default server selected. Switching servers skips Welcome. When no social provider is
configured, “Continue with email” remains available on password-enabled servers.
Neither flow exercises authenticated screens. Check
[the route list](../.claude/skills/app-screenshots/screens.md) for candidates to add.

## Start a managed workspace

For managed local fixtures on web or a dedicated device, start with the
[workspace commands](../scripts/qa/README.md). Use a separate checkout per agent.
Check the phase before starting. Never reset or stop another session's environment.
Run `pnpm wm env warm --install` in a fresh checkout. Use
`pnpm wm env fixtures --journey ID` to look up starting states, then choose
the exact [fixture](../scripts/qa/FIXTURES.md) and, for native, a
[disposable device](../scripts/qa/DEVICES.md). An owner smoke run is

```sh
pnpm wm env up
pnpm wm env capture --journey budget-change --profile desktop,phone
```

Inspect the returned run in Trazo and sync the OpenPencil boards. Use `pnpm wm env reset`
for a clean copy of this stack's seed and a new session. Finish with `pnpm wm env down`
even if capture fails. Keep browser state outside Git. For manual scenarios or
stacks with special service requirements use the procedures below.

## Start a private stack

1. Read [API database safety](../apps/api/CLAUDE.md) first. Use Node 26 at the root and
   Node 24 in `apps/mobile`. Install this checkout's dependencies and run `pnpm build:lib`.
   Inspect `.env*` and process overrides privately before starting anything. Use a clean
   environment with local-only values. Never print secrets or use a forwarded database.
2. Use a fresh local Postgres 18 container for this run. Give it a unique owner label and
   a random password. Publish only `127.0.0.1::5432` so Docker picks a host port. Keep the
   full returned container ID, check the label and port with `docker inspect`, and wait for
   `pg_isready`. Avoid `pnpm bootstrap` in parallel sessions because its Compose stack uses
   a fixed port. The [portfolio import fixture](../apps/web/docs/qa/worktree-e2e.md) has its
   own guarded database and fixed ports. Leave those alone.
3. For API commands set `DOTENV_CONFIG_PATH=/dev/null`, `APP_ENV=development`,
   `NODE_ENV=development`, `DB_HOST=127.0.0.1`, the assigned `DB_PORT`, `DB_DATABASE`,
   `DB_USERNAME` and `DB_PASSWORD` for that container. Exclude inherited `DATABASE_URL`,
   `MIKRO_ORM_*` and `ALLOW_REMOTE_DB`. Generate fresh local `BETTER_AUTH_SECRET`,
   `EMAIL_OPT_OUT_SIGNING_SECRET`, `ADMIN_API_KEY`, `INTERNAL_SERVICE_API_KEY` and
   `CREDENTIAL_ENCRYPTION_KEY_V1` (32 random bytes encoded as base64). Use random
   `SEED_ADMIN_PASSWORD`, `SEED_DEMO_PASSWORD` and `SEED_EMPTY_PASSWORD`. Keep secrets in
   the private API environment. Leave external services disabled.
4. Confirm the effective target against the new container, then run
   `pnpm --dir apps/api migrate:dev` and `pnpm --dir apps/api seed:dev`. Never use `*:fresh`
   or a shared database. Choose separate free `API_PORT` and `WEB_PORT`
   values. Run these processes from the root in separate terminals with only the environment
   each needs. A port check alone doesn't reserve a port. Retry with new ports on conflict.

```sh
# API terminal
PORT="$API_PORT" APP_URL="http://127.0.0.1:$WEB_PORT" \
  BETTER_AUTH_URL="http://127.0.0.1:$API_PORT" pnpm dev:api

# Web terminal, with a clean environment and no API secrets
export NEXT_PUBLIC_APP_URL="http://127.0.0.1:$WEB_PORT"
export NEXT_PUBLIC_API_URL="http://127.0.0.1:$API_PORT"
export NEXT_PUBLIC_POSTHOG_KEY=test NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_DISABLE_REACT_DEVTOOLS=1
pnpm --dir apps/web build && pnpm --dir apps/web exec next start --hostname 127.0.0.1 --port "$WEB_PORT"
```

This runs an optimized build locally. Rebuild if the public origins change. For quick
navigation during development, use `next dev` with the same environment and ports. Inspect
each capture before accepting it. React Scan, framework badges and loading states can obscure
the UI even when the expected text is present. Use the clean build for visual comparisons.

Check the listener PIDs and working directories, API `GET /v1/instance` and web
`/en/auth/login`. Only start `pnpm dev:worker` for background jobs. Give it the same local
API settings, a separate `WORKER_HEALTH_PORT` and `PGBOSS_MIGRATE=true` on first boot.

## Pick the starting state

Accounts follow the [test-accounts](../.claude/skills/test-accounts/SKILL.md) skill: address,
password and clean-up.

| Journey | Local fixture |
|---|---|
| Login or intro | Use a clean signed-out client. No reviewer credentials are needed. |
| Read-only populated screens | Use the development demo. Its onboarding is complete and writes are blocked. |
| Empty state or onboarding | The development seed's regular Empty user starts with untouched onboarding. See [AppuserSeeder](../apps/api/src/database/seeders/AppuserSeeder.ts) for the address. It stays empty only until someone changes it. |
| Fresh registration | For every independent run use a new `test-<uuid>@wonder.money` and random password. Follow [Better Auth](../apps/web/cypress/support/better-auth.ts) for `POST /api/auth/sign-up/email` and [the privacy test](../apps/web/cypress/e2e/privacy-mode.cy.ts) for `POST /v1/auth/callback` with that bearer token and the web origin. Stop before it adds an account. |
| Populated, writable screens | Use [the reviewer seed](../apps/api/README.md) on the owned database. Run `pnpm --dir apps/api review:seed:dev -- --email "$LOCAL_REVIEW_EMAIL"` with a unique `test-<uuid>@wonder.money`. Capture stdout privately, as the password prints once. If required prices are missing, report that prerequisite. Never reset a shared reviewer or use store credentials. |
| Store assets | Follow [app-screenshots](../.claude/skills/app-screenshots/SKILL.md) for the dedicated localized household and composition steps. |

Compare equivalent initial data on every platform. Use a separate equivalent user for each
mutating run. Signing in interactively does not authenticate a fresh Playwright context.
Keep credentials out of flows, screenshots and reports. Store test evidence outside Git.

### Household join

The `household-join` flow expects an English viewer who has just joined and has no visible
accounts. Supply a separate successful join for each profile. For web, a fresh browser has
neither the signed-in session nor the one-use handoff. Use a loopback fixture that redirects
the flow's first request to the local web `/en/auth/complete` with a synthetic API serving
a matching session, successful invite callback and `GET /v1/household/join-guide` response.
Opening the guide URL alone intentionally skips it. For native, follow the
[private invitation setup](../scripts/qa/DEVICES.md#native-household-join) for `joinios` or
`joinandroid` and start capture with the sheet open after a fresh in-app acceptance.
Keep tokens and session data out of flows.

### Spending checklist on Home

The `setup-checklist` journey starts with an **authenticated fixture**. For a clean
client use `--journey sign-in`. Selecting every journey without a fixture will stop at login.

Use an onboarded, writable test member with `all_in_one` and `spending` selected in
that order. Record one account and posted expenses. Leave budgets and portfolios
empty and the setup prompt active. Match the user, locale, theme and data on every
client. To reproduce the exploration, start with €1,696 and record €184 for groceries
(7 payments), €132 for dining (6) and €100 for public transport (5). Check that Home
shows €1,280 and two completed steps. The flow stops before saving any budget.

Run `pnpm wm env up --fixture spending-checklist` then
`pnpm wm env capture --journey setup-checklist --profile desktop,phone`.
The managed stack books the synthetic Everyday example directly in its
disposable database. No statement file, bank connection or upload is required.
The web flow starts at the localized dashboard `/en`. On native, sign in
on a dedicated device first and scroll to the setup card. Follow the
[device guide](../scripts/qa/DEVICES.md). Run `pnpm wm env down` when done.

### First spending answer

Use `pnpm wm env up --fixture spending-answer` for `first-answer`. The workspace
enables Preview features for a new writable member who chose
spending. Use the same Everyday statement as `setup-checklist` in a recent
month, with English, EUR and visible amounts. Keep the member filter on Everyone
and finish sync before opening Home. Use a separate equivalent member per
profile. For an isolated layout check, mount the production FirstAnswer card
with synthetic profile and progress responses, starting at `ready` each launch.
The three captures end at the seven grocery payments. Check each amount, the
€184 subtotal and the €416 report total. Inspect dark mode and a narrow screen too.

For a handoff check use a single member on two clients with the same API.
Reveal on web and foreground the phone. Check that the phone shows 3/3,
tap Done, then refocus web. Check that the card clears. Repeat with Later and
Resume, a balance without payments, a pending import and hidden amounts.
An isolated component capture cannot establish persistence or account access.

### Weekly spending summary

Use `pnpm wm env up --fixture spending-week` for `weekly-spending-summary`.
The workspace reveals and closes an earlier answer, then finishes the prior
review (€39 groceries, €23 dining and €20 transport). The most recent full
Lisbon week has €43, €27 and €24 in those categories. All payments are booked
and reviewed. The real API clock determines the dates.

Start at Home, skip and reopen, then read the €94 summary and the €12 increase
against the €82 week. Back must leave it ready. Finish and open history. Confirm
two completions in history. The monthly count includes only reviews whose
opening Mondays fall in that month. For example, on January 12, 2026 the first
answer is dated December 28 and both weeks count in January. Run
`pnpm wm env reset` before replaying. If a new Lisbon week begins, start fresh.

The `weekly-review` flow checks the separate transaction inbox prompt.

### Weekly reminder

Use [the simulated notification device](../scripts/qa/DEVICES.md#weekly-reminder-offer) for
`weekly-reminder-offer`. Start with a completed review, unclaimed offer, email enabled
and push off. Sign in once. Home claims the offer on first display. Leave it open,
close the interactive Atlas session and run the managed capture. The test server
must confirm enrollment before the phone shows success. Reset the offer between runs.

Use `pnpm wm env up --fixture review-enrolled` for `weekly-reminder`. The workspace
registers a synthetic phone in its own local API session and leaves weekly email
enabled. Use the same simulated device build for native capture. Sign in separately
on the simulator. The app should say “your chosen phone” because the fixture
registered the phone in a different session. The offer journey above checks
“this phone” after enrolling from the app.

Neither reminder fixture allows a delivery worker. Start in Appearance at Preview
features. Confirm the timing and email status, turn phone reminders off and check
the email setting remains on. Only native clients can enroll. Check real permission
and delivery separately on an authorized physical test phone.

## Capture and finish

```sh
atlas doctor --live --profile desktop,phone --web-port "$WEB_PORT" --json
atlas capture --journey sign-in,sign-up --profile desktop,phone --web-port "$WEB_PORT" --json
```

For native use a dedicated device per run with `money.wonder.app` installed. Follow the
`capture-screens` local sessions guide to create one. Point `EXPO_PUBLIC_API_BASE_URL` or
“Use a different server” at the owned API. On Android use
`adb -s "$SERIAL" reverse "tcp:$API_PORT" "tcp:$API_PORT"` for device localhost. For a dev
build start Expo in `apps/mobile` with `pnpm exec expo start --localhost --port "$METRO_PORT"`
on a separate free port and connect only that build. Confirm the API, bundle, language and theme.

For `household-join`, [launch directly and attach with a snapshot](../scripts/qa/DEVICES.md#native-household-join)
to keep the one-use invitation and guide alive. For general interactive exploration,
use `atlas device --ios "$UDID" -- open money.wonder.app`.
Inspect with `atlas device --ios "$UDID" -- snapshot`, then `atlas device --ios "$UDID" -- close`.
Use `--android "$SERIAL"` on Android. Run doctor for the selected native profiles, then
add them and their device selectors to the same capture command for a cross-platform run.
Review the returned run ID with `review-parity`. A phone-width browser counts as web only.

For authenticated native reviews, confirm that a cold launch still opens the synthetic
household on Home. Trazo 0.3.3 requests `clearState: true` on relaunch. Use an authenticated
test build or a run-scoped Maestro launch that preserves this dedicated app’s state.
If the welcome screen appears, stop and check the session before retrying. Never put
credentials or session tokens in the flow.

On success or failure close your own sessions, stop the exact processes you launched, undo
your port reversals and dispose of your temporary devices. Recheck the container ID and owner
label before stopping only that container. Remove private secrets and logs. Report what ran,
missing coverage, evidence paths and any resources left running.

## Category over budget

Start `pnpm wm env up --fixture overrun` in a fresh checkout. For web run
`pnpm wm env capture --journey budget-overrun --profile desktop,phone`.
Open Grocery plan from Budgets on each profile. The app selects the current
month, which starts on the 25th UTC and is named for the month it ends in.
On native the flow opens the first row and scrolls to the actions.

The previous month spent €80 of €100 on groceries and carries €20 forward.
This month’s €300 quarterly plan provides €100 per month. Spending €125 leaves
−€5. The fixture checks spending and rollover completeness at sign-in. If a
stack crosses the 25th UTC, start a new one to seed the new period.
Keep amounts visible and the review undismissed.
Capture through the preview only. In a separate test, type 345, check that
the remaining amount changes from −5 to 10 and cancel. Check a month-only save and
the refreshed category separately with the budget review tests.

## Cover an overspent category

Start `pnpm wm env up --fixture budget-move` for the `budget-move` journey.
The monthly grocery plan is €5 over after a €20 carry. Open **Move from another category**.
The €40 source should show €35 left and groceries €0 left after a €5 move.
Stop before saving. To check a save separately, use the action in the category menu.
The review clears and the total stays at €140.

## Adjust a category that rolls over

Start `pnpm wm env up --fixture budget-adjustment` for the `budget-adjustment` journey.
Groceries has a €50 plan and a €400 adjustment, so €450 is left while total planned stays at €50.
Use `--fixture budget-starting-balance` for the other journey: the same plan with rollover off.
Turn rollover on in the editor to see **Starting balance**. Stop before saving in both.
To check a save separately, enter 400 and open the next month: it carries in €450.
Turning rollover off again asks before it removes the amount.

## First budget from spending

Use a fresh writable English fixture per client, with the spending goal, no previous
budget and spending in two default categories on an open account in each of the last
three complete months. Use a disposable local stack only. Start at Home and follow
“Build a budget from your spending”. Check that opening and leaving setup makes no writes.

- Web opens `/en/budgets/wizard/visibility?from=spending`. Complete the required steps,
  then check “Suggest from my spending” above the summary, Apply, Apply all and Finish.
- Native opens `/budgets/create`. Confirm household, dependents, income and visibility,
  then create the budget. On the first saved month check confirmation and the optional
  alert choice. Open “Suggest from my spending”, select both categories, edit one and
  check “Monthly plan”. Cancel and reopen to check the draft cleared. Save a selection
  and check only those categories changed in this month.
- Repeat with insufficient history for the manual path. Check small phones, large text,
  dark mode, hidden amounts and a decimal comma in European Portuguese.

The first-save marker and wizard state live in memory. A cold link to a budget cannot
reproduce this review. Keep this authenticated, mutating journey separate from the
signed-out sign-in capture until a disposable account can be provisioned by the flow.

## Accounts, budgets and iOS parity

Use a fresh local development seed followed by one reviewer seed. Verify the IDs
before running. The flows use the reviewer's shared current account (7) and
household budget (2). If the keys differ, change the corresponding account URLs,
budget URL and menu IDs in your local flows and checks together. Use an English
build and dismiss first-visit tips.

- For `overview`, `account-change`, `record-payment` and `budget-change`, start
  as the reviewer with visible balances and write access. Open the list menu
  for the intended row. On phone web, tapping the row itself still opens the
  month. Cancel each editor without saving.
- Capture `role-viewer` separately. Invite a fresh test user as a household
  viewer and give the household a visible shared current account. Confirm the
  role in Settings. Look for an unexpected Add account action on the overview,
  then confirm the shared account is view-only. A read-only account owned by
  another member does not make the signed-in person a household viewer.
- For `recurring-review`, use `--fixture candidate` with amounts visible and Everyone selected. On iOS
  focus the summary, Confirm, Not recurring and Edit details independently.
  Check the merchant name. Cancel dismissal and editing, and confirm only on
  a separate disposable candidate. A matched ID alone cannot establish that
  VoiceOver can activate a button.

Each authenticated capture needs a fresh browser context with a local test
session or a dedicated signed-in native build. Supply the web session through
the [local web fixture](fixtures/README.md#web). Keep owner and viewer sessions
separate. Check the actual role after each launch. Never put credentials in
flow files or capture the password steps.

For the iOS checks, repeat Home with different balances and change the category
on an unsaved expense. The identifiers follow the two balance figures and the
category selector while the spoken names include their values. More announces
where each link opens and the account editor announces Save details. Check
that a missing target fails even when a nearby label has the same words.

## Return review

Run `pnpm wm env up --fixture returning`, then
`pnpm wm env capture --journey return-review --profile desktop,phone`.
Each fresh web context starts with its own local copy of the signed-in membership’s
31-day-old visit and a dismissed checklist. Check for “Pick up where you left off.”
The weekly prompt shares both buttons. For native, use the
[one-time visit setup](../scripts/qa/DEVICES.md#home-visits) on a fresh test device.
For manual setup, follow the steps below.

Use an English writable synthetic account with at least one editable transaction awaiting
review, the latest transactions section visible and no outstanding bank or import notices.
Visit once to create the local record. In the disposable fixture, move only the `at` value
in `wondermoney.review.visit` back 30 elapsed days. Keep its scope unchanged. Use browser
local storage on web and SecureStore on native. Never copy a signed-in session into a flow.

Capture `return-review` separately from sign-in. A fresh signed-out browser cannot reach this
state. Use an authenticated fixture that seeds each fresh context, or an isolated component
fixture with synthetic responses for layout checks. Reset the timestamp per profile. Open Home
directly and check that only one Review now action appears. Dismiss, reopen, then repeat with
a fresh fixture and review a transaction. The usual review row returns after dismissal.

## Weekly review

Use a separate English synthetic fixture per profile with a writable account, one
transaction awaiting review, Latest transactions visible and setup complete. Keep Home
free of other prompts. Start with a recent matching visit under 30 days old and no
weekly marker for this membership. Launch directly into Home. On native a second
deep link can consume the visit, so scroll to the actions on the initial screen.
For layout only, an isolated
Home review component with synthetic responses and a fresh browser context suffices.
Check both themes, hidden amounts and large text. Dismiss, background and reopen.
The ordinary inbox row should remain and the check-in should stay gone this week.
In a fresh fixture, follow Review now to the web inbox or the mobile unreviewed list.
Mark the transaction reviewed and refresh. Check that the row and its count disappear.

## Unavailable account

Start `pnpm wm env up --fixture unavailable` and run
`pnpm wm env capture --journey unavailable-account --profile desktop,phone`.
The English owner has an open checking account at `/en/accounts/42` on web or
`/accounts/42` on native. Its synthetic Example Bank connection expired on
December 1, 2026. Setup verifies `bankUnavailableSince` is `2026-12-01T12:00:00Z`
and `canReviewBankConnection` is true on the account detail response.

Web starts with amounts hidden. Hide them on native before capture. Check the
date, both possible causes and **Review bank connections** in both themes.
Follow the action to the connections list and stop at Example Bank. Do not
reconnect or configure a provider. The fixture has no bank credentials or
provider session and rejects `--worker`. Run `pnpm wm env down` when done.

Use separate tests for a viewer and an editor without the connection. Expect
guidance only. Clear the date and refresh to check that the notice disappears.

## Account forecast shortfall

For `forecast-shortfall`, use English with amounts visible. Web opens synthetic account 42.
On native put the synthetic checking account first in Accounts.
Use an open manual checking account and a complete 30-day forecast starting today UTC.
Start at €35. The iOS accessibility row groups the name and amount.
Schedule Water, Power, Phone, Transit and Later bill
for 10 each on successive days from today. The first negative balance is −5 on the fourth
day and the low point is −15. An isolated account forecast fixture is sufficient for layout.
Review payments must show Water through Transit and omit Later bill. Close and dismiss.
On native the page itself lists Water through Transit too, and Show all adds Later bill.
The ordinary forecast should remain. Check hidden amounts and a lost read share separately.

## Goal contribution

Use an English writable household with an active savings goal, a monthly shortfall and
money available to assign. Leave amounts visible and the review undismissed. Capture
through the assignment sheet. Then test the native keyboard separately.

1. Lower the proposed amount. With the keyboard still visible, tap Cancel once.
   The sheet should close. Reopen it and check the original proposal.
2. Lower the amount again. Tap Assign to goal once with the keyboard open. Check that
   the confirmation names the goal and amount and explains that no transfer occurs.
3. Cancel the confirmation and check that the reserve did not change. Confirm once
   with disposable data and check that only the goal reservation changed.

## Monthly review in Reports

Use an English synthetic household with complete cash flow in the two previous calendar
months and different net amounts. A local component fixture can serve the Reports filter
and cash flow at `/en/reports`. Start with amounts shown, the default range and no dismissal.
Open “View monthly report”. Check the previous month’s first and last local days, the same
member and the resulting monthly net. Repeat without earlier history, then with amounts
hidden. Check dismissal separately on a fresh fixture. No email or provider is needed.

## Review a goal contribution

For `goal-contribution`, use an English household with an eligible savings goal, a monthly
target, money available to assign and no dismissal for the current month. Check the
suggested amount against the displayed shortfall, then open the assignment editor.
The `contribution` fixture has a budget category with €300 set aside. Check that the line about it
shows in both places, and that €1,000 stays available to assign.
Stop before confirming. For `allocations` open the manual assignment from the goal
detail screen and verify the ordinary entry state separately.

## Changed recurring charge

For `recurring-change`, use a recurring series with a recent settled charge that differs
from the expected amount and an undismissed change. View the series and verify the
expected amount and next payment. Leave dismissal and any edits for a separate fixture.

## Waiting bank key on Home

For `waiting-bank-import`, use an empty household with a waiting bank key and file
storage available. Use a disposable synthetic provider response. Check the notice,
the option to import a statement and the absence of the ordinary first-account choices.
Separately, check the import destination and repeat with storage disabled. Do not
connect a real bank, upload a statement or record a credential.
