# What follows a tour or discovery offer?

[Discovery outcomes](discovery-outcomes.sql) counts people by feature for seven days from the
first observed web display. It uses existing service events for subsequent actions. A visit,
a click and finishing the tour each answer a different question.

Run as a read-only SQL insight with **Filter out internal and test users** on and other
property filters cleared. The query requires `{filters.native(null)}` across the full history,
including prior actions. Keep the production app and surface checks. Use aggregate results
only. Never export the underlying identities or use these cohorts to target people.

## Signals

All displays are `in_app_nudge_interacted` with `action = shown`. For `page_tour`, the topic
is the fixed `feature` below. For the other two it is the existing `nudge`. Visits are later
`feature_screen_viewed` events on either client unless specified.

| Topic | Visit | Observed use on the server |
|---|---|---|
| `accounts` | Accounts | `account_created` or `first_account_created` |
| `transactions` | Transactions | `first_manual_transaction_created` or `import_committed` for transactions with result succeeded or partial (rows written) |
| `budget_month` | Budget month | `budget_created` or `first_budget_created` |
| `budget_year` | Budget year | Same budget creation events |
| `ai_connections` | Web Settings, any tab | `ai_client_connected` (an existing connection event for either method) |
| `mobile_companion` | Mobile dashboard | `user_active` with platform mobile (first authenticated request of the UTC day) |

The web tours still save the onboarding step on opening. Automatic and manual openings
both count. A Next press is `clicked`. Swipes and dots can move the carousel without a click.
Only pressing Got it on the last slide is `completed`. Other explicit closes are `dismissed`,
even on the last slide. Navigating away can leave no closing event. A card click follows
the existing link. A dismissal on the AI card requires a successful preference save.

From this change, the two cards count once per mount and tours once per opening when
intersecting the viewport in a visible tab. An interaction can establish visibility before
the observer fires. A hidden tab or missing observer can lose impressions. Earlier card
events counted an eligible render even below the fold. Avoid comparing rates across this
change. Tours have no backfill.

## Denominators

- `exposed` counts one person per topic whose earliest available display was in the last
  90 days. The report matches the existing `distinct_id` only. No person, household, session
  or object key is added to events. Do not sum rows. For example, one person can see both
  budget tours and one creation can follow both.
- `mature` requires 168 elapsed hours since that display. All remaining columns use only
  those people. Count signals strictly after display and before hour 168. Duplicate events,
  repeated clicks and additional displays cannot restart the clock or multiply a person.
  `shown_again`, `visited`, `clicked`, `dismissed` and `completed` overlap. A dismissal can
  precede a later reopening and finish. The report cannot pair individual attempts.
- `prior_use` includes people with a matching use at or before display in all available
  history. `reused / prior_use` gives the share with another observed use. For everyone
  else, `adopted / eligible_first_use` gives first observed use. `no_later_use` includes
  both groups. Together adopted, reused and no later use add up to mature.
- `used_after_click` and `used_after_completion` count any later matching use among
  clickers and finishers respectively, including repeat users. For first use after a step,
  divide `adopted_after_click` by `eligible_clicked` or `adopted_after_completion` by
  `eligible_completed`. These denominators remove anyone who had already used the feature
  by that step, including ties. The clock still starts at display. Leave a rate blank when
  its denominator is zero. Completion applies only to tours.

## Limits

These are associations. The person could act independently on another device or in a
different household. The report cannot establish intent, understanding or causality.
Usage analytics controls apply to displays and visits. Service objections, missing identity,
blocked delivery, older versions and retention can hide prior or subsequent use. No observed
action is inconclusive. The shared demo is ineligible for these measurements.

A transaction import must have written rows. Cancelled or failed attempts and opening balances
give no evidence of use. Later manual saves can be deduplicated by the server, and bank sync
does not establish a personal action. Budget creation measures a new plan, so people using
an existing month or year without creating another can be missed. Settings cannot identify
which instructions someone saw. A connection does not establish AI usage. Mobile activity
can include background requests and cannot prove an install or pairing. Leave pairing,
security and consent decisions, assistant content, token details and rule contents private.
The existing rule preview offer has no corresponding successful rule installation event.
Keep its confirmation and application checks synthetic.

## Local verification

Run `node --test docs/analytics/discovery-outcomes.test.mjs` with Node 26. It executes the
query against invented events in memory with SQLite substitutions for flattened properties,
the native filter and interval units. It checks the cohort logic independently of hosted
SQL compatibility, ingestion and project configuration.
