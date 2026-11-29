# Landing attribution: which free tools bring users

The wonder.money tools and curated resource lists are measured from the first visit to the
first budget or goal, per page, and every signup notes where its visit came from (an AI
assistant, search, social, direct or other). Every step is consent-gated, and none carries personal data.
The user-facing description is in the privacy policy (`apps/docs/app/(legal*)/**/privacy-policy`,
section "PostHog") and `apps/docs/content/docs/{en,pt,es}/settings-security-privacy/data-privacy.mdx`.

## The page's id

A tool or list page's **route id** (`toolMortgage`, `resourcePodcasts`; `ROUTE_SLUGS` in
`apps/landing/src/lib/routes.ts`) is its source, the same in every locale. `ToolDetailPage.astro`
and `CuratedListPage.astro` pass it to the layout as `landingSource`, which puts it on
`<body data-landing-source>`.

## Where the visit came from

Every page also works out where the visit came from, as one coarse **referrer class**:
`ai_assistant`, `search`, `social`, `direct` or `other`
(`apps/landing/src/lib/referrerClass.ts`). It reads `utm_source` first (ChatGPT's answers link
with `utm_source=chatgpt.com`), then the referrer's hostname against a short allowlist: AI
assistants are `chatgpt.com`, `chat.openai.com`, `perplexity.ai`, `gemini.google.com`,
`copilot.microsoft.com` and `claude.ai`, and their Android apps; search engines and social
networks have lists of their own. No referrer and no `utm_source` is `direct`, anything else
`other`. A click from one page of the site to the next, or a return from the app or the docs
(any `*.wonder.money` referrer), has no class of its own: the visit keeps
the class of its first page, which the browser keeps in `sessionStorage`
(`wondermoney.referrer-class`) once analytics is allowed, until the tab closes or the consent is
withdrawn. A visitor who allows analytics only after the first page has no class.

With the site's Analytics consent, PostHog's own events carry the referring page and the
campaign parameters as they always have (`$referrer`, `$referring_domain`, `utm_*`, and
`$current_url` with its query string), and posthog-js keeps the initial ones in its own storage;
the dashboards rely on them. What the site adds is the class: the only thing WonderMoney's own
code keeps in `sessionStorage`, and the only thing put on the signup link and so on the `signup`
event. The account never holds any of them.

## The chain

| Step | Where | Event | Consent |
|---|---|---|---|
| Visit | website, PostHog | `$pageview` with `landing_source` and `referrer_class` | site **Analytics** |
| Use | website | `tool_used` (tools), `curated_list_viewed` and `curated_list_entry_click` (lists) | site **Analytics** |
| Next step | website | `cta_click` (`cta_position` `cta_banner` or `tool_result`) | site **Analytics** |
| Signup | API outbox | `signup` with `landing_source` and `referrer_class` | site **and** app analytics |
| Visitor to account | API, `analytics.visitor-alias` job | PostHog `alias`: the website visitor's id joins the new account's person | site **and** app analytics, no objection |
| Onboarding, screens | web and mobile | usage events, identified with the account's distinct id | app analytics (web) and no objection |
| Activation | API outbox | `first_budget_created`, `first_goal_created` | none: service events (keyed to the signup) |

- **Website** (`apps/landing/src/lib/landingSource.ts`, `posthog.ts`, `curatedListTracking.ts`).
  PostHog's `before_send` adds `landing_source` to every event a tool or list page sends, and
  `referrer_class` to every event of every page. As a link to the app's signup is followed
  (click, middle click, context menu; `/<language>/auth/signup` in any of the app's languages,
  `appLinks.ts`), the page sets `?landing_source=<route id>` (tool and list
  pages) and `?referrer_class=<class>` (every page) on it if the visitor allowed analytics on the
  site at that moment, and takes both off otherwise. Besides PostHog's own storage, the only thing
  the site keeps in the browser is the visit's referrer class, as above.
- **App** (`apps/web/lib/analytics/landing-source.ts`). The signup page forwards both
  parameters only when the app's own analytics opt-in is granted: in the `POST /v1/auth/callback`
  body for an email signup (`landingSource`, `referrerClass`), and through the `/auth/complete`
  callback URL for Google. The website's consent alone never records anything in the app.
