# First activation

Onboarding completion means the person finished or skipped the onboarding flow. Financial
activation means their own money data arrived: a booked transaction on an account of theirs, or a
transaction in a portfolio of theirs. Adding an account alone is not activation: an
empty account shows a person nothing. These are separate milestones: skipping the setup can complete onboarding without creating either.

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
numerators with their eligible denominator. Activation there is read from the events that show data
arrived (`bank_sync_completed`, `account_sync_succeeded`, `import_committed`,
`portfolio_transaction_created`). The earliest `signup`
across event history fixes the signup time and landing attribution before selecting the last
90 days. Only events at or after that signup and at or before observation count. The database
report stays the reference: a successful sync does not prove a transaction exists, and a
transaction typed by hand sends no event.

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
