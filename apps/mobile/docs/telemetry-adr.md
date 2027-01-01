# Mobile telemetry ADR: PostHog product analytics

**Status:** Approved (2026-08-12), as written, no edits. This unblocks the PostHog implementation
against exactly the allowlist below. It does not unblock the companion Sentry ADR
(`telemetry-adr-sentry.md`), which is a separate decision.

**Update (2026-08-14):** Decision 4's "local/staging-only" gate is superseded — `production` is
now an approved capture environment (`isAnalyticsCaptureApproved` in `analytics.ts`), per explicit
owner direction. The event/property allowlist below is unchanged and remains the actual guardrail;
only the environment gate widened. This means the App Privacy / Data Safety answers in
`secrets/store-compliance-answers.md` that declared "no diagnostics/usage data collected" are now
stale and must be corrected before the next store submission — PostHog is live in production.

**Record (2026-11-13), no change to the decision:** the `screen` enum of `feature_screen_viewed`
is the `featureScreens` list in `src/lib/telemetry/analytics.ts`, and
`src/features/navigation/screen-analytics.ts` maps each route pattern to one of its identifiers.
A new route gets a snake_case identifier named for the screen (`asset_edit`, never
`/assets/abc123/edit`); that adds a value to the approved property, not an event or a property.
`screen-analytics.test.tsx` walks `src/app` and fails when a route has no identifier, when an
identifier has no route, or when a dynamic segment reaches the payload. Identifiers added on this
date for screens that had none: `asset_edit`, `installment_plan_create`,
`installment_plan_detail`, `home_customize`, `bank_sync_history`, `pending_changes` and
`settings_rules`. Added on 2026-12-31: `assistant`, that the page was opened. Nothing about the chat itself is captured.
Added on 2026-12-31: `settings_tags`, that the page was opened. No tag's name or colour is captured.