- **API** (`validators/auth.ts`, `services/auth/signup-record.service.ts`,
  `services/analytics/service-events.service.ts`). `landingSource` must look like a route id and
  `referrerClass` must be one of the five classes (`ANALYTICS_REFERRER_CLASSES` in the analytics
  catalogue), else each is dropped (never a 400). They go on the `signup` outbox event only, never
  on the account. The first budget and the first goal a person creates each record one event
  (`first_budget_created`, `first_goal_created`, beside `budget_created` and `goal_created` for
  every one), keyed by the same distinct id (the account's external id) with an event id that
  repeats for later ones, so the outbox keeps only the first. A person who had accounts, budgets or
  goals before these events existed gets a "first" on their next one; the funnel counts only signups in its
  window, so they don't reach it. Like every outbox event, they exist only with
  `ANALYTICS_OUTBOX_MODE=live`, so a self-hosted server records none of this.

## One person from the first visit

The visitor and the account are one PostHog person, so a funnel can run from a website page
view to activation:

- **Website** (`landingSource.ts`, `posthog.ts`). With the site's Analytics consent, a followed
  signup link also gets `?landing_visitor=<id>`: posthog-js's anonymous id for this browser
  (`getPostHogVisitorId`, a UUID version 7). No id exists without consent: PostHog is not loaded.
- **App** (`apps/web/lib/analytics/landing-source.ts`). The signup page forwards it as
  `landingVisitorId`, under the app's own opt-in, like the landing source.
- **API** (`validators/auth.ts`, `signup-record.service.ts`, `jobs/analytics-visitor-alias.*`).
  A value that is not a UUID version 7 is dropped (an account id is version 4, so a link never
  names an account). Only a signup that created the account, with `ANALYTICS_OUTBOX_MODE=live`,
  queues an `analytics.visitor-alias` job, one per visitor id (pg-boss's throttle, keyed on the id
  and kept 30 days); the worker checks again that the account exists, is not the demo and has not
  objected, identifies the account (no properties), then calls PostHog's `alias` (the account's
  distinct id, the visitor's id as the alias). The id is never stored on the account.
- **The same browser, a second account.** posthog-js keeps the website's id for up to a year, so
  a shared computer, or a copied signup link, can bring it to a second signup. That account is
  identified before the alias, and PostHog refuses to merge two identified persons, so it stays a
  person of its own; the throttle normally keeps the second job from existing at all. The site
  adds the id only to a link being followed (click, middle click), never to one copied from the
  context menu, and the web app takes it out of the address bar.
- **Identify** (`apps/web/lib/analytics/identity.ts`, `components/analytics/AnalyticsIdentity.tsx`;
  `apps/mobile/src/features/preferences/use-analytics-identity.ts`). Once a session exists, web
  and mobile identify with the account's distinct id, which `GET /v1/user/me/service-analytics`
  returns as `distinctId` (null after an objection and for the demo), and reset on sign-out, an
  objection or (web) a withdrawn opt-in. Web needs its analytics opt-in; mobile has no opt-in of
  its own, so there the objection is the switch. Neither keeps the identity across launches
  (memory persistence), so each launch is anonymous until the server answers, and neither sets
  person properties (web's `before_send` drops `$set` and `$set_once`). An email signup also
  identifies just before its page navigates, so the signup page's own events join the person.

Signups that come without both consents keep only what the table above says: the route id and
the class on the `signup` event when they are there, and no link to the visit.

## Signups from AI assistants

`referrer_class` answers how many signups each kind of source brings, AI assistants above all.
A PostHog SQL insight, one row per referrer class, over the last 90 days:

| Column | What it counts | Undercount |
|---|---|---|
| `entrances` | The site's `$pageview` events with that `referrer_class`, arriving from outside the site (the same rule as the per-tool funnel: any referrer but `wonder.money` and `www.wonder.money`, or none, so a return from the app or the docs is another entrance in the visit's class). Every page of the site, not only the tools and lists | Visitors who decline the site's Analytics consent, and a visit whose consent came after its first page (it has no class) |
| `signups` | `signup` events with that `referrer_class` | As `entrances`, and also every new user who declines the app's opt-in: the class reaches the `signup` event only with consent on both sites |
| `activations` | Of those signups, the accounts with a `first_budget_created` or `first_goal_created`, at any time after their signup | As `signups`: the activation events are service events, but they are counted only for signups that carry a class |

The query is [`docs/analytics/referrer-class.sql`](analytics/referrer-class.sql), on the product
dashboard (`docs/analytics/README.md`). Read it as the per-tool funnel: signups and activations
undercount against the site's visits by roughly the share of new users who decline the app's
opt-in, so compare classes with each other, and a column with itself over time, rather than
signups with entrances as a conversion rate. Signups that came from no website visit, or without
both consents, carry no class and are not in the table.

## The per-tool funnel

A PostHog SQL insight, one row per tool or list, over the last 90 days. Entrances are page views
arriving from outside the site (search, other sites, direct). Activations count accounts with a
first budget or goal, at any time after their signup in the window.

The query is [`docs/analytics/landing-funnel.sql`](analytics/landing-funnel.sql), on the
product dashboard (`docs/analytics/README.md`).

Read it with the consent in mind: a signup counts only when the visitor allowed analytics on
both sites, so signups and activations undercount against the site's columns, by roughly the
share of new users who decline the app's opt-in.

## Changing it

- A new tool or list needs nothing: its route id flows from the page archetype.
- A new signup path in the app (another sign-in provider, a page other than `/auth/signup`)
  forwards `getConsentedLandingSource(searchParams)` the same way `SignupForm.tsx` does.
- Keep the route id, the referrer class and the visitor's PostHog id the only things the link
  carries: no other visitor data, no free text, never the referrer or a campaign value (the
  campaign parameters reach the person through the website's own page views once it is linked). The API's `LANDING_SOURCE_PATTERN` and the
  web's copy of it must stay in step; the referrer classes are the catalogue's
  `ANALYTICS_REFERRER_CLASSES`, which the API and the web import and the website copies
  (`REFERRER_CLASSES`).
- A new AI assistant, search engine or social network is a hostname (or `utm_source` name) in
  `referrerClass.ts`, with a case in `referrerClass.test.ts`.
