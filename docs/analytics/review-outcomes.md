# Review outcomes

[Review outcomes SQL](review-outcomes.sql) counts observable offers on web and mobile over
the last 90 days. Use the project's **Filter out internal and test users** switch and clear
other property filters. The native filter placeholder alone excludes nobody. The query
requires production WonderMoney tags and returns only aggregate counts by offer and client.

## Event contract

Both clients send the behavioural event `in_app_nudge_interacted` with just `nudge` and
`action` through the usual usage analytics boundary. No new service event or identity join.
The existing analytics switches, instance configuration and identity rules still apply.
Demo and unknown membership cannot qualify. Dates, filters, membership, amounts and review
details stay out of the event. The existing local display limits work with analytics off.

| Action | `weekly_review` | `monthly_review` |
|---|---|---|
| `shown` | The eligible, claimed Home offer first intersects the foreground viewport. Claiming the week alone does not count. | The eligible, undismissed Reports card first comes into view with amounts visible. A household viewer can qualify. |
| `clicked` | Review now requests the review inbox on web or the unreviewed ledger on mobile. | View monthly report requests the previous calendar month and preserves the other filters. |
| `dismissed` | Not now | Explicit dismissal of the card |
| `completed` | First successful response to marking one or more transactions reviewed from that link. Web categorization counts when it also marks reviewed. Mobile category-only changes do not. | The resulting cash flow becomes visible, unmasked and loaded, with the exact requested month, time zone, filters, currency, activity and complete conversions. |

A foreground press can prove visibility before layout or intersection arrives. Scrolls and
rerenders do not repeat impressions. The weekly limit is unchanged. For Reports, one offer
covers the same member, household, role and month on that screen across filter redraws.
Leaving the screen or losing eligibility can start a new display. Exposure is a viewport
observation, with no dwell or attention guarantee. A device without a visibility signal
can miss a view. Masking leaves the amount-free weekly action available.

A weekly click must reach the linked route in the same window within 30 seconds. A failed
save can be retried there. An empty selection, failed or cancelled write, duplicate response,
ordinary inbox visit or `return_review` cannot earn weekly credit. A weekly completion
measures client-observed success, without proving a unique database change or a cleared inbox.
A monthly click can reach an already-loaded matching report. Loading, placeholders and
refreshes wait. Errors, invalid results and filter changes cancel credit. Choosing the month
directly, following an email or opening Reports alone cannot complete this offer. The card's
only goal is viewing cash flow. There is no separate confirmation or save. This measure
cannot establish reading, export or a later financial decision.

Both paths keep attribution in memory for less than 15 minutes after the click. Leaving the
linked flow, backgrounding, account or household changes and observed role changes end it.
Cold starts and warm returns start without a pending click. Checks depend on the membership
and access information available to the client.

## Reading the counts

- `observed_people` counts distinct observed identities per row. `exposures` counts displays,
  including repeat displays. Neither represents everyone eligible to see an offer. Do not
  add people across rows. Usage opt-outs, unavailable analytics, anonymous starts, older
  clients and delivery loss limit coverage.
- `eligible_exposures` includes only displays at least 15 minutes old. Divide `clicks`,
  `dismissals` and `follow_through` by that denominator. Divide `follow_through` by
  `clicks` for success conditional on choosing the offer. Leave zero denominators undefined.
  Weekly follow-through is a save and monthly follow-through is a visit. Keep them separate.
- Each event belongs to the most recent display under the same identity, client and offer,
  within 15 minutes **from display**. A new display supersedes the last. Exact timestamp
  replays collapse. A press can share the display timestamp. The first click or dismissal
  wins, ties between them count as neither, and completion must be strictly later than the
  click and before any dismissal. Missing signals and slow actions can undercount. Without
  a visit identifier, concurrent tabs or devices and timestamp collisions can misattribute
  outcomes. These are observed associations, with no causal interpretation.

Run `node --test docs/analytics/review-outcomes.test.mjs` on Node 26. The synthetic SQLite
test runs the query with flattened fields, a simulated native exclusion and numeric
intervals. It checks ordering, repeat exposures, duplicate actions, cohort age, exclusion
and isolation. It cannot verify hosted SQL compatibility, project settings or delivery.
