# First answer and Weekly review

Preview for web, iOS and Android · Updated on `develop` at `6a6789954`

[OpenPencil design](../research/gamification/first-week.fig) · [Interactive walkthrough](../research/gamification/first-week.html) · [Research and baseline](../research/wondermoney-gamification.md)

**A person who chooses spending finishes setup by seeing where their money went.** After a full week of new activity, Home offers one short review. Progress belongs to the person in the current household. A reminder belongs to a phone they choose.

Ship this in three independently releasable phases. Start with the spending goal. Keep budgets, portfolios and every other goal available. The first release is useful on its own, with no scheduler or notification permission.

| Phase | What someone can do on any client | Ready to ship when |
| --- | --- | --- |
| 1 · First answer | See credit for existing data, open a real breakdown, inspect a category and clear setup. | Import on web, see the answer on a phone, finish on web. A second member sees their own progress. |
| 2 · Weekly review | Read the last full week, finish or skip, see a comparison and revisit history. | Two simultaneous finishes count once. Missing a week leaves the earlier count intact. |
| 3 · Reminders | Manage the weekly habit on either client. A phone can opt into a private reminder. | Finishing on web suppresses an unsent push. An alert delivered earlier opens the completed summary. |

**Proposed pilot defaults.** Use posted spending from all visible accounts, a 14-day pause and the same Lisbon calendar on every device. Send a reminder at 09:00 on Monday only on phones that opted in. Validate the timing with people outside Portugal before expanding the pilot.

