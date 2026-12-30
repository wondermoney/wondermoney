# First activation

Onboarding completion means the person finished or skipped the onboarding flow. Financial
activation means their own money data arrived: a booked transaction on an account of theirs, or a
transaction in a portfolio of theirs. Adding an account alone is not activation: an
empty account shows a person nothing. These are separate milestones: skipping the setup can complete onboarding without creating either.

## First account choices on empty Home

Use the same reporting interval, environment and client versions for each comparison.
Keep three counts separate.

1. **Exposure.** `first_account_choices_viewed` records the actions offered together when the
   card enters view on a foreground Home with a successfully loaded empty account list,
   confirmed write access, a non-demo profile and known server capabilities. A view describes
   the card, without claiming that every row was read. Import appears only with file storage.
   Split by `presentation`. A deferred task (`suggested`) offers only its visible account
   actions, sometimes just a manual alternative to a different task. The `list` counts once
   it opens, including when someone chose to decide later. A goal picker, a waiting key
   replacing the choices and a temporary card while Home loads contribute no view.
   Count once across renders, scrolling and opening or closing a dialog. Returning to Home,
   the card reappearing after removal or a different set of choices can give another view.
2. **Intent.** `first_account_choice_selected` counts each explicit Home press. For each
   `choice` (`manual`, `import`, `bank`), compare distinct people who selected it after a view
   with distinct people whose `choices` included it, by client `surface` and `presentation`. Report repeat views
   and presses separately. A person can try several paths. Automatic links, onboarding,
   example data and choices inside the bank wizard contribute no Home selections.
