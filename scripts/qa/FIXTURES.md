# QA starting states

Use the [workspace guide](README.md) for prerequisites and cleanup. The
[Atlas matrix](../../.atlas/inventory/matrix.tsv) lists each journey’s profiles,
starting state and captures. Check the fixture and the active workspace before starting.

```sh
pnpm wm env fixtures --journey role-viewer
pnpm wm env status
pnpm wm env up --fixture viewer
pnpm wm env capture --journey role-viewer --profile desktop,phone
pnpm wm env down
```

Only run `down` or `reset` on a stack you started. Each new stack gets a private
database, and each new login uses a unique `test-<uuid>@wonder.money` address
and random password. The cache contains the baseline development seed only.
Fixture setup runs after restore, before cloning the working database. A reset
restores that starting state and signs in again. Use a new stack for a different
fixture or identity. Discard old browser contexts and never share browser state
between stacks. Keep passwords, cookies, device sessions and evidence outside Git.

## Accounts and households

| Fixture | What is ready |
|---|---|
| `anon` | Signed out on an initialized instance. |
| `mfa` | A new user with authenticator verification enabled. Startup confirms a password alone cannot open a session. No browser storage is created. [Open the challenge on the leased device](DEVICES.md#two-factor-verification) before capture. |
| `owner` | Default writable reviewer household with the sample data, setup complete and tips dismissed. Startup verifies the owner's ActivoBank current account at key 7 and saves one category of its own, Pet care, at key 40. See the [fixture guide](../../.atlas/fixtures/README.md) for other keys and client prerequisites. |
| `viewer` | Accepted viewer membership in the reviewer household. The shared ActivoBank current account at key 7 has read access. |
| `member`, `manager` | Accepted member or household admin membership respectively. Both have write access to shared current account 11. |
| `admin` | A new instance administrator. Run `instance-admin` first for the healthy report. The health check and two browser profiles use all five requests allowed per 15 minutes. Warmup runs signed out. `instance-admin-retry` intentionally reaches the limit and can run immediately afterward. Start a fresh stack or wait for the window to reset for another healthy report. |
| `empty` | Untouched onboarding, no tips marked complete and no accounts. Uses a fresh identity equivalent to the development Empty user. |
| `blank` | Setup and tips complete, no accounts or financial records. |
| `example` | Fresh accountless visitor at onboarding for `example-tour` on web. |
| `example-home` | Setup and tips complete, no accounts, ready for `native-examples` from Home. |
| `startdesk`, `startphone`, `startios`, `startandroid` | Fresh profiles at first setup. Run `native-setup` first on a signed-in device, then `manual-first-entry` on the same device. The app restores the chosen goal on relaunch. Stop before saving. |
| `joindesk`, `joinphone` | A new viewer has joined a new accountless household. Web receives the one-use guide cookie for `/en/join` from its own authenticated join scope. |
| `joinios`, `joinandroid` | An isolated user with an empty household and a pending viewer invitation to another accountless household. [Accept on the device](DEVICES.md#native-household-join) before capture. |
| `wizarddesk`, `wizardphone` | Setup complete, first-save tips enabled. No accounts, portfolios or budgets. |

Only `example` and `example-home` enable the demo switch on their private loopback API.
This also exposes the local demo sign-in route. Stay signed in as the generated visitor.
The runner verifies the accountless household and the read-only example through
`GET /v1/example`. Neither journey requires the demo account’s password.

For role and web join flows, the fixture writes the accepted membership
directly. The supervisor checks the signed-in member’s role and account
access or validates the accountless join guide. Native join starts before
acceptance and checks that the invitee is the sole owner of an empty
household. The app validates and accepts the invite. No fixture sends email.

For the wizard flows, use one profile at a time. Run `create-account` before
`first-expense`, and `create-portfolio` before `first-investment`. Keep the
same workspace between each pair. The first account and portfolio keys are
11 and 13 on desktop, 12 and 14 on phone. Start `budget-planning` from a reset
fixture. The private template reserves these keys by skipping unused sequence
values. If the seed already used a required key, preparation stops. Check the
seed and matching Atlas paths before retrying.

## Focused financial examples

These are writable, setup-complete EUR households. Most have a manual checking
account and dates relative to the UTC day the stack was created. `waiting-key`
has no account. `unavailable` uses a bank-linked account and a fixed date.

| Fixture | What is ready |
|---|---|
| `spend` | Spending selected in onboarding. A single booked, uncategorized €30 Corner shop expense today against a €1,000 opening balance. |
| `assistant` | One unreviewed €30 Corner shop payment today, and an assistant that is offered but not turned on. A scripted model on loopback answers any question with fixed text. A question containing “reviewed” searches transactions and proposes marking the first one as reviewed. No provider or key is involved. |
| `returning` | One unreviewed payment. The authenticated web context starts with a 31-day-old visit for this membership and the checklist dismissed. [Prepare the visit separately on native](../../.atlas/SETUP.md#return-review). |
| `weekly` | One unreviewed booked payment. Private web storage includes a recent visit for this membership, a dismissed setup checklist and no weekly marker. Open Home first. Native still needs a recent visit in SecureStore and a dismissed checklist. |
| `monthly` | Salary and rent in both previous complete months. Net cash flow rises from €900 to €1,050. |
| `budget-move` | Grocery plan has two monthly categories. Groceries is €5 over after rollover. The dining category has €40 left. |
| `budget-adjustment` | Rolling plan has one €50 monthly category that rolls over, with a €400 adjustment this month: €450 available and nothing carried in. Leave the edit unsaved. |
| `budget-starting-balance` | The same plan with rollover off, so turning it on offers a starting balance. In both, the next month has the same plan, to check what carries into it. Leave the edit unsaved. |
| `overrun` | [Grocery plan](../../.atlas/SETUP.md#category-over-budget) starts on the 25th UTC. The previous month carries €20 forward. Spending of €125 exceeds this month’s €100 share of a quarterly €300 plan plus the carry-in by €5. |
| `contribution` | €1,000 in checking and an active €1,200 savings goal with an unmet €100 monthly target. The one budget has a €50 category that rolls over with a €300 adjustment, so €300 of the €1,000 shows as held. |
| `budget-goals` | Two household budgets and an active €1,200 savings goal of €100 a month. Everyday plan is the one chosen to count goals: €1,800 of income less €300 of groceries and €100 for goals leaves €1,400 to plan. Holiday plan counts none. Leave the setting unsaved. |
| `unavailable` | [Account 42](../../.atlas/SETUP.md#unavailable-account) is open but unavailable since December 1, 2026. The owner can review the expired synthetic Example Bank connection. Web starts with amounts hidden. |
| `shortfall` | Checking account 42 starts with €35. Five confirmed €10 bills fall on successive days from today. The fourth, Transit, takes the balance to −€5 and the fifth to −€15. |
| `transfer-edited` | A €200 transfer from the checking account to a second manual account, Savings, made through the local API. The entry added there was then corrected to €195, so a new amount on the payment asks what to do with it. Update saves both sides, so each web profile and an optional device have a separate member. |
| `candidate` | A grocery budget and three weekly €20 payments for a produce box. The detected bill needs review with a confidence score of 80. Inspect it without confirming or dismissing it. |
| `changed-charge` | A confirmed weekly series with two settled charges of €20 and €25, most recently yesterday. |
| `calculator` | Owner with a pending web calculator review of a monthly mortgage payment and annual allowances. Stop before saving or discarding. |
| `sales` | The reviewer household after selling two invented companies held in portfolio 7: Example Energy in two sales in different years for a gain of €95, and Example Foods for a loss of €24.50. Realized gains and Closed positions show them. The sales are years old, so the portfolio’s value and holdings match `owner`, but Annual yield, the Sharpe ratio and realized gains differ. |
| `dividends` | No accounts, and one portfolio with three invented companies: Example Water, Example Glass and Example Rail. Coming up fails at first. After one retry it lists Water and Rail and says some holdings couldn’t be checked. After a second it lists all three. See [Upcoming dividends](#upcoming-dividends). |
| `imports` | The reviewer household with storage enabled for both import dialogs. Uploads point at an unused loopback path. Stop at the file picker without choosing a file. |
| `waiting-key` | An unactivated personal key generated and encrypted locally. The import option is enabled with disposable storage settings directed at an unused path on this stack’s loopback API. |

**Stop at the connections list for `unavailable`.** The fixture enables the
Enable Banking UI locally with no provider credentials or session. It rejects
`--worker`. Do not reconnect or add a bank key.

**Stop at the import option for `waiting-key`.** There is no object store.
Uploads will fail locally. Do not activate the key, register the certificate,
connect a bank or upload a statement. No external provider account is needed.

## Upcoming dividends

`dividends` is the only fixture with a market data provider, and that provider is a stand-in. The
real API runs with its usual EODHD client. A [preload](fixtures/dividends-preload.mjs) in the API
process of this fixture answers in place of EODHD, so no request leaves the machine and no key is
needed. The process refuses every other host. The stand-in only knows the upcoming dividends of
its own three companies. Quotes, prices, searches, splits and past dividends are refused, so
Markets has nothing to show here, and Yahoo Finance is off. The fixture rejects `--worker`.

Each lookup takes a step: failed, partial, then complete. The API keeps what it found for twelve
hours, so it never goes back. Run `reset` before repeating the journey. Reading
`/v1/portfolio/calendar` by hand or opening Portfolio also takes a step. Desktop, phone and an
optional device have separate members with their own companies, such as `EXWA1` and `EXWA2`, so
one capture leaves the others alone. Dividends fall 12, 26 and 47 days after the day they are
asked for.

```sh
pnpm wm env up --fixture dividends
pnpm wm env capture --journey upcoming-dividends --profile desktop,phone
pnpm wm env down
```

## Spending and reminders

These households use an Everyday checking account with synthetic, settled EUR
payments in real categories. They never import files or connect to a bank.

| Fixture | Journey | What is ready |
|---|---|---|
| `spending-checklist` | [`setup-checklist`](../../.atlas/SETUP.md#spending-checklist-on-home) | Preview off, two setup steps complete, €1,280 remaining from €1,696 and no budget. |
| `spending-answer` | [`first-answer`](../../.atlas/SETUP.md#first-spending-answer) | Preview on, 18 payments in the last complete month totalling €416, including seven grocery payments totalling €184. No prior answer. |
| `spending-week` | [`weekly-spending-summary`](../../.atlas/SETUP.md#weekly-spending-summary) | First answer closed, €82 review finished and the latest full Lisbon week ready at €94. |
| `review-offer` | [`weekly-reminder-offer`](../../.atlas/SETUP.md#weekly-reminder) | Native only. Latest review finished, weekly email on and offer unclaimed. The test build still needs simulated permission and device registration. |
| `review-enrolled` | [`weekly-reminder`](../../.atlas/SETUP.md#weekly-reminder) | Latest review finished, synthetic phone registered through the local API and weekly email on independently. |

Both reminder fixtures reject `--worker`. Keep push delivery and physical devices
outside these checks. Use only a dedicated test build for native permissions.

For the three journeys that change progress on web, as for `dividends` and `transfer-edited`, `up` creates
independent members for desktop and phone web and for an optional native device. Status
reports the private phone browser state in `phoneStorage`. The managed capture
selects it using the configured phone viewport. Reset before repeating actions.
Use a fresh stack if a Lisbon week boundary has passed.

```sh
pnpm wm env up --fixture spending-week
pnpm wm env capture --journey weekly-spending-summary --profile desktop,phone
pnpm wm env down
```

## Remaining prerequisites

The runner prepares starting data for every fixture in the catalog. Check each
journey’s extra prerequisites, such as an aged client visit for `return-review`,
an actual upload store or a native sheet already open. See
[Atlas setup](../../.atlas/SETUP.md) and check the returned run.

Run `node --test scripts/qa/fixtures.test.mjs scripts/qa/spending.test.mjs scripts/qa/dividends.test.mjs` for offline coverage of plans,
credentials, access checks, handoffs and local-only configuration. The tests
use simulated API responses. Live sign-in and screen checks require an owned stack.
