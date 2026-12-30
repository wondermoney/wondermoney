# First account and bank setup outcomes

Use these standalone aggregates alongside [activation reporting](activation-reporting.md).
Each answers a different question. No event joins to a financial account, household,
certificate or sync incident. Never export person-level results to bridge them.

## Event reports

For each PostHog SQL insight enable **Filter out internal and test users**, keep
`{filters.native(null)}` and clear other filters. Use only after the relevant client and
server releases. Both queries require production WonderMoney tags. They take the first
observed anchor across available history, retain anchors in the last 90 days through
now, and count outcomes only for anchors at least 168 hours old. Follow-up ends strictly
before anchor + 168 hours. Repeats never extend it. Equal timestamps cannot establish
order, so a press in the same timestamp as its impression can be lost. Identical event
times and selected fields collapse before counting.

Counts are distinct analytics identities per row. Rows overlap. Use `eligible` as the
denominator for each mature outcome unless a narrower denominator is specified below.
Subtract it from `exposed` or `observed` for pending windows. Leave rates undefined at
zero denominator. Client usage preferences, service objections, anonymous sessions,
delivery lag, clock skew and older versions can break a sequence. An anonymous view
can contribute exposure without a match to a service event. Compare like versions and
allow late delivery before comparing periods. These are associations, never causal lift.

### [Empty Home](setup-outcomes-home.sql)

One row per web/mobile surface, suggested/list presentation and offered path. Each
`first_account_choices_viewed` contributes only the choices actually available. A
`first_account_choice_selected` must match that surface, presentation and path after
the view. Home can offer bank without implying a particular provider. Links opening
setup, onboarding and the waiting key alternative are separate. A person already past
`first_account_created` at exposure is excluded. A press at or after creation cannot
earn credit. The report cannot disambiguate overlapping visits or several routes tried.

- Compare `selected / eligible`, with repeat viewers and repeat selectors alongside.
- Compare `created / selected` and the three server methods per selection. An import
  choice often creates a manual account before the person picks a file. Cancellation
  can leave just the account. Service platform may differ from the selection surface.
- Divide `saved_manual` and `imported` by `created` separately. These require a subsequent
  `first_manual_transaction_created` or `import_committed` for transactions, including
  partial commits with rows. They can overlap. A preview, duplicate-only import and
  opening balance provide neither signal.
- `linked / selected` measures a later completed connection. A full sync must follow
  **both** account creation and linking for `synced_after_link_and_account / created`.
  Enable Banking can create accounts during the callback before completion is recorded.
  SimpleFIN claims a token on submission, then creates accounts during sync. A full
  sync can bring zero transactions. Use the PostgreSQL counts below for activation.

### [Recovery](setup-outcomes-recovery.sql)

One row per anchor and surface. The same person may contribute to several independent
cohorts. Service anchors use the server surface. Client anchors split by the surface of
the impression. Service outcomes may follow on another device.

| Anchor | Interpretation |
|---|---|
| `manual_key_failure` | `bank_key_activation_failed` with `automatic=false` and reason `credential_refused` or `application_not_found`. Compare `shown_help / eligible` and `activated_after_help / shown_help`. Automatic success can precede any guidance. Missing automatic flags stay out. |
| `bank_setup_help` | First visible actionable explanation after retries stop, including cancellation. Compare `clicked` and `retried_manually` per eligible viewer, then `activated_after_retry / retried_manually`. A valid user retry can itself start automatic checks. `bank_key_activated` includes generated and pasted keys and cannot identify which check succeeded. |
| `bank_app_inactive_notice` | Enable Banking reports an inactive application when listing banks or starting a connection. Use `chose_guide / eligible` and `chose_settings / eligible` on web only. Onboarding omits settings, so its availability is unknown in the combined denominator. Mobile supplies instructions only. Compare `started / eligible` and `linked / eligible` on each surface for a later Enable Banking start or link. Both are proxies. A new application can replace the old one and reactivation at the provider is unobservable. |
| `waiting_bank_key_card` | Continue or import per eligible viewer. An automatic handoff link is neither. See [the handoff report](bank-key-handoff.md) for email requests. |
| `empty_account_actions` | Add, import or connect per eligible viewer. Connecting adds a separate account. `write_after_click / clicked` is later manual or import evidence only. |
| `simplefin_failure`, `enable_banking_failure` | `bank_connection_failed` before or during linking, including a start refusal or no accounts shared. Compare `started` and `linked` per eligible identity and `linked_after_start / started` for another observed same-provider attempt. Closing mobile bank consent can still lead to a completed link. |
| `initial_sync_failure` | Final failed/partial `account_add_sync_failed` only. Non-final attempts remain in [sync diagnostics](bank-sync-incidents.sql). `later_full_sync / eligible` includes unrelated subsequent syncs. Use PostgreSQL for same-incident recovery. |

