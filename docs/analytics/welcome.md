# Welcome and the first seven days

The [welcome](../user-journeys.md#welcome) remains a once-only account email. No optional
send, retry, pixel, open signal, new prompt or experiment. Keep these questions separate.

## Did the provider accept it, and did financial data arrive?

Run [welcome-postgres.sql](welcome-postgres.sql) with authorized read-only operator access.
Set `ANALYTICS_INTERNAL_EMAILS` to the deployment's exclusion list in the environment (explicitly
empty if none). The script reads it locally with psql. Keep the connection, list and results
private. Use explicit UTC instants, the same cohort and cutoff for comparisons, and aggregate
over a wide enough interval to avoid disclosing small groups. Never expose this cross-household
query as a user report.

```sh
psql "$REPORTING_DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -v cohort_start=2026-12-01T00:00:00Z -v cohort_end=2026-12-08T00:00:00Z \
  -v as_of=2026-12-15T00:00:00Z -f docs/analytics/welcome-postgres.sql
```

- **Denominator.** One retained active regular Appuser provisioned in `[cohort_start, cohort_end)`
  by the cutoff (capped at database time). Exclude deletions, obfuscation, current service
  objections, demo, admin, both test patterns and configured internal addresses/domains including
  plus aliases. Usage analytics choices independently limit observable visits. Read the
  `all / all` total once. The other rows partition it by action and outcome. `setup` is the
  owner's Accounts action and `home` the invited member's Home action. Earlier, missing or
  unmarked records are unclassified. Never infer original copy from today's household role.
- **Provider.** Divide each outcome by total signups, or use the corresponding action total
  for a conditional breakdown. The unique `welcome:v1` claim precedes the attempt. Only
  `sent` with an explicit provider acceptance counts as accepted. Interception and the log
  driver are separate from accepted sends. A provider rejection is refused. A local exception
  is a send error. Unknown includes ambiguous or incomplete answers. Unresolved covers a
  claim still sending or updated after cutoff. Missing means no visible claim, including a
  possible race. Beyond the 30-day purge horizon missing claims are outside retention. Run
  within 30 days of the earliest signup for coverage. Even acceptance proves neither inbox
  delivery nor a read.
- **First week.** For each row divide first account, first booked transaction and broader
  activation counts by `eligible_7d`, where signup + 168 hours is at or before cutoff.
  `booked_pct` is null without eligible people. Young signups stay pending even after a
  success. The window includes signup and excludes hour 168. Count the first retained account
  owned by the person in an active regular household and the first retained BOOKED row on
  any such account, matching account and tenant. Use insertion time from account creation
  onward, including old bank dates, bank-only syncs, imports, manual and hidden booked rows.
  A connection, opening balance, pending row or empty sync cannot qualify. Someone else's
  shared data never counts. `activated_7d` also includes a transaction in an owned portfolio,
  counting each person once, as in [first activation](activation-reporting.md).
- **Limits.** This is a retained snapshot. Later booking of a pending item uses its original
  insertion time. Deletion, restore, ownership, status and objections can change results.
  Signup starts the clock even if data arrives before the welcome. Provider groups can differ
  in intent and timing. These comparisons cannot establish lift.

## Who reached the app from a welcome action?

[welcome.sql](welcome.sql) is a PostHog SQL query. Enable **Filter out internal and test users**
for `{filters.native(null)}` and clear other filters. It selects production WonderMoney events.
Only the button and its text equivalent carry the fixed source `wondermoney`, medium `email`
and campaign `welcome_setup` or `welcome_home`. The unmarked destination works on its own.
No settings, footer, invitation, recovery or security links participate. The welcome has no
`comms_email_sent` event. Exclude these two visit-only rows when reading optional-email
campaigns. Their optional-email send denominator is undefined.

Web strips the tags, including with analytics off. A signed-out visitor can return via the
existing login `next`. Only the exact localized landing can qualify. Web waits up to 30 seconds
on that load for permission and identity, then checks the signed-in person's own accepted
action and continuing membership before `email_link_opened` with just `campaign`. Require the
usage tracker, account permission and an identified session. No raw address, household or
individual marker is sent. A copied or fabricated identical URL can still match another
eligible signup with the same action. This measures a signed-in arrival, never proof of who
received or pressed a particular message. Old versions, stripped tags, hidden tabs, lost login
returns, native deep links, timeouts, disabled tracking and missing service events undercount.

The query joins by existing `distinct_id` to the earliest server `signup` in history, then
selects signups in the last 90 days. Only visits in the signup week (elapsed 168 hours) count.
Exclude conflicting actions. `visitors` includes young signups. Among `mature_visitors`, count
each person once per action, each distinct visit timestamp once and people with multiple
visits as `returning_visitors`. Extra visits equal `mature_visits - mature_visitors`.
Replays at the same timestamp collapse, including indistinguishable simultaneous opens.

Divide `subsequent_account` by `eligible_account` and `subsequent_write` by `eligible_write`.
Each denominator excludes anyone with that observed milestone at or before their first visit.
Only strictly later first evidence before hour 168 qualifies. Later visitors have less follow-up.
`first_account_created` and write evidence (`first_manual_transaction_created`,
`import_committed`, `portfolio_transaction_created`) describe the actor. A later write by
someone who already synced bank data may look first. Use PostgreSQL for owned booked data.
Never divide these consent-limited visitors by database acceptances as a delivery or click rate.

## Future copy test only

Before building a test, choose a worthwhile absolute improvement Δ in the owner's seven-day
booked rate. Use the recent mature owner baseline p. For equal groups, two-sided 5% significance
and 80% power, plan approximately `ceil(2 × (1.96 + 0.84)² × p × (1 − p) / Δ²)` per arm.
Use p = 0.5 for a conservative bound and confirm power for rare outcomes. Predeclare a recruitment
limit and inflate for expected exclusions. If eligible volume cannot supply both arms plus
seven days of follow-up within that limit and retention, defer the test.

Randomize eligible owner signups once before the existing send. Keep required account
confirmation, reason, settings, language, reply path, destination, timing and one-send rules
identical. Change only the setup wording. Leave invited members on their existing copy.
Compare all mature randomized signups by assignment including failures and non-visitors.
Predeclare the primary rate, interval estimate and stop rules. Monitor signup failures, duplicate
sends, refusals, unknowns, complaints, objections and first-account regressions by language.
Stop on privacy, required-information or delivery failures. No early claims from visit counts.

## Local validation

`node --test docs/analytics/welcome*.test.mjs` runs the PostgreSQL aggregate on disposable
PGlite and the event query on SQLite with synthetic clocks, flattened properties and a simulated
project filter. This checks query logic locally. Hosted HogQL parsing and project filter settings
remain to be checked by the dashboard owner.