**Record (2026-11-21), no change to the decision:** the allowlist now lives in the product
analytics event catalogue, `packages/shared/lib/analytics/catalogue.ts`
(`@wondermoney/shared/analytics`), shared with web and the API (epic #628); the generated list is
`docs/analytics-events.md`, and the catalogue's `README.md` has the rules each event must follow.
`AnalyticsCaptureArgs` in `src/lib/telemetry/analytics.ts` is derived from the catalogue's events
whose surfaces include `mobile`, so the table below and the 2026-11-13 record describe what the
catalogue holds today, and adding or changing a mobile event is a pull request that edits the
catalogue rather than this document. The `screen` list moved with it, to
`packages/shared/lib/analytics/feature-screens.ts`. This document keeps the reasoning.

**Record (2026-11-21, #624):** `first_account_created`, `bank_connection_completed` and
`bank_connection_failed` are now service events the API records, wherever the change happens, so
the app no longer sends them and they left its allowlist; the catalogue keeps the other six.
Builds already in the stores still send the three until they update; PostHog tells the two apart
by `$lib` (`posthog-node` for the server, `posthog-react-native` for the app).

**Record (2026-11-22, #625):** `bank_connection_started` gained one property, `provider`
(`enable_banking` or `simplefin`), shared with web, so the bank connection funnel splits by
provider; still no institution. The app's screen identifiers are `mobileFeatureScreens`; web keeps
its own list beside it, with the same identifier for a screen both apps have.

**Record (2026-11-22, #626):** the app sends the import funnel web sends (`import_started`,
`import_mapped`, `import_reviewed`, `import_failed`, with the kind, the file format and the step
that failed) from its transaction and portfolio imports, and `bank_connection_abandoned`
when the person closes the bank's consent page before it returns to the app, the one bank step
only the app sees. SimpleFIN's `bank_connection_started` is sent with the token, as on web.
`sign_up_completed` and `sign_in_completed` are gone: the server records every signup and sign-in
(`signup`, `login`), so the catalogue keeps nine mobile events. `docs/analytics-events.md` lists
the old names and what replaced them.

**Record (2026-12-30, #2306)** The existing `in_app_nudge_interacted` records
`bank_setup_help` when actionable Enable Banking guidance enters view (`shown`) and on
deliberate recovery (`clicked`, with `choice` of `retry`, `existing_key`, `import` or `add`).
Only the next action within 30 minutes in the same local membership can count.
Opening the existing key form is the last observed step on that form. No input, error,
provider response, credential, account or household value is included. Automatic retries
send no click. Waiting key and empty account impressions also require viewport visibility,
screen focus and foreground. A distinct `bank_app_inactive_notice` records `shown` once
per visible inactive application notice when listing banks or starting a connection.
The guide and settings choices exist only on web. Mobile records no notice click.
The API remains responsible for outcomes.

**Record (2026-12-30, #2310)** The shared `in_app_nudge_interacted` catalogue adds
`page_tour` and an optional `feature` drawn from four existing screen labels for web tours.
Mobile sends neither. Mobile screen visits and authenticated activity keep their existing meanings.

**Record (2026-12-29, #2225)** The existing `in_app_nudge_interacted` event accepts
`first_spending`. A click opens the filtered review. The new `completed` action records the
client receiving a successful response to a confirmed category choice in that review.
No additional properties, financial details, identifiers or text are sent.

**Record (2026-12-30, #2308)** `in_app_nudge_interacted` accepts `budget_overrun`
and `goal_contribution` with the existing actions. Budget clicks distinguish `plan` and
`transactions` in the optional `choice` enum. Completion requires a successful response
to a changed plan or confirmed reservation through the review. No figures, scope,
identifiers, text or error details are sent.

**Record (2026-12-29, #2229)** The Budgets link uses `in_app_nudge_interacted` with
`recurring_review` and `shown`, `clicked`, `dismissed` or `completed`. Completion is the
client receiving success for a queue decision after this entry path. No outcome, series,
account, household, merchant, amount or count is included.

**Record (2026-12-30, #2309)** For `forecast_shortfall` and `recurring_change`,
`in_app_nudge_interacted` carries only `nudge` and `action`. A visible offer records
`shown`, a request `clicked`, presentation of its read-only detail `completed` and
explicit dismissal of the offer `dismissed`. The current request stays in memory for up
to 30 seconds. No account, series, payment, amount, date, content or identifier is sent.
Usage analytics and an enabled, identifiable account are required.

**Record (2026-12-29, #2230)** The Home catch-up uses `in_app_nudge_interacted` with
`return_review`. The `completed` action requires a successful transaction review after following
the offer. The local visit, scope, transaction details and review count stay out of analytics.

**Record (2026-12-30, #2307)** `in_app_nudge_interacted` accepts `weekly_review` and
`monthly_review`. Both use `shown` for a visible offer, `clicked` for its primary action and
`dismissed` for explicit dismissal. Weekly `completed` requires a successful mark as reviewed
from the linked ledger. Monthly `completed` means the matching, unmasked cash flow result
became visible. No scope, filters, dates, amounts, identifiers or other properties are added.
See [review outcomes](../../../docs/analytics/review-outcomes.md).

**Record (2026-12-29, #2188)** Import help uses `in_app_nudge_interacted` with
`import_guidance` and a fixed action when shown or opened. The support address, message,
file information, import identifier and errors stay out of analytics.

**Record (2026-11-23, #647):** the bank statement import screen is gone: it called API routes that
never existed. A failed sync's "Import a statement" opens the transaction import, which sends the
import funnel above, and the `bank_statement_import` screen identifier is retired.

**Record (2026-11-29, #784), maintainer decision on 2026-11-29: on by default, the person can
turn it off (the analytics objection in settings):** user-level identification, on decision 3's
terms: the account's distinct id alone (the API's external id, the same id the
server's service events carry), never an email, a name or person properties. The app reads it
from `GET /v1/user/me/service-analytics` (`distinctId`), which gives none after the person
objects to service analytics and none for the demo account, and identifies with it while signed
in (`src/features/preferences/use-telemetry-preferences.ts` since #808); it resets on sign-out and on an
objection. `analytics.ts` exposes it as one call, `setIdentity`, which takes nothing but a
canonical UUID. The client now uses `personProfiles: 'identified_only'` and `persistence:
'memory'`, so no identity outlives the process. The event and property allowlist is unchanged.

**Record (2026-11-29, #808), maintainer decision on 2026-11-29: analytics and crash reports on by
default, with switches to turn them off:** Settings › Privacy (a new section,
`src/features/preferences/privacy-screen.tsx`) has two switches, both on by default: **Usage
analytics** and **Crash reports**. Usage analytics is the account's analytics objection
(`enabled` on `/v1/user/me/service-analytics`), now covering the app's usage events, anonymous or
identified, as well as the server's service events; off stops every capture, resets the identity
and opts the PostHog client out (`setAnalyticsEnabled` in `analytics.ts`). The switches are saved
on the account (`crashReportsEnabled` for crash reports, `telemetry-adr-sentry.md`) and copied to
the device (`src/lib/telemetry/telemetry-preference.ts`: SecureStore keys `wondermoney.analytics`
and `wondermoney.crash-reports`, `on` or `off`, unset meaning on). The root layout reads the
device's copy before anything else, so a launch with analytics off never constructs a PostHog
client; once signed in, the account's choice wins when the server answers and replaces the
device's copy, which also applies after signing out. The event and property allowlist is
unchanged; the `screen` list gains `settings_privacy`.

**Record (2026-11-30, #737):** the app sends the Enable Banking key setup funnel web sends,
`bank_key_setup_started` (where the bank picker was opened from) and `bank_key_setup_step_viewed`
(the step's stable id), once per opening and step, so the funnel covers people who set the key up
on their phone. A household viewer's read-only notice sends nothing. The API's own key setup
events gain `platform`, so the funnel splits web from mobile.

**Record (2026-11-30, #785):** every event the app sends carries three fixed properties, the same
on every WonderMoney surface (`@wondermoney/shared/analytics`, `super-properties.ts`): `app`
(`wondermoney`), `surface` (`mobile`) and `environment` (the build's `production` or `staging`,
and `development` for a `local` build). They are added in `createAnalytics`
(`mobileAnalyticsSuperProperties`), so a call site still names only its event's catalogue
properties, and also registered on the PostHog client (`posthog-analytics-client.ts`, again after
each `reset()`), so the SDK's own `$identify` carries them too. That is the one use of `register`:
these three fixed values, never anything about the person. Nothing is sent while analytics is off.
They let the shared PostHog project tell this app's events, and staging's, from any other sender's.

**Record (2026-12-09, statement diagnostics):** `import_failed` gains optional `phase`
(`presign`, `file_put`, `import_start`) and `reason` (`verification_required`, `size_limit`,
`allowance_exhausted`, `rate_limited`, `storage`, `network`, `unknown`), shared with web. The
statement import producer preserves its legacy `step` and sends only these classifications,
using `unknown` when the error gives no safe evidence. File names, bytes, URLs, financial data,
raw messages/codes and identifiers never enter these properties. Existing cancellation,
error/retry behavior and the Usage analytics gate stay in place. Older installed versions and
other import producers omit the optional fields; absence is not evidence of a particular cause.

**Record (2026-12-29, #2226)** The optional behavioural event `budget_suggestions_completed`
has no properties. It measures finishing setup with spending suggestions, a choice the API
cannot distinguish from ordinary category edits. Mobile sends it once all selected changes are
confirmed. Web sends it on Finish after a successful application. The existing server events
still measure creation. Viewing, cancelling and failed attempts send no completion.

**Record (2026-12-21, #1640), maintainer decision in the issue:** the app sends
`onboarding_goals_selected`, shared with web, when the person's onboarding goals ("What do you
want to improve first?") are saved on their account: chosen on the signed-in goals step, or the
answer the signed-out intro kept on the phone, uploaded once after sign-in while the account holds
none. Its one property, `goals`, is a list of at most two goal ids from the shared list
(`@wondermoney/shared/onboarding-goals`), never anything else. The same list is set as the person
property `onboarding_goals`, the first person property this app sets: the catalogue declares it on
that event (`personProperties`), `analytics.ts` copies it from the event's checked properties and
sets it only on a person identified by their account distinct id at that moment; one captured
while anonymous sets nothing and is never kept for a later identity, which could be another
person's. The upload after sign-in waits for the account's analytics answer, so it is identified
by then. Nothing else is set on the person, and nothing is sent while analytics is off.

**Record (2026-12-23, #1698):** the `reason` list on `import_failed`, shared with web, grows so
that a stopped import can say why: the file (`unsupported_file`, `unreadable`, `empty_file`,
`columns_not_found`, `too_many_columns`, `too_many_rows`, `too_many_pages`,
`mixed_number_formats`, `extraction_failed`), its content (`invalid_mapping`,
`unsupported_assets`, `duplicates_only`, `rows_rejected`), and the person's session or the server
(`access_denied`, `feature_disabled`, `session_expired`, `conflict`, `server_error`, `timeout`).
The seven earlier values, `phase` and `step` are unchanged. Each is a fixed classification taken
from an error's type or code: no file name, header, cell value, amount, description, raw message
or identifier. An installed version sends only the reasons it was built with. The server's own `import_committed` gains the failed rows as a range and one fixed
failure class; the app does not send it.

The app now sends one `import_failed` for every way a transaction or portfolio import can stop,
with the step that failed and one of those reasons; `unknown` only when the cause is unknown.
Cancelling, columns the person still has to pick and a new try at matching them send nothing, and
the same stop met again by polling or trying again is sent once. `import_mapped` is sent once per
import when the review finds the file read, no longer when it is staged. So that an import resumed
after a restart does not send it twice, the unfinished import kept on the device notes whether it
was sent; that note stays on the device. No new event, property or identifier.

**Record (2026-12-28, #2089):** the app sends `rating_prompt_requested`, with no properties, when it
asks the phone's system for its own store rating prompt, at most once per app version. It says only
that the app asked: neither store tells an app whether the prompt showed or what the person did, and
the app does not guess. What the rule reads stays on the device and is in no event: how many days the
app was opened (counted up to three), the last of them, whether an import brought data, and the
version and day of the last request (`src/lib/rating/rating-record.ts`). Nothing is sent while
analytics is off; the prompt itself does not depend on analytics.

**Record (2026-12-28, #2080):** the app sends `example_data_opened`, the event web sends, when
someone presses "Look around with example data", with `source` (`first_run` or `home`) and nothing
about what they looked at. The example's route has no screen identifier on purpose, so looking at
the made-up household records no `feature_screen_viewed`; `screen-analytics.test.tsx` names it as
the one exception.

**Record (2026-12-29, #2228)** With usage analytics enabled, discarding a selected portfolio
file before confirmation sends `import_cancelled` once with `kind` and `format` only. Closing the
picker without choosing a file sends nothing. Checking the same preview again keeps the existing
import. Completion remains the server’s `import_committed` event.

**Record (2026-12-30, #2249)** With usage analytics enabled, empty Home sends
`first_account_choices_viewed` with `choices` (up to three distinct values from `manual`,
`import`, `bank`) and `first_account_choice_selected` with `choice` (one of those values).
Both carry `presentation` (`suggested` or `list`). Only visible offers to confirmed writers
outside the demo qualify. The goal picker sends neither event. Navigation targets,
parameters, account details and identifiers stay out of both events. These events set no
person properties. The server still records account creation and data arriving.

## Why this exists

Earlier mobile tickets, and this document's own companion Sentry work, all cite the same
blocker: mobile has never had an approved answer to "what may we send to a third-party analytics
vendor." Every mobile ticket's "Analytics/error tracking" section has independently arrived at
the same instinct — allowlisted events only, no identifiers, no amounts, no free text — but
nothing has written that down as an actual, checkable rule until now.

## Web is not a safe template to copy

The PostHog work's own scope note said to match "web's existing PostHog usage where equivalent." Having
now read web's actual `posthog.capture(...)` call sites, that instruction needs a correction
before anyone implements against it:

- `app/[locale]/(no-layout)/auth/finish/page.tsx`: `posthog.identify(data.user.id, { email:
  data.user.email })` — sends a real email address as an identify trait.
- `components/account/AccountDeleteModal.tsx`, `BudgetDeleteModal.tsx`: `{ accountKey }` /
  `{ budgetKey }` — raw resource identifiers in event properties.
- `components/user/NordigenAccountUnsyncModal.tsx`: `{ requisitionKey: requisitionData.id }` —
  a bank-connection identifier.
- `components/account/AccountTransactionAddModal.tsx`, `PortfolioTransactionAddModal.tsx`:
  `posthog.capture("account_transaction_add", { data })` — the entire submitted transaction
  object, which can include amount, description, category, and date.

None of that is acceptable for mobile. Every mobile ticket written so far already says so
("no portfolio/asset/user identifiers, holdings, amounts or uploaded content"; "no
profile values, email, tenant IDs or support content"). This ADR makes that the actual
rule rather than a recurring aspiration, and mobile's event *names* may mirror web's for
comparability, but event *properties* never do by default — each property needs its own
justification below, not an inherited one.

## Decision

1. **Event names come from an explicit allowlist** (below). Adding an event means editing this
   document and getting it re-approved, not adding a `posthog.capture(...)` call and moving on.
2. **Properties are opt-in per event, not free-form.** Every property on every allowlisted event
   is enumerated below. No event may carry an arbitrary object, a raw database ID, an email, a
   name, an amount, a balance, a free-text field, or anything that round-trips to a specific
   account/portfolio/transaction/institution.
3. **No `identify()` call carries PII.** If user-level identification is needed at all (e.g. to
   dedupe a funnel across sessions), it uses the Supabase user ID alone — never email, never a
   display name — and needs its own sign-off line item below (currently: not approved; propose
   it explicitly if a real use case shows up).
4. **Local/staging-only until this ships to real users**, mirroring the existing gate pattern in
   `link-policy.ts` (`info.environment !== 'local' && info.environment !== 'staging'` — the
   approved support-mail channel did this when the record was written, and has accepted store
   builds since #2728; the PostHog client should too, at minimum
   during initial rollout, so nothing reaches production analytics before this ADR's assumptions
   have been checked against real event volume).
5. **A scrub check is part of "done," not implied by this list.** The PostHog work's acceptance
   criteria already require a captured test event to be manually verified in the PostHog dashboard
   before it is done — this ADR doesn't relax that.

## Proposed initial event allowlist

Starting point, deliberately narrow — behavioral/funnel signal only, nothing that identifies a
person or their money. Strike, edit, or add rows before approving:

| Event | Properties | Rationale |
|---|---|---|
| `sign_up_completed` | `provider: 'email' \| 'apple' \| 'google'` | Funnel/channel-mix signal, no identity |
| `sign_in_completed` | `provider: 'email' \| 'apple' \| 'google'` | Same |
| `onboarding_completed` | none | Activation funnel |
| `first_account_created` | `method: 'manual' \| 'bank_connection'` | Activation funnel, no account data |
| `bank_connection_started` | none | Funnel step |
| `bank_connection_completed` | none | Funnel step — deliberately no institution name; propose adding it separately if there's a real product need, since it's a weaker identifier but still not zero-risk |
| `bank_connection_failed` | none | Funnel step, no error text (matches "no secrets in logs") |
| `feedback_submitted` | `category: 'bug' \| 'feature_request' \| 'other'` | Matches the gap `link-policy.ts` already documents; message text stays in the existing mailto channel, never PostHog |
| `feature_screen_viewed` | `screen: <enum of route names>` | Generic engagement signal, equivalent to web's `$pageview`; `screen` is a closed enum of route identifiers, never a raw path with IDs in it (e.g. `portfolio_detail`, not `/portfolio/abc123`) |

Explicitly **not** proposed in this first pass, pending a real product justification if wanted
later: anything under accounts/portfolios/transactions/budgets/goals/recurring/reports/markets
beyond the generic `feature_screen_viewed` above, and anything from Settings beyond what's listed.

## Consequences

- Mobile analytics will be sparser than web's for a while. That's the intended trade — a financial
  app expanding into stricter-privacy locales (this app ships PT-PT and ES) errs conservative
  first and widens deliberately, not the reverse.
- Product/growth questions that need account- or transaction-level signal are out of reach until
  someone proposes a specific, minimal property for a specific event and it goes through this same
  approval path — not solved by loosening the general rule.
- Web's existing PII-carrying events are unaffected by this document; it governs mobile only. If
  this is read as a reason to also tighten web's PostHog usage, that's a separate, explicit
  decision for whoever owns that repo, not something this ADR does by implication.

## Approval

- [x] Reviewed and approved as-is
- Approved by: the maintainer (chat-session record)  Date: 2026-08-12
- Edits made before approval: none

**Record (2026-12-31, #2089).** The production Android app on the default server reads the Google
Play install referrer for a sign-up, and only when usage analytics is on on the device and
`POST /v1/auth/callback` has answered that the account is new (`askBeforeCreating`). The app accepts
only a known website page and store link position, and sends just the page ID with the request that
creates the account, whose server-side `signup` event may then include it as `landing_source`. The
referrer stays in memory. A SecureStore flag (`wondermoney.play-source-used`), set once the account
exists, keeps later accounts on the install from asking. See `docs/landing-attribution.md` at the
repository root.