The [Atlas baseline](../research/wondermoney-gamification.md#what-the-atlas-walkthrough-showed) was captured at `2be2b3c1c`. The current branch adds goal-specific signup, a Transactions insight, a return prompt and a weekly Home check-in. The prototype simulates two devices in one browser tab. The acceptance test below requires independent clients connected to the same API.

## Try the Phase 1 preview

Apply the API migration before starting the updated clients. In a regular household, sign in as a writable member. Any saved goals will do, and setup may be finished or hidden. Enable **Preview features** under **Settings → Appearance**. Keep the Home member filter on **Everyone** and show amounts.

1. Add an account. A balance on its own earns one step. Add or import a posted payment and wait for sync to finish.
2. Select **See my spending** on Home. The third step appears after the breakdown renders. For a statement more than a year old, select its full month in Reports and scroll to Spending by category.
3. Open Home on another device with the same membership. Inspect a category and select **Done**. Refocus the first device or wait for its next foreground refresh, normally within 30 seconds.
4. To check **Later**, use a second unfinished membership. Resume from Home or hide the card under Preview features. A household partner's progress stays independent.

The [Atlas journey](../.atlas/SETUP.md#first-spending-answer) covers the invitation, answer and payment list. The local handoff used seeded payments and the progress API with simulated sign-in. A full signed-in statement import remains a release check.

## Try the Phase 2 preview

1. Use the same membership. The next Monday starts the first eligible week in Lisbon time. Include a posted payment that week. For example, an answer on Sunday 28 December 2025 opens a review on Monday 5 January 2026 for 29 December through 4 January.
2. On Home, choose **Review my week**. Go back without finishing. Skip the week, then reopen it. The count stays the same throughout.
3. Open the same review on two devices. Finish on one. On the other, return to Home or leave the review open for its next foreground refresh. Both devices should show the same count and the transaction inbox should be unchanged.
4. On the following Monday, check the comparison against the previous week. Open **Reports** to revisit reviewed and skipped weeks. Corrections can change historical amounts without changing completion counts.

The [weekly Atlas journey](../.atlas/SETUP.md#weekly-spending-summary) uses the January example. The local web and iOS handoff used the same seeded membership with simulated sign-in. Phone reminders are available separately in the Phase 3 preview.

## Try the Phase 3 preview

On a supported phone, finish a weekly review or return to its completed card after finishing on web. Choose **Get weekly reminders** to request permission and register this phone, or **Not now** to dismiss the offer. A declined or unavailable permission leaves reminders off. Open **Settings → Appearance → Preview features** to change your choice later. Either client can turn off reminders. Only a phone can enable them.

The scheduler runs at 09:00 Lisbon time each Monday. The sender checks for a new eligible week, a live session and an active registration. Finishing, skipping or disabling on another device before dispatch suppresses the reminder. If Expo already accepted it, the notification may still arrive. Tapping it opens the current review without undoing a decision. A reminder for an old week or a different household returns Home.

The [Atlas reminder fixtures](../.atlas/SETUP.md#weekly-reminder) cover the initial choice and its confirmation on iOS and Android, plus the active and inactive settings on both phone platforms, desktop web and phone web. These captures use the production controls with simulated registration and permission. The API tests use synthetic sessions and a stub Expo sender.

Before rollout, use a physical test phone with a test account. Decline the prompt, allow notifications in phone settings, return and choose **Get weekly reminders** again. Confirm the lock screen shows only “Your weekly review is ready.” in English. Finish that week on web, then open the delivered alert with the app closed. The phone should show the completed summary and the same count. For a second week, finish before dispatch and check that no push is sent. Check the email preference after each step.

## What the design means in the app

Use the four OpenPencil pages as a single acceptance test. Set a test clock and reuse the fictional Everyday account across clients. These figures are fixture data.

| Page and date | Action | Expected result |
| --- | --- | --- |
| 01 The handoff · Sun 28 Dec 2025 | Start with €1,696 and 18 posted payments. Select **See my spending** on web. | Balance €1,280. The card goes from 2 of 3 to 3 of 3 when the 1–28 Dec report appears. Groceries €184, dining out €132 and transport €100 total €416. |
| 01 The handoff · same day | Open **See groceries** on the phone, then **Done**. | Seven payments reconcile to €96 at Market Hall, €55 at Corner Shop and €33 at Bakery. The setup prompt clears on both devices. Reports remains available. |
| 02 First review · Mon 5 Jan 2026 | Read 29 Dec–4 Jan. Back out, reopen, then **Finish review**. | €39 + €23 + €20 = €82. Reading leaves the review open. Finishing gives one January review. Only now may mobile offer reminders. |
| 03 Second Monday · Mon 12 Jan | Receive a phone reminder for 5–11 Jan. Finish on web, then tap the alert. | €43 + €27 + €24 = €94. “€12 more than 29 Dec–4 Jan.” The phone shows the summary with two reviews completed. |
| 04 A week off · Mon 19 Jan | **Skip this week** for 12–18 Jan (€66). | Two completed weeks and one neutral gap. **Reopen this week** is available. There is no catch-up requirement. |

## Phase 1 · First answer

### 1A. Protect the current journey and settle the numbers

Start with a failing web regression test. In the [original walkthrough](../research/wondermoney-gamification.md#what-the-atlas-walkthrough-showed), the spending-only fixture returned a category report but the desktop Reports page failed with no income. Reproduce on the current checkout. Inspect [Sankey rendering](../apps/web/components/reports/reports/SankeyReport.tsx) and [layout](../apps/web/components/reports/sankey/sankey-layout.ts) before assigning a cause. Cover expenses only, income only, empty and mixed histories. The new card must render its category view independently of other charts.

Build one API projection on [spending by category](../apps/api/src/services/reports/spendingByCategory.service.ts) and its [filters](../apps/api/src/services/reports/report-filters.ts). Use it for both phases and the reminder eligibility check. Share a bounded eligibility query with Home. Fetch merchant details only on demand.

| Decision for the first release | Implementation and test |
| --- | --- |
| Whose spending | Use the signed-in member’s [visible accounts](../apps/api/src/services/account/account-access.ts) in the active household. Name the account when there is one, otherwise say “All visible accounts”. Hide this household-wide prompt while a Home member filter is active. Check private, shared, revoked and viewer access. |
| Which dates | Start with the current month through today in Lisbon. If empty, use the most recent populated month within the previous 12 months and label its dates. For older imports, offer a date picker in Reports and accept the populated period selected there. Save the selected range when viewed so another device can reopen it after month-end. |
| Which payments | Require at least one posted spending payment with positive spending. Exclude opening balances, pending items, transfers, hidden rows and non-spending allocations. Keep the report’s split, loan interest, fee, rounding and transaction-date currency rules. A manual payment, import and bank sync qualify equally. |
| How many | Count distinct contributing transaction keys for the headline and within each category. A split can contribute to two bars and still be one payment. The existing row count counts split lines. Use the report total before presentation rounding. |
| What the person sees | Show dates, scope, currency, total and ranked categories. Group overflow into an expandable remainder. Use neutral copy for ties. Label uncategorized spending and offer the existing categorization path. One payment needs no ranking claim. |
| Can they verify it | Reuse `listFiltersForReport` with `direction=out` and the matching category on [the transaction list](../apps/api/src/services/reports/report-filters.ts). Display each contributing portion of a split or repayment. Test that the displayed portions reconcile, including uncategorized and foreign-currency rows. |
| Incomplete data | Check import and bank sync separately from rate completeness. Show progress or recovery for an unfinished source, explain missing conversions and offer retry. Withhold the milestone, comparisons and reminders until the relevant period is usable. Treat an unavailable total as unknown. |

### 1B. Add shared rules and personal progress

Keep [firstAction and startingPoints](../packages/shared/lib/onboarding-goals/index.ts) in charge of signup. Spending can already start with an import or a manual account. Preserve the order of earlier multi-goal selections. Offer First answer to every writable member with Preview features on, whatever their goals and whether or not setup is finished or hidden.

Add pure TypeScript state selectors to `packages/shared`, export the client subpath and the API build entry, and test the same input table on both clients. Keep the existing checklist beside First answer with its own dismissal, without the account and transaction steps while the card shows them. Scope any suppression of the [first-plan email](../apps/api/src/services/email/goal-first-plan.service.ts) to conflicting spending-to-budget prompts during the pilot. Preserve other plan links and email choices.

| State | Home behavior | What changes progress |
| --- | --- | --- |
| No account | Keep the current bank, statement and manual entry choices where supported. | A visible account earns the first step. Avoid repeating the account prompt. |
| Account only | Explain that a balance can show net worth. Offer to add or import a payment. | One eligible payment earns step two. Recent Home transactions alone cannot establish eligibility. |
| Ready · 2 of 3 | “Where did my money go?” with **See my spending** and **Later**. | A foreground, populated breakdown earns step three. Ignore prefetch, loading, failures and background renders. A matching view reached via Reports also counts. |
| Answered · 3 of 3 | Reveal the actual bars and a short success message. Offer a category detail and **Done**. | **Done** clears the prompt. Closing detail returns to the answer. Preserve the original view date. |
| Paused or off | **Later** leaves a compact resume link for 14 days. Settings can hide the experience on Home indefinitely. | Resume restores the current step. Seeing the report in Reports also ends the pause. The Home switch leaves the current week in Reports and phone reminders alone. Turning off Preview features ends reminders, and re-enabling requires a fresh push choice. |

### 1C. Integrate both clients

- **Web** — Branch at [HomeActivation](../apps/web/components/home-overview/HomeOverview.tsx). Put the invitation near the balance. Render the answer inline and open details with keyboard focus restored on return. Reuse [SpendingByCategoryReport](../apps/web/components/reports/reports/SpendingByCategoryReport.tsx) presentation where possible.
- **iOS and Android** — Update [the route](../apps/mobile/src/features/net-worth/net-worth-route.tsx) and [Home screen](../apps/mobile/src/features/net-worth/net-worth-screen.tsx). Place the card below the balance ahead of the trend. Reuse [the category report](../apps/mobile/src/features/reports/spending-by-category-report-route.tsx) and native back behavior. Allow one light haptic on a locally earned completion.
- **One main action** — Bank recovery and unfinished imports take priority. Preserve the existing [30-day return prompt](../packages/shared/lib/return-visit/index.ts) on a qualifying return visit. Defer the spending prompt until the next regular visit. Keep [the Transactions insight](../packages/shared/lib/first-spending/index.ts) for categorization. Its one-month observation alone does not complete setup.
- **Parity** — Use the [web](../apps/web/DESIGN.md) and [native](../apps/mobile/DESIGN.md) components, text equivalents for charts and at least 44-point touch targets. Respect reduced motion, hidden amounts including screen reader labels, large text, narrow screens and dark mode. Localize dates, money, plural forms and copy in English, Portuguese, Spanish, French and Italian.

## Phase 2 · Weekly review

### Reuse the weekly space on Home

The [current check-in](user-journeys.md#weekly-home-check-in) moves one waiting transaction into a prominent spot once per local week on each device. **Review now** opens the inbox. The proposed **Review my week** opens a spending summary, even when the inbox is empty. Keep the underlying actions independent.

| Situation | What appears |
| --- | --- |
| Member outside the pilot | Keep the current weekly transaction check-in, its device-local limit and its dismissal behavior. |
| Pilot member with a weekly summary | Use the same Home position. Keep the ordinary inbox row in Latest transactions. Finishing the summary leaves the inbox count unchanged. Reviewing a payment leaves the weekly count unchanged. |
| Pilot member has skipped or finished the summary, hides it on Home, or has no eligible activity | Leave the ordinary inbox row available. Avoid a second weekly invitation. History stays in Reports. |
| Member is returning after 30 days or has an urgent issue | Preserve the existing return or recovery action. Allow voluntary access to the summary from Reports. |

Make the selection once before mounting [web WeeklyReview](../apps/web/components/home-overview/WeeklyReview.tsx) or [native catchUp](../apps/mobile/src/features/net-worth/net-worth-route.tsx). Preserve access, recovery, visibility and navigation guards. On web replace the old `setupPending` calculation for this cohort so an optional portfolio cannot block a completed First answer. Mirror that rule in native Home. The new summary reads server progress independently of `ReturnVisit.claimWeekly()`, the latest few payments and the editable inbox count. Keep the existing local marker intact for the original journey.

### Compute the week and record progress

1. **Pick the period on the server.** Use the [existing Lisbon calendar](../apps/api/src/services/budget/aggregation-periods.ts). Start the first full week at the next Monday midnight after the first answer was seen. Offer it the following Monday. A Sunday answer waits eight calendar days, a Monday daytime answer waits fourteen. The weekly invitation replaces an uncleared success card once eligible. The Home switch hides it on Home only.
2. **Read the last complete week.** Use Monday inclusive to next Monday exclusive. Adapt the upper bound to the last instant of Sunday for the [inclusive report filter](../apps/api/src/services/transaction/transaction-date-range.ts). Test daylight saving changes, date-only bookings and New Year. The [weekly email calculation](../apps/api/src/services/budget/tenant-financial-aggregation.service.ts) includes pending activity, so reuse its calendar and use the phase 1 report for the figures.
3. **Offer one review.** Compute availability on read, independent of email delivery and push setup. No qualifying activity means no card, reminder or missed-week marker. A late sync may make the current review available. Once the next Monday arrives, offer only the newest eligible period. Older reports remain accessible.
4. **Compare like periods.** The first review stands alone. From the second eligible period, compare the immediately preceding calendar week even if skipped. Suppress the difference for missing activity, incomplete coverage or mismatched account scope or currency. Show “more”, “less” or “the same” with dates. Avoid a score or good/bad color.
5. **Record the decision.** Opening and backing out keep the week ready. **Finish review** records one completion. **Skip this week** leaves a neutral gap. Explicit reopen is available during the current review window and never restarts reminders for that period. Finishing leaves individual transaction review flags and recurring-payment decisions untouched.
6. **Show history.** Count completed periods by the month of the Monday they became available, even across a year boundary. Show completed and skipped dates and a link to each permitted summary. Recalculate amounts from currently authorized records. Explain edits or removed data without displaying stale figures. Keep the historical completion count.

## Phase 3 · Optional phone reminders

**Offer once, after a completed review.** On a supported phone show **Get weekly reminders** with the timing and current weekly email setting. If web finished first, the offer is available on the phone’s completed summary. Web can turn the habit off and explain where to enable phone reminders. Keep email settings independent. Offer a link to change them if both channels are enabled.

1. **Permission and enrollment.** Gate the offer on confirmed push support. Only after the tap, request OS permission if needed, [register the phone](../apps/mobile/src/features/notifications/push-registration.ts) and enable that registration for this household. Show success only after server confirmation. Dismissal, denial or failed registration leaves it off. Offer Settings for later changes without repeating the permission prompt.
2. **Target one registration.** Today the [sender](../apps/api/src/services/push/push-sender.ts) can reach every active device for a user. Add a device-specific delivery path. Verify the [device](../apps/api/src/database/entity/PushDevice.ts), session and membership together. Preserve consent on verified token refresh in that session. Clear it on sign-out, reassignment, revocation or household removal. Test weekly-only registration when other categories are off and the reverse.
3. **Schedule and recheck.** Use Monday at 09:00 Lisbon time for the pilot, disclosed before opt-in. Run a bounded pg-boss producer independently of financial email configuration. Use the existing [push queue](../apps/api/src/jobs/push-send.queue.ts), strict payload validation and receipt handling. Queue internal references only. Recheck access, registration, consent, week, activity, completeness, skip and finish before enqueue and immediately before sending. Drop stale jobs after Monday.
4. **Deduplicate.** Extend the [claim](../apps/api/src/database/entity/PushNotificationClaim.ts) with a dedupe key covering membership, registration and week. Claim atomically before dispatch. Retry known pre-send failures safely. Avoid a second send on ambiguous provider acknowledgement. Completion prevents future sends, but a notification already accepted by the provider may arrive later.
5. **Handle a tap.** Use “Your weekly review is ready.” Keep names, merchants, amounts and scores off the lock screen. Add an exact [mobile route allowlist](../apps/mobile/src/features/notifications/push-deep-link.ts) for an opaque review reference. Resolve it after authentication against the active membership. Open a pending review or completed summary. A skipped week stays skipped. Stale, malformed, unauthorized or wrong-household links safely return Home without changing households or counts.

## Server contract and synchronization

Add the following resources under [`/v1/user/me`](../apps/api/src/routes/v1/user.ts) in the indicated phases. Use the existing authenticated tenant stack, Zod validation and OpenAPI registration. Resolve identity from the session. Recheck membership and [account visibility](../apps/api/src/services/account/account-access.ts) in worker queries too. Demo and viewer sessions keep their read-only reports.

| Phase | Resource | Stored state and response |
| --- | --- | --- |
| 1 | `GET home-progress`, `POST home-progress/actions` | One row per [membership](../apps/api/src/database/entity/AppuserTenant.ts). Store first seen time and range, closed time, snooze expiry, disabled time and revision. Accept `seen`, `close`, `snooze`, `resume`, `disable`, `enable`. Return the next action, period, readiness, scope label and revision. |
| 2 | `GET weekly-reviews`, `GET weekly-reviews/:ref`, `POST weekly-reviews/:ref/actions` | Derive the available week. Persist decisions uniquely by membership and local week start. Store status, skip and finish times, revision and an opaque reference. Accept `finish`, `skip`, `reopen`. Return monthly counts and paginated history. Recompute authorized summaries. |
| 3 | `GET` and `PUT weekly-reminder` for the current registration | Bind the verified session’s registered phone to the membership. Store opt-in and offer dismissal separately. Default off. Keep the device token in the existing registry. Bind a ready week’s reference before enqueue so taps work without a prior Home visit. |

- **Read and confirm** — `GET home-progress` returns the proposed report filters and a reference bound to this membership and period. Fetch the breakdown through [`GET /v1/reports/spending-by-category`](../apps/api/src/routes/v1/reports.ts). On a successful visible render, send `seen` with that reference and revision. Recheck eligibility on the server. Keep signup completion in [the existing onboarding controller](../apps/api/src/controller/onboarding.ts) independent.
- **Race handling** — Require the current membership revision and, for period decisions, a server-issued period reference. Validate the applicable period and data at write time. Serialize transitions per membership or week, including concurrent first inserts. A duplicate returns the same committed result. A conflicting stale action returns `409` and current state. Completion is final. A stale skip cannot undo it. Emit a completion event once after commit.
- **Refresh** — Key caches by server, person, household and period. Invalidate after writes, sync, import and transaction changes. Refetch on foreground, tab focus and reconnect. While a pending card is visible on another active client, revalidate within 30 seconds. Update the count in place without forcing a navigation. Clear private cached data on sign-out or household change. Offline actions offer retry and never claim success before acknowledgement.
- **Storage** — Keep financial values out of progress records. Use additive [schema migrations and snapshots](../apps/api/CLAUDE.md) with no historical completion backfill. Cover removal and rejoin. Include portable progress in [export and restore](../apps/api/src/services/data-export/export-format.ts), increment the minor format version and remap membership keys. Exclude live delivery references, credentials, device consent and claims.

## Measurement and release

Use the [analytics catalogue](../packages/shared/lib/analytics/README.md) and its consent rules. Reuse `in_app_nudge_interacted` for shown, clicked and dismissed. Propose client `spending_breakdown_viewed` for a visible, populated result in either variant and server `weekly_review_finished` and `weekly_review_skipped` for committed transitions. Extend the existing push category, offer, toggle, send and open events. A provider acceptance measures dispatch. Keep event properties to fixed choices, booleans and counts. Exclude dates of individual reviews, amounts, names, account or household identifiers, tokens and free text.

| Release | Primary check | Guardrails |
| --- | --- | --- |
| First answer | Compare the current checklist with First answer. Assign once per person across clients before the first eligible Home view. Measure the share seeing a populated breakdown by any route within 24 hours of that visit. | Preserve the [existing activation metric](analytics/activation-reporting.md). Separate already-populated accounts. Check import errors, budget starts, dismissals, Home latency and voluntary report revisits on days 7–13 after signup. |
| Weekly review | With push off, measure the share finishing a first eligible week and a second eligible week among members with both opportunities. | Include eligible non-openers in the denominator. Track skipped weeks separately. Exclude weeks without usable data. |
| Reminders | Compare the offer with a holdout among eligible mobile members. Measure subsequent review completion on **any** client over four full weeks. | Watch denials, opt-outs, unintended duplicates and combined email/push volume. Never withhold a reminder someone has already enabled. |

### Pull requests and release gates

1. **Report regression and shared fixtures.** Land the spending-only test and any necessary fix first. Check split amounts, coverage and scope against the transaction list. Then add the shared selectors, phase 1 migration and API.
2. **First answer on all clients.** Integrate both Home surfaces and Reports behind [Preview features](preview-features.md). On older servers or a preview 404 retain the existing journey. On temporary errors keep the last safe state and offer retry. Test older clients alongside both updated ones. Run the comprehension task from [the research](../research/wondermoney-gamification.md#a-first-test) before a wider test. For a randomized test, size the experiment using actual eligible traffic, assign both groups independently of preview opt-in and keep email treatment identical.
3. **Weekly review on all clients.** Add the calendar, history API, web and mobile views together. Test two users, two households, concurrent decisions, corrected transactions, late sync and device switching. Include an empty inbox with spending and a nonempty inbox with no spending. Use a fixed clock across the four design scenes. Keep push disabled through this release.
4. **Reminders.** Ship device targeting, settings, deep links and worker tests before enabling the schedule. Test with a fake provider first, then dedicated iOS and Android phones on signed test builds. Include cold start, revoked permission, a second phone, a revoked session and a delayed alert after web completion.

Check the [Home journeys](../.atlas/modules/home/journeys.yaml) for `first-answer`, `weekly-spending-summary` and the native `weekly-reminder-offer`. The [Settings journeys](../.atlas/modules/settings/journeys.yaml) cover `weekly-reminder` on all four profiles. Retain `weekly-review` for the [existing transaction check-in](../.atlas/SETUP.md#weekly-review) and run it alongside `setup-checklist`, `first-spending` and `return-review`. Use [authenticated fixtures](../.atlas/SETUP.md#spending-checklist-on-home) with a fresh equivalent member per mutating run. Use the same member explicitly for handoff tests. Capture desktop web, phone web, iOS and Android, compare the fresh run, inspect the screenshots and sync to OpenPencil. Keep evidence outside Git.

Update [User journeys and messages](user-journeys.md) in each relevant change. Regenerate OpenAPI and the analytics catalogue, rebuild shared libraries, run focused API and client tests, then `pnpm verify:changed` before push. Roll back in reverse dependency order. Stop the producer and reject queued sends first, hide weekly entry points next, then fall back to the existing checklist without deleting progress or changing email settings.