3. **Outcomes.** Among people with an existing analytics identity and a selection, compare
   the share with a subsequent server `first_account_created` and, separately, evidence of
   first data within a stated window (for example 24 hours, allowing that full follow-up).
   Keep the server's `method` and `platform` separate from the client's choice and surface.
   Import can first create a manual account and then be cancelled. A key setup start or a
   successful sync can still leave an account empty. `first_manual_transaction_created`
   excludes opening balances and `import_committed` with `kind=transactions` confirms rows
   written. Neither establishes the first booked transaction across all paths. Use the
   [durable cohort report](#durable-signup-cohort-report) for aggregate first booked data
   and the broader activation measure that also includes portfolios.

These are associations. A return visit may follow an earlier choice, a device switch or a
different entry point. The server records only the person's first account, even if they later
remove it and see empty Home again. Separate people already past a milestone before the
selection from those still eligible for it. Never assign an earlier outcome to a later press.
There is no exposure or account identifier in these properties. Consent, anonymous events,
older versions and delivery gaps can leave either side unobserved. Leave unmatched outcomes
unattributed and keep them in the independent signup cohort.

## Durable signup cohort report

[`activation-postgres.sql`](activation-postgres.sql) is a reusable read-only PostgreSQL aggregate
for an operator with authorized reporting access. It returns one row of counts and percentages,
with no person identifiers, transaction descriptions, balances or amounts. It reads existing
records; no new financial write instrumentation or PostHog transaction event is needed.

Run against the intended database with an explicitly configured read-only connection. The file
also starts a read-only repeatable-read transaction and sets a 30-second statement timeout:

```sh
psql "$REPORTING_DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -v cohort_start='2026-12-01T00:00:00Z' \
  -v cohort_end='2026-12-08T00:00:00Z' \
  -v as_of='2026-12-09T00:00:00Z' \
  -f docs/analytics/activation-postgres.sql
```

Use the same cohort interval and observation cutoff for comparisons. The cohort is
`[cohort_start, cohort_end)`, limited to signups at or before `as_of`. Timestamps use explicit
UTC offsets. `as_of` is an observation cutoff, not a reconstruction of past database state.

| Measure | Definition |
|---|---|
| `signups` | Regular, active, retained, non-obfuscated Appuser records first provisioned in the interval (`appuser.created_at`). Excludes demo/admin accounts and current analytics objections. It counts people, not sessions, events or households. |
| `onboarding_completed` | The person's stored `onboarding_completed_at` falls between signup and `as_of`, independent of their onboarding version or whether they skipped steps. |
| `first_account_observed` | The person owns at least one retained financial `account` created after signup and by `as_of`, in an active regular household. A shared account owned by another member does not activate this signup. This is distinct from a login account, bank connection, portfolio, goal or budget. |
| `first_transaction_observed` | At least one retained `BOOKED` row in the `transaction` table on one of those accounts, with a matching tenant and an insertion time between account creation and `as_of`. Includes manual entry, bank sync and imports, and hidden booked rows. Excludes pending/expired rows, projected installments, account opening balances, and a successful sync/import that produced no rows. |
| `activated` | The headline measure: the earlier of `first_transaction` and the first retained `financial_transaction` (a trade, dividend or cash movement) in a portfolio they own, in an active regular household, inserted between signup and `as_of`. |
| `eligible_24h`, `pending_24h` | Signups with a full 24 hours of observation, and those still younger. Eligibility requires `signed_up_at + 24 hours <= as_of`. |
| `*_within_24h` | Eligible people whose first corresponding milestone occurred in `[signup, signup + 24 hours)`. These numerators exclude young signups even if they already activated. Onboarding and account/transaction milestones are counted independently. |
| `*_24h_percent` | The corresponding eligible numerator divided by `eligible_24h`, multiplied by 100. NULL when nobody is eligible. |

The transaction clock uses **`transaction.created_at`**, when the row entered WonderMoney,
not the bank's often historical `transaction_date`. For a row initially pending and later
booked, it is the original insertion time: the schema does not record its first booking time.
This measures arrival of data now known to be booked, not settlement latency. Duplicate rows
cannot multiply the person count, and any number of accounts or transactions still counts once.

This is a retained-data snapshot. Deletion, account ownership changes, objection, restore or
changes to transaction status can change historical results; the query cannot recover erased
milestones, historical household membership, an earlier onboarding completion overwritten by a
new version, or a restored row's original arrival. It deliberately aggregates across households
for operator reporting and must never be exposed as a tenant-facing query. The transaction join
checks both account and tenant, and the query never credits a new member with another owner's
existing account. Database counts need not equal PostHog counts: objections, browser choices,
delivery, historical instrumentation and account deletion all affect the latter differently.

The executable fixture check exercises the actual SQL on disposable in-memory Postgres,
including cohort boundaries, incomplete 24-hour windows, duplicate rows, historical bank dates,
cross-tenant mismatches, objections and empty cohorts:

```sh
node --test docs/analytics/activation-postgres.test.mjs
```

## PostHog and web identity

[`activation.sql`](activation.sql) retains the existing activation and retention view, adds
onboarding completion, and reports separate activated-within-24h and first-account-within-24h
numerators with their eligible denominator. The earliest `signup` across event history fixes
the signup time, platform and landing attribution before selecting the last 90 days.
The first `user_active` supplies the platform only when the original signup omitted it.
Only events from signup through observation count.

The `activated` columns count people with evidence of a write. Each of
`first_manual_transaction_created`, `portfolio_transaction_created` and `import_committed`
confirms a save. An import that wrote only some rows qualifies. A preview, a duplicate-only
import, an opening balance and a successful sync on an empty account contribute nothing.

Sync events report account coverage and success without saying whether a transaction arrived.
The event report therefore misses people who only synced a bank and older manual entries
that predate the manual event. For shared accounts and portfolios the event identifies the
person who saved or imported the rows, who may differ from the owner. Use the PostgreSQL
report for financial activation across all paths and for ownership. Compare event cohorts
using the same query version.

Run `node --test docs/analytics/activation.test.mjs` to exercise the event query locally
with synthetic histories and SQLite equivalents of the dashboard functions.

The PostHog query selects WonderMoney production tags, retaining older events with missing tags
as production, as the other historical dashboard definitions do. Such untagged historical
staging events cannot be distinguished reliably.

Web behaviour joins service events using the account's pseudonymous `distinctId` from the
existing service-analytics endpoint. A fresh signed-in browser waits for account consent before
initializing PostHog. Previously, the identity effect could see the account answer while the
SDK was still held; initializing the SDK afterwards did not change its dependencies, so all
subsequent onboarding stayed anonymous. Identity now observes SDK readiness explicitly.

Early catalogue events wait in memory until consent and identity resolve, for at most 30 seconds
and 50 events (later arrivals beyond the cap are dropped). Their original capture timestamps
are preserved. Refusal, teardown or an account change discards the buffer; an unanswered or
failed account request never releases it. Browser refusal and account objection suppress all
events. A new signup still links its anonymous signup-page events to its first account.
Switching between identified accounts resets before identifying the next one and uses a separate
consent query cache per auth user. Demo accounts keep browser consent and anonymous behaviour;
self-hosted instances without a tracker key send and buffer nothing. No identity is persisted
between page loads, and the fix cannot reconstruct previously unlinked anonymous onboarding.