For the three key cohorts, replacement or recorded lapse stops follow-up. Key progression
uses `key_activated / eligible`, `linked_after_key / key_activated` and
`synced_after_key_and_link / linked_after_key`. For provider cohorts use
`initial_after_link / linked` and `refresh_after_link / linked` separately. The former
uses final `bank_sync_completed` on `initial-add`, the latter final
`account_sync_succeeded` on `scheduled-refresh`, both with `result=full_success`.
A later attempt may finish after a terminal failure. Sync events lack a provider and
connection identifier. Even a matching provider on a later link cannot establish that
the original account recovered. Ignore columns inapplicable to an anchor.

The four client offers use `in_app_nudge_interacted` with `action=shown` or `clicked`.
Impressions require foreground viewport intersection. Rerenders and scrolling back do
not repeat a display. Earlier waiting and empty account events counted mounts. For
`bank_setup_help`, one response can produce one impression and the next deliberate
`choice` of `retry`, `existing_key` (open the form), `add` or `import`. Local validation,
credential contents, form completion, closing, and background retries send no help action.
Only the next action within 30 minutes can earn a help click. This requires a confirmed
Enable Banking capability and the same local person and household scope. Clients missing
that scope skip help and inactive notice measurement. No scope or timer value goes into events.
The report counts same-surface clicks after the impression, including attempts later
cancelled. Divide each `chose_*` count by eligible viewers. Multiple choices can
overlap. The query cannot verify attention or pair individual displays with clicks.

## [Owned first account and incident recovery](setup-outcomes-postgres.sql)

Operator-only read-only PostgreSQL. Supply UTC psql literals `cohort_start` (inclusive),
`cohort_end` (exclusive) and `as_of` as in the [signup report](activation-reporting.md#durable-signup-cohort-report).
Also bind `internal_emails` privately to the operator's `ANALYTICS_INTERNAL_EMAILS`
configuration (empty only when unconfigured). The query excludes those addresses,
test patterns, inactive, deleted, obfuscated, non-regular and objecting people. Keep
the list out of shell arguments, reports and Git. Two independent denominators follow.

- **Owners** enter at first retained owned account creation in an active regular
  household. Divide `booked_accounts` by `eligible_accounts` for a first retained
  BOOKED transaction on that exact account and tenant within 168 hours. Ignore young
  accounts even if they already have rows. Creation time breaks ties by account key,
  then transaction key for simultaneous rows. Opening balances are synthetic. Pending
  rows, other accounts, deleted rows and empty syncs cannot qualify. The clock uses
  insertion time, so a later booking of a pending row can revise history. The source
  split uses current file-import markers, the entered-by-hand index predicate and
  provider markers. Manual-like includes receipts and other unmarked writes. Matching,
  restoration and ownership changes can alter these classifications. Only the booked
  count and retained ownership are authoritative. For any owned account or portfolio
  and a signup clock, retain [activation-postgres.sql](activation-postgres.sql).
- **Incidents** enter at their first final initial-add failure or partial result in
  production, excluding an already successful incident. Divide `recovered_incidents`
  by `eligible_incidents` for a later full success on the same incident within 168
  hours. Attempt completion time governs even for out-of-order finishes. A new incident,
  provider reconnection or scheduled refresh cannot resolve this measure. An incident
  can cover several accounts, including accounts held by another household member.

Run `node --test docs/analytics/setup-outcomes*.test.mjs` with Node 26. The tests execute
the SQL against synthetic SQLite histories with local PostHog function equivalents and
in-memory PostgreSQL. They do not validate hosted parsing, filter configuration or delivery.
