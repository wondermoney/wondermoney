# Product analytics dashboard

The four questions of the analytics epic (#628), answered from the events in
[`docs/analytics-events.md`](../analytics-events.md). Each row below is one SQL insight in the
hosted PostHog project. All are on the **Product analytics** dashboard, except Landing attribution and
Signups by referrer class, which are on **Acquisition sources**:

| Insight | Question | Query |
|---|---|---|
| Activation | Of last 90 days' signups, how many saved a manual entry, added a portfolio transaction or committed an import with rows, ever and within 24h, and how many came back in week 2, activated or not; beside them onboarding, first account, budget or goal and first portfolio, by platform and website page | [`activation.sql`](activation.sql) |
| Weekly active users | People active each week, by client | [`weekly-active-users.sql`](weekly-active-users.sql) |
| Retention by signup week | Share of each signup week active in its 4th and 12th week | [`retention.sql`](retention.sql) |
| Bank connections per week | Started, abandoned, completed and failed connections per week and provider | [`bank-connections.sql`](bank-connections.sql) |
| Bank connection failures | Why connections fail, by provider and step | [`bank-connection-failures.sql`](bank-connection-failures.sql) |
| Bank key setup | Per week: Enable Banking key setup openings and the steps they reached, on web and mobile, then the people who created a certificate, activated it or let it lapse, the people who pasted a key of their own instead, and why activations failed, with the mobile app's share | [`bank-key-setup-funnel.sql`](bank-key-setup-funnel.sql) |
| Bank syncs per week | Syncs that succeeded, were retried, or ended partial or failed with no retry left | [`bank-sync-incidents.sql`](bank-sync-incidents.sql) |
| Bank sync incidents by cause | Why syncs end in an incident, by kind and code | [`bank-sync-failures.sql`](bank-sync-failures.sql) |
| Imports | Each import step and failure, by kind and format | [`imports.sql`](imports.sql) |
| Statement import failures by phase | Failed step, request phase and allowlisted reason, by surface, kind and format | [`import-failures.sql`](import-failures.sql) |
| Partial imports by cause | Imports that wrote only some of their rows, by format, main failure class and range of rows | [`import-partial.sql`](import-partial.sql) |
| Landing attribution | Per website tool or list: visits to signups and activations | [`landing-funnel.sql`](landing-funnel.sql) ([how it works](../landing-attribution.md)) |
| Signups by referrer class | Per kind of source a website visit came from (AI assistant, search, social, direct, other): visits to signups and activations | [`referrer-class.sql`](referrer-class.sql) ([how it works](../landing-attribution.md#signups-from-ai-assistants)) |
| Email campaigns | Per week and optional email: emails sent (`comms_email_sent`), app visits from its links (`email_link_opened` on web and mobile), and the share of recipients who followed a link later that week | [`email-campaigns.sql`](email-campaigns.sql) |

The separate [durable first-activation report](activation-reporting.md) uses the read-only
PostgreSQL query [`activation-postgres.sql`](activation-postgres.sql) for a signup cohort's
onboarding, first financial account and first actual transaction, with 24-hour age eligibility.
Use it to include bank syncs that brought booked transactions and to credit owners in shared
households. The Activation insight measures writes by the person. The two acquisition insights
use a separate milestone for `activations` (first budget or goal).

The standalone [discovery report](discovery-outcomes.md) follows web page tours and the AI
connections and mobile companion offers for seven days, separating visits from first observed
and repeat use in [discovery-outcomes.sql](discovery-outcomes.sql).

The standalone [bank key handoff report](bank-key-handoff.md) follows people from their first
accepted mobile request through a signed-in web open and key activation over seven days.
[`bank-key-handoff.sql`](bank-key-handoff.sql) is a read-only PostHog query outside the dashboard.

The dashboard is **Product analytics** in the hosted PostHog project:
<https://eu.posthog.com/project/3621/dashboard/1142647>. Its tiles are grouped by question.
**Acquisition sources** is at <https://eu.posthog.com/project/3621/dashboard/1162634>.

Two more dashboards in the same project are built with PostHog's own insight editor from
catalogue events, not from SQL here:

- **Growth and engagement** (<https://eu.posthog.com/project/3621/dashboard/1142761>): signups and
  sign-ins per week by method, daily active people by client, daily over monthly active people,
  and accounts, budgets and goals created per week. Service events only.
- **Onboarding and feature usage** (<https://eu.posthog.com/project/3621/dashboard/1142762>): the
  web signup form and its failures, onboarding steps reached and skipped, the most viewed
  screens, and feedback by category. Signed-in web events use the service-event identity once
  account consent and SDK readiness resolve; historical anonymous onboarding cannot be reliably
  joined back to signups ([details](activation-reporting.md)).
  Behavioural events only.

Dashboards prefixed `[ARCHIVED]` were built on event names from before the catalogue, or on
events WonderMoney never sent; they are kept for their history and nothing new lands in them.

## Reading it

- **Two kinds of event.** Service events (`signup`, `user_active`, `first_*_created`,
  `bank_connection_completed` and `_failed`, `import_committed`, the sync events, the
  Enable Banking key's `bank_key_certificate_created`, `bank_key_activation_failed`,
  `bank_key_activated`, `bank_key_setup_link_requested` and `bank_key_setup_abandoned`, and from #785 `account_deleted`,
  `household_invite_sent` and `_accepted`, `demo_session_started` and `ai_client_connected`
  and `_disconnected`) come from the
  server for every account on the hosted instance that has not objected, keyed by the account's
  random external id. Behavioural events (`*_started`, `import_mapped`, `import_reviewed`,
  `import_failed`, `bank_connection_abandoned`, `bank_key_setup_step_viewed`, `bank_key_setup_link_opened`,
  `email_link_opened`) come from the apps
  unless the person turned **Usage analytics** off (on by default since 2026-11-29, opt-in on the
  web before), identified with the same external id while they are signed in
  (`docs/landing-attribution.md`).
- **Counting steps.** The bank connection and import insights, and the key setup wizard's openings
  and steps, count each step per week; a behavioural step undercounts against a service step by
  roughly the share of people who turned analytics off in the browser while their account allows
  it, which is small now that both default on. Weeks before 2026-11-29 undercount far more on web.
- **Platform at signup** comes from the first `signup`. For older signups without it, the
  first `user_active` supplies an estimate, which can differ if someone changed devices.
- **Weeks start on Monday**, in the project's timezone; `user_active` is once per UTC day and
  client (from #785; before it, once per UTC day from whichever client came first, so the API
  almost never showed). Count people with `count(DISTINCT distinct_id)`, never events.
- **Test and team accounts.** Server events set the person property `internal` for test accounts and
  the team's own (`apps/api/src/config/internal-account.ts`). The project's test-user filter leaves
  them out through a cohort of `internal = true`: a cohort reads the person as they are now, so it
  also covers what the apps sent before the first server event. A SQL insight has no such filter
  of its own: every query here has `{filters.native(null)}` where it picks its events or people,
  and the insight needs **Filter out internal and test users** turned on. With it off, the
  placeholder filters nothing.
- **Tags.** From #785 every event carries `app` (`wondermoney`), `surface` (`landing`, `docs`,
  `web`, `mobile`, `server`) and `environment` (`production`, `staging`, `development`). Filter
  on `properties.app = 'wondermoney'` and `properties.environment = 'production'` instead of
  hosts; events from before #785 carry neither, so a window that reaches back before it keeps
  them with `coalesce(properties.environment, 'production') = 'production'`, which also keeps
  staging's older events.
- **Country** is the person property `country` (ISO 3166-1 alpha-2), set by every service event of
  an account created from #785 on, from its sign-up's address (DB-IP's offline database; the
  address is never kept). Older accounts have none; break down by `person.properties.country`.
- **Some tiles start empty.** `user_active` is recorded from 2026-11-22, so retention and the
  week-2 column fill in from then on (the queries show NULL rather than a false zero before it),
  and platform at signup is `unknown` for earlier signups. The bank connection and import events
  of #625 and #626, the key setup events of #698, and the mobile app's key setup events and the
  server's `platform` on them (#737), appear once those releases reach production.
- Events renamed by the catalogue are in the legacy tables at the end of
  `docs/analytics-events.md`, for an insight that reaches back before #625 and #626.
- **Statement diagnostics (December 2026 catalogue revision)** add optional `phase` and `reason`
  to `import_failed`; event names, counts and legacy `step` values stay compatible. Web statement
  and PDF imports and mobile statement imports distinguish `presign` (including PDF session
  creation), `file_put`, and `import_start`. PDF start failures still carry `step: upload`;
  non-PDF session-start failures still carry `step: read`. Older app versions and other producers
  omit these properties: the breakdown keeps them as `legacy_or_other` / `unavailable`, never
  retroactively attributes them. `unknown` means a new producer could not classify the failure.
  A rejected PUT is `storage` when its HTTP status is known; opaque native failures remain
  `unknown`, since they do not prove a network cause. API 5xx responses were `unknown` too until
  the release with #1698, and are `server_error` from it on.
  The new fields reach production only with the web deployment and installed mobile version;
  no historical backfill or new server events are implied. These opt-out-aware client counts
  measure failed attempts, not distinct imports or people; no session identifier is sent.
- **Why imports fail (#1698).** `import_committed` carries `failed_rows` (a range) and
  `failure_class` when `result` is `partial`: the breakdown is
  [`import-partial.sql`](import-partial.sql). Imports committed before the release that adds them
  have neither, shown as `unavailable`. An import stopped part way because its starter lost access
  to an account now counts as `partial` with `account_access`; before, it counted as `succeeded`
  when no row had failed.
- **Every stop has a reason (#1698).** From the web and mobile releases with #1698, each way an
  import can stop sends one `import_failed` with the step that failed and a `reason`, portfolio
  imports included; `unknown` means the cause is not known. An API older than #1698 (a self-hosted
  server behind its apps) refuses every unreadable file with a plain `bad_request`, so its failed
  previews are `unknown` too, not `unreadable`. The same stop is sent once until
  something goes through, so failures are lower for the same trouble than before. `import_mapped`
  moved too: a statement import sends it once the file has been read, not when it is handed over,
  so `mapped` drops by the files that cannot be read. Compare across that release with care; an
  installed app keeps the old meaning until it is updated.
- **Failures the apps never see** are in the API and worker logs, not PostHog, as fixed fields:
  `Import file could not be read` (`format`, `failureClass`, one of the `import_failed` reasons),
  `Import commit did not write every row` (`format`, `failureClass`, `failedRows`, `outcome`), and
  `Uncommitted imports deleted`, one line per `format` and last `status` with a `count`, written
  by the daily sweep of expired imports and, for portfolio imports, the daily retention purge.

- **Visits from emails (#1899, #2184).** Every app link of an optional email carries
  `utm_source=wondermoney`, `utm_medium=email` and the email's name as `utm_campaign`
  (`packages/react-email/src/campaign-url.ts`); account and security emails, and the footer's
  links, carry none. The API records every provider-accepted optional email send as the service
  event `comms_email_sent` (`campaign`, `category`, `locale`), and both the web and mobile apps
  count a visit once as `email_link_opened` (on web, removing the UTM parameters from the address;
  a signed-out person's campaign waits in the sign-in page's `next` so the visit counts when they
  reach the page). From the same release PostHog no longer adds the address's `utm_*` parameters to
  every web app event. Emails sent before #1899 name other sources and are not counted; sends before
  #2184 have no `comms_email_sent` rows. The weekly rate counts distinct recipients with a later
  opening under the same identity and campaign that week. Visits after the week ends and anonymous
  visits still count as visits. They cannot raise that week's rate.

## Changing it

Edit the query here first, in a pull request, then paste it into the insight's SQL in PostHog.
Keep `{filters.native(null)}` in it, and check that **Filter out internal and test users** is on.
Each query sets its own date window, so the dashboard's date picker does not change it. Keep a
`LIMIT` above the rows the query can return: PostHog shows only the first 100 rows without one.
A query names only events and properties in the catalogue; a new question that needs an event
the catalogue lacks starts with a catalogue change (`packages/shared/lib/analytics/README.md`).
