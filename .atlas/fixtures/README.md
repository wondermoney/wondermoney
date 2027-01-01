# Local capture fixtures

Start with [the setup guide](../SETUP.md) and the [fixture matrix](../inventory/matrix.tsv).
Use an owned, disposable English build with synthetic accounts. The fixture names describe
the state to prepare. They never sign anyone in. Verify the actual account and membership
on each client. Run mutating flows once per fresh profile, separately from read-only flows.

## Choose a household

- `anon` starts signed out. Use an initialized server and a fresh browser or dedicated
  device. Keep authentication input, codes, tokens, QR images and recovery codes out of captures.
- `owner` uses the reviewer seed with onboarding and first-visit tips dismissed. Confirm
  access to the shared current account, a credit card with an installment, an active budget,
  a loan, asset, expense group, portfolio, goals and pending payment. For `recurring-review`,
  use `candidate` to see the review link and one detected bill.
  Use synthetic file storage for import screens. Keep email, analytics, market feeds and
  external bank traffic disabled. For provider states prefer synthetic local responses.
- `viewer`, `member` and `manager` are separate invited members of that same household,
  with viewer, member and household admin roles respectively. `admin` is the development
  instance administrator. `blank` has completed setup and has no accounts. `empty` is the
  untouched development Empty user. [`mfa`](../../scripts/qa/DEVICES.md#two-factor-verification)
  enrolls a fresh local authenticator. Sign in on the managed device and stop before typing a code.
- `startdesk`, `startphone`, `startios` and `startandroid` are fresh users. For
  `manual-first-entry`, start on the manual account form after reaching account setup.
  `joindesk`, `joinphone`, `joinios` and `joinandroid` each need a fresh accepted viewer
  invitation to an accountless household. Follow the [join guide](../SETUP.md#household-join).
- `example` starts the web tour from onboarding. `example-home` starts the native tour
  from Home. Use the generated visitor and choose “Look around with example data”.
  These stacks enable the seeded demo on their local API without switching accounts.
- `wizarddesk` and `wizardphone` are independent disposable users with first-save tips
  enabled. Start a fresh fixture for budget planning. For write tests run `create-account`
  before `first-expense`, and `create-portfolio` before `first-investment`. Verify newly
  assigned IDs before continuing. These flows save accounts, payments, portfolios and trades.
- `spend` has a manual account and a single visible, booked, uncategorized expense in the
  current month. The example uses a €1,000 opening balance and a €30 Corner shop purchase.
- [`unavailable`](../SETUP.md#unavailable-account) gives the owner permission to review
  the expired Example Bank connection on account 42. Stop at the connections list.
- See [Setup](../SETUP.md) for `overrun`, `shortfall`, `returning`, `weekly`, `monthly`, `contribution`,
  `changed-charge` and `waiting-key`. Use the journey's precondition in addition to the role.
  For example, return review needs an aged visit.

Numbers in paths and landmarks are **fixture-specific keys**. Check the entity and
access on the disposable API. The managed `owner` seed has current account 7,
Family credit card 10, laptop plan 2, Acme transaction 332, household budget 2,
salary 3, emergency goal 2, Porto dinner group 2, home mortgage 7, home property 3,
long-term portfolio 7, AAPL asset 11 and custom category 36. The separate `unavailable`
and `shortfall` fixtures each reserve account 42 in their own disposable database.
Member and manager paths use account 11. First-write examples use accounts 11 and 12
and portfolios 13 and 14. Update only the matching flow and checks when a key changes.
Payments are numbered by date, and the laptop installment on card 10 falls on the 1st of
each month. Only the salary, dated today, always has the last number, 332. Find any other
payment by its merchant, as the transfer flows do.
An expired link in a recovery flow is intentionally inert. Never submit it.

## Web

For `investments` and `native-portfolio`, use the dedicated `sales` fixture: the `owner` household
with three sales in portfolio 7, which close two positions.

For `upcoming-dividends`, use the dedicated `dividends` fixture. Its
[stand-in for the market data provider](../../scripts/qa/FIXTURES.md#upcoming-dividends) fails,
answers in part and then in full, one step per lookup. Start from a fresh stack or a reset.

For `imports`, use the dedicated `imports` fixture. It enables the file controls on a
local server without a real storage backend. Do not select or upload a file.

Use plain Atlas for signed-out journeys. For authenticated runs use a fresh, private
Playwright context for the intended fixture. This example assumes `ATLAS_DIR` is the
App Atlas installation and both local origins have been verified as yours. Close the
browser after signing in on the local site and preparing the required state.

```sh
umask 077
PRIVATE_DIR=$(mktemp -d)
WEB_ORIGIN="http://127.0.0.1:$WEB_PORT"
API_ORIGIN="http://127.0.0.1:$API_PORT"
pnpm --dir "$ATLAS_DIR" exec playwright open --browser chromium \
  --save-storage "$PRIVATE_DIR/owner.json" "$WEB_ORIGIN/en/auth/login"
atlas doctor --live --profile desktop,phone --web-port "$WEB_PORT" --json
ATLAS_WEB_ORIGIN="$WEB_ORIGIN" ATLAS_API_ORIGIN="$API_ORIGIN" \
  ATLAS_WEB_STATE="$PRIVATE_DIR/owner.json" \
  NODE_OPTIONS="--require=\"$PWD/.atlas/fixtures/controls.cjs\"" \
  atlas capture --journey cash-accounts --profile desktop,phone --web-port "$WEB_PORT" --json
```

Treat storage state as sensitive. Delete the private file after capture, including on failure.
Use a fresh state file per role and independent profiles for writes. The optional
[controls preload](controls.cjs) provides Trazo selectors for icon actions and form controls.
It waits for Next's client-side route announcer before adding test IDs. If a Next upgrade
changes that element, check hydration and the browser console before updating the selector.
Use the preload for `forecast-shortfall`, `investments`, `report-spending-detail` and
`report-normal-detail`. These flows scroll to a heading, a loaded row or a month control. The heading IDs ending in
`-visible` only exist while the whole heading is in the viewport, clear of the fixed bars.
If that check fails, inspect the captured frame and element bounds before retrying.
Use it for `first-expense` to distinguish the selected Card payment from the option in
the phone drawer. Verify that a single payment changes the fresh account from €0 to −€12.
For `report-normal-detail`, seed spending in the current month and three prior months.
Replace “December 2026” in the native month button and option with the fixture month.
The flow uses the preload to locate the populated chart. Check the selected month and compare a parent
category and a child against the native values. For `role-viewer`, share the account and
use the same household's goal and budget. Verify the viewer can read all three and cannot
start shared writes through the page actions or search.

It limits browser requests to the specified loopback origins and blocks service workers.
It also supports `ATLAS_RETURN=1` for the return fixture, after a real visit has created the
scoped record. It leaves the app source and installed tools unchanged.

## Native

Use a dedicated simulator or emulator with an owned local API and disabled analytics.
Follow [device setup](../SETUP.md#capture-and-finish). Sign in privately outside capture.
Trazo 0.3.3 clears the app at launch. For signed-in runs only, the fixture preload changes
the launch option in memory for an explicitly selected test device. It stops on a version
or launch signature mismatch. For a live MFA challenge also set `ATLAS_FOREGROUND=1`.
Never apply the preload to the user's device or set it globally.

```sh
atlas doctor --live --profile ios --ios "$UDID" --json
ATLAS_FIXTURE_DEVICES="$UDID" NODE_OPTIONS="--require=\"$PWD/.atlas/fixtures/controls.cjs\"" \
  atlas capture --journey cash-accounts --profile ios --ios "$UDID" --json
```

For Android use the verified serial in `ATLAS_FIXTURE_DEVICES`, `--profile android`
and `--android "$SERIAL"`. Clean up sessions, private state and owned resources per Setup.
## Spending and weekly review

- [Spending checklist](../SETUP.md#spending-checklist-on-home) uses `spending-checklist` with the preview off.
- [First answer](../SETUP.md#first-spending-answer) uses `spending-answer` with the same statement and the preview on.
- [Weekly summary](../SETUP.md#weekly-spending-summary) uses `spending-week` with a previous completed week and the latest full Lisbon week ready.
- [Phone reminders](../SETUP.md#weekly-reminder) use `review-offer` on native for the initial choice and `review-enrolled` on all profiles for opt-out. Both run without a delivery worker.

The [managed workspace](../../scripts/qa/FIXTURES.md#spending-and-reminders) prepares all five
starting states and separate members when actions change progress. Native permission
and registration for the offer require a test build with simulated responses.
