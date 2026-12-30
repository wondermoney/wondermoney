# Planning reviews

[Planning outcomes](planning-outcomes.sql) measures two existing offers on web and mobile.
Use the behavioural event `in_app_nudge_interacted`. Only `nudge`, `action` and the two
budget click choices below are supplied by these reviews.

| Action | `budget_overrun` | `goal_contribution` |
|---|---|---|
| `shown` | Eligible overrun in view, including transaction-only access | Eligible contribution in view |
| `clicked` | `choice = plan` opens the editor. `choice = transactions` follows the ledger link. | Opens the reservation editor, without a choice property |
| `dismissed` | Explicitly hide the overrun | Explicitly hide the contribution |
| `completed` | First successful response for a changed amount, recurrence or rollover in that review | First successful response for a confirmed, rechecked reservation in that review |

Count one impression per mounted review on intersection with the visible browser tab
or focused foreground mobile viewport. A direct press also establishes visibility if
layout observation is late. Scrolling back or reopening the editor can add clicks
without another impression. Remounts after a refresh can add another display. Visibility
does not establish attention or that the transaction list loaded.

The success callback belongs to one editor opening in memory. It expires after 30 minutes
or at the budget period or UTC contribution month boundary, whichever comes first.
Closing, replacing or leaving the review, losing access, switching membership or hiding
amounts invalidates it. Ordinary edits and assignments never receive the callback.
Preview, alert, cancellation, stale recheck, failed request and unchanged submission
do not count. A successful contribution hides the offer without a dismissal event.
These client responses cannot establish that an overrun cleared, that future months
changed, that money moved at a bank or that the offer caused the action. Leaving before
the response can miss a write. No server event or extra request is involved.

## Reading the counts

Enable **Filter out internal and test users** for `{filters.native(null)}` as described
in the [dashboard guide](README.md). Clear other filters. Use only tagged WonderMoney
production events from versions carrying this measurement. Existing usage preferences,
service identity and objection rules, demo exclusions and instance configuration apply.
There is no service-event join or backfill. Missing consent, identity changes, blocked
capture and older clients can leave gaps. An anonymous identity need not represent one person.

- `exposed` counts distinct observed identities per offer and surface in the last 90 days.
  Do not sum surfaces for unique people. Exact replays collapse. The first display in the
  window anchors the observation. The next display or 30 minutes ends it, whichever is earlier.
- `mature` requires the entire 30 minutes to have elapsed, even after an early dismissal.
  Divide `editors`, budget `transactions`, `dismissed` and `completed` by `mature` for
  per-exposure rates. Each counts identities once. The columns can overlap.
  Budget viewers can inspect transactions only. The ledger column is inapplicable to goals.
- Divide `completed` by `editors` for the share after opening the editor. Leave rates
  undefined for zero denominators. A click may tie its impression. Completion must follow
  the editor strictly and precede dismissal and the end of observation. A ledger click
  alone never qualifies. A later dismissal can coexist with an earlier budget save.

Without identifiers for plans, households or visits, the query cannot separate concurrent
tabs, same-time displays or multiple devices on one surface. It deliberately omits later
displays and successes outside the first window. Report aggregates only.

## Synthetic check

Run `node --test docs/analytics/planning-outcomes.test.mjs` with Node 26. The tests execute
the query in memory with SQLite, flatten properties and substitute the project filter,
clock and interval units. They check ordering, repeats, maturity, filtering and cross-funnel
isolation. They do not validate hosted SQL execution or delivery. Mobile tests exercise
the Goals scroll view's handled keyboard taps, cancellation, re-opening and confirmation.
For physical keyboard and first-tap checks use the [iOS review steps](../../.atlas/SETUP.md).
