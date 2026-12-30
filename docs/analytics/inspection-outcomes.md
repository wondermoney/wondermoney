# Read-only inspection outcomes

[inspection-outcomes.sql](inspection-outcomes.sql) counts distinct analytics identities per
review and surface over the last 90 days. Enable **Filter out internal and test users**
for the native project filter and clear other filters. Run only on the approved project.
Keep the results private. The query returns up to four aggregate rows. A person using
both clients or seeing both offers can appear in more than one row.

## What counts

The behavioural event is `in_app_nudge_interacted`, with only `nudge` and `action` in
addition to the existing transport tags. Read-only viewers qualify. The clients use the
existing analytics switches and service answer, which withholds identity for demos,
objections and servers without service analytics. Missing consent or identity can leave
gaps. Older releases have no signal.

| Action | `forecast_shortfall` | `recurring_change` |
|---|---|---|
| `shown` | Eligible warning actions enter view | Eligible change actions enter view |
| `clicked` | Request contributing payments | Request the matching series |
| `completed` | The requested list through the first negative day appears | The requested read-only series appears |
| `dismissed` | Hide the warning for this visit | Hide the change for this reader on the device |

Web checks intersection of the actual detail content. Mobile waits for the native sheet's
presentation callback. Both require a foreground request on the current review. A press
can establish visibility before the viewport callback. Repeated layout and focus changes
do not count as new displays. Closing the detail cancels pending attribution. Reopening
can record another request, with at most one completion per display. Hiding or removing
the offer, changing scope, losing focus or waiting 30 seconds invalidates the request.
The ordinary forecast preview, list navigation and Budgets queue decisions are separate.

## Denominators and limits

- `exposed` includes recent first observations in the window. `mature` includes only
  those with ten full minutes of follow-up. Use `inspections / mature` for the primary
  outcome, `requests / mature` and `dismissals / mature` for context, and
  `inspections / requests` for presentation after intent. Leave a zero denominator blank.
- Count each outcome once per person in that first display, stopping before a subsequent
  display or ten minutes, whichever comes first. Dismissal can follow inspection and
  stops later credit. Requests may coincide with the impression. Completion must follow
  a request strictly within 30 seconds. Identical event replays collapse.
- No review or session identifier is sent. Simultaneous tabs, lost events, timestamp ties
  and clock skew can misattribute or lose steps. A new mount can start a new display.
  Presentation cannot prove attention, reading every row, payment, resolution, savings
  or a causal effect. Missing completion has no known cause.

Run `node --test docs/analytics/inspection-outcomes.test.mjs` on Node 26. The synthetic
SQLite test runs the query with flattened properties, a fixed clock, millisecond intervals
and a stand-in for the project filter. Hosted SQL compatibility and filter configuration
require separate verification.
