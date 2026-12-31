# Landing attribution: which free tools bring users

The wonder.money tools and curated resource lists are measured from the first visit to the
first budget or goal, per page, and every signup notes where its visit came from (an AI
assistant, search, social, direct or other). Analytics is on by default on the website and in the apps, with no banner; every step stops when the visitor turns analytics off, and none carries personal data.
The user-facing description is in the privacy policy (`apps/docs/app/(legal*)/**/privacy-policy`,
section "PostHog") and `apps/docs/content/docs/{en,pt,es}/settings-security-privacy/data-privacy.mdx`.

## The page's id

A tool or list page's **route id** (`toolMortgage`, `resourcePodcasts`; `ROUTE_SLUGS` in
`apps/landing/src/lib/routes.ts`) is its source, the same in every locale. `ToolDetailPage.astro`
and `CuratedListPage.astro` pass it to the layout as `landingSource`, which puts it on
`<body data-landing-source>`. The FIRE calculator is a top-level page, not under `/tools`, and
is credited the same way as `pageFireCalculator`: `TopLevelPage.astro` passes
`topLevelLandingSource(routeId)` (`landingSource.ts`), which is undefined for every other
top-level page.

A tool page's closing card (`nextStepCtaByRouteId` in `ToolDetailPage.astro`) links the app's
signup, or another tool page, never a signed-in app route such as `/portfolio` or `/budgets`: a
signed-out visitor would land on the login with no attribution (`toolEndCards.test.ts`).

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
(`wondermoney.referrer-class`) while analytics is on, until the tab closes or analytics is
turned off. A visitor who turns analytics back on after the first page has no class.

While the site's analytics is on (the default), PostHog's own events carry the referring page and the
campaign parameters as they always have (`$referrer`, `$referring_domain`, `utm_*`, and
`$current_url` with its query string), and posthog-js keeps the initial ones in its own storage;
the dashboards rely on them. What the site adds is the class: the only thing WonderMoney's own
code keeps in `sessionStorage`, and the only thing put on the signup link and so on the `signup`
event. The account never holds any of them.

## The chain

| Step | Where | Event | Stops when |
|---|---|---|---|
| Visit | website, PostHog | `$pageview` with `landing_source` and `referrer_class` | site **Analytics** off |
| Use | website | `tool_used` (tools), `curated_list_viewed` and `curated_list_entry_click` (lists) | site **Analytics** off |
| Next step | website | `cta_click` (`cta_position` `cta_banner`, or `result` for the card under a tool's result), `calculator_handoff_started` (a calculator's result carried into the app) | site **Analytics** off |
| App store | website | `store_cta_click` (`cta_position`, `store`: `app_store` or `google_play`) | site **Analytics** off |
| Signup | API outbox | `signup` with `landing_source` and `referrer_class` | site **or** app analytics off |
| Visitor to account | API, `analytics.visitor-alias` job | PostHog `alias`: the website visitor's id joins the new account's person | site **or** app analytics off, or the account's **Usage analytics** off |
| Signup page to account | web, then the API's `analytics.visitor-alias` job | `signup_started`, `signup_submitted` (`method`: `email`, `google`, `oidc`) and `signup_failed` on the signup page; PostHog `alias`: the page's own id joins the new account's person | app analytics off, or the account's **Usage analytics** off |
| Onboarding, screens | web and mobile | usage events, identified with the account's distinct id | **Usage analytics** off (in the browser or on the account) |
| Activation | API outbox | `first_budget_created`, `first_goal_created` | the account's **Usage analytics** off (service events, keyed to the signup) |

- **Website** (`apps/landing/src/lib/landingSource.ts`, `posthog.ts`, `curatedListTracking.ts`).
  PostHog's `before_send` adds `landing_source` to every event a tool or list page sends, and
  `referrer_class` to every event of every page. As a link to the app's signup is followed
  (click, middle click, context menu; `/<language>/auth/signup` in any of the app's languages,
  `appLinks.ts`), the page sets `?landing_source=<route id>` (tool and list
  pages) and `?referrer_class=<class>` (every page) on it if analytics is on on the site at that
  moment, and takes both off otherwise. Besides PostHog's own storage, the only thing
  the site keeps in the browser is the visit's referrer class, as above.
- **Calculator handoffs** (`apps/landing/src/components/calculators/ResultSaveCard.tsx`,
  `apps/web/app/api/calculator-handoff/route.ts`, `lib/calculator-handoff/signup-redirect.ts`). A
  calculator that carries its result into the app posts a form, not a link, so the form sends the
  same three values as hidden fields (`landing_source`, `referrer_class`, `landing_visitor`),
  filled as it is submitted while the site's analytics is on and left out otherwise. The app keeps
  the figures in its short-lived cookie and sends a signed-out visitor to its signup page with the
  review screen as `next` and those three values on the URL, each dropped unless it has the
  expected shape; from there the signup is the same as one from a signup link. A signed-in person
  goes straight to the review screen, and the values are ignored. A new account then lands on the
  review screen before the first-run onboarding.
- **Docs site** (`apps/docs/lib/analytics.ts`, `components/analytics.tsx`). PostHog is set up as
  on the website, so its cookie on `.wonder.money` gives docs.wonder.money the same id: page
  views in the docs between a website visit and a signup from the website belong to the same
  person. The docs have no signup links of their own, so they add no `landing_visitor`; a signup
  started from the docs' sign-in links is not linked.
- **Demo** (`apps/landing/src/components/shared/DemoButton.tsx`). "Try the demo" beside a sign-up
  button records `demo_cta_click` under the site's **Analytics**, with a `cta_position` per place:
  `homepage_hero`, `bottom_cta`, `feature_hero`, `product_hero`, `comparison_hero`,
  `roundup_banner` or `tool_banner` (which carries the tool's `landing_source`, like every event of
  its page). The demo link itself carries nothing, so a signup started inside the demo has no
  landing source, referrer class or website visitor.
  The sign-up buttons beside it on the loans, financial markets, goals, net worth, portfolio and
  reports feature pages, and the main one on comparison pages, record `cta_click` only since the
  release that added the demo there: compare those pages by sign-ups, not by clicks, across it.
- **App** (`apps/web/lib/analytics/landing-source.ts`). The signup page forwards both
  parameters unless analytics is off in the app (`lib/analytics/consent.ts`): in the `POST /v1/auth/callback`
  body for an email signup (`landingSource`, `referrerClass`), and through the `/auth/complete`
  callback URL for Google and single sign-on. Analytics off in the app keeps them out, whatever the website's choice.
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

## The app store links

The homepage's hero and app question and the footer of every page link the app's store listings
(`apps/landing/src/lib/storeLinks.ts`, `components/shared/StoreLinks.tsx`). The page's HTML holds
both; a script in the `<head>` marks a phone's own store on `<html>` before the first paint, and the
stylesheet hides the other one.

A click records `store_cta_click` with `store`, `page_type` and a `cta_position` per place:
`homepage_hero`, `homepage_faq` or `footer`. As the link is followed (click, middle click, context
menu), it gets a tag if the site's analytics is on at that moment, and loses it otherwise:

| Store | Tag | Read in |
|---|---|---|
| Google Play | the install referrer, `referrer=utm_source%3D<page id>%26utm_campaign%3D<position>` | Play Console, by UTM source and UTM campaign |
| App Store | a campaign link, `pt=<provider token>&ct=<position>.<page id>&mt=8`, with `ct` cut at Apple's 30 characters | App Store Connect, by campaign, from five first-time downloads per campaign |

- **Page id** (`<body data-page-id>`, `pageIdForPathname` in `routes.ts`): the page's route id, the
  same in every locale, or `pageHome`, `pageToolsHub`, `pageLearn` and `pageGlossary` (every learn or
  glossary page) for the pages that have none. The tag holds this and the position only: nothing
  about the visitor, not even the referrer class.
- **The App Store tag is off** until the site is built with a provider token: the repository variable
  `APP_STORE_PROVIDER_TOKEN` (`apps/landing/COOLIFY.md`). Until then the App Store link is plain.
- **Android sign-ups** (`apps/mobile/src/lib/telemetry/install-source.ts`). The production Android
  app on the hosted Service credits one page to the first account created on an install while
  **Usage analytics** is on on the device:
  1. After an email sign-up, or a Google or single sign-on sign-in, the app sends its usual
     `POST /v1/auth/callback` with `askBeforeCreating`. For an account that exists, or one from
     before better-auth that the callback reconnects, that is an ordinary sign-in and nothing else
     happens: the account may have analytics turned off, which a new phone doesn't know yet.
  2. When the API answers `outcome: 'new'`, it has created nothing. Only then does the app ask
     Google Play for the install referrer: up to three tries, 1.5 seconds in all.
  3. The app calls again without `askBeforeCreating`, with the page id as `landingSource` when it
     found one, and the account is created. The id goes on the account's `signup` event as
     `landing_source`; there is no event of its own.

  Password, passkey, demo and paired sign-ins, and a start with a stored session (the first one
  after an update included), never ask, with one exception: after a sign-up whose account check got
  no answer, the same person's next try, by password or passkey too, still finishes that sign-up
  while the app stays open, and so runs these steps. A check the person gave up on (a new sign-in,
  or the Google sheet opened again) asks and creates nothing if its answer comes late, and the
  account is only created with the session the API answered about. With analytics off on the device,
  the app sends the plain callback and never asks Google Play; turned off while Play answers, the
  answer is dropped.
- **What counts as our tag.** The referrer is percent-decoded once. `utm_source` must be there exactly
  once and be one of `STORE_PAGE_IDS` (checked against the site's routes in `storeLinks.test.ts`),
  and `utm_campaign` exactly once and be one of the three positions. Other parameters are ignored.
  Anything else, an organic install included, gives no page.
- **What the app keeps**: a flag (`wondermoney.play-source-used`), set once the account has been
  created, with or without a page, so no later account on the install gets one. Until then a
  sign-up whose account check failed asks again when the same person retries. The app never stores
  the referrer or sends it, or the position, to the API.
- **Undercount.** An app closed between the sign-up and its account check starts with a stored
  session, and an account that must confirm its email first is created by a password sign-in:
  neither has a page. `STORE_PAGE_IDS` is compiled into the app, so a version built before a page
  was added to the website drops that page's id: its sign-ups count only from the next app release.

## One person from the first visit

The visitor and the account are one PostHog person, so a funnel can run from a website page
view to activation:

- **Website** (`landingSource.ts`, `posthog.ts`). While the site's analytics is on, a followed
  signup link also gets `?landing_visitor=<id>`: posthog-js's random id for this browser
  (`getPostHogVisitorId`, a UUID version 7). No id exists once analytics is off: PostHog is not
  loaded, and turning it off deletes PostHog's storage.
- **App** (`apps/web/lib/analytics/landing-source.ts`). The signup page forwards it as
  `landingVisitorId` unless analytics is off in the app, like the landing source.
- **The signup page** (`apps/web/lib/analytics/signup-visitor.ts`). The app keeps no PostHog
  identity across page loads, so the signup page's own events (`signup_started`,
  `signup_submitted`, `signup_failed`) carry a random id of the page's own, which a Google or
  single sign-on signup leaves behind with the page. Unless analytics is off in the app, the page
  sends that id too, once PostHog has started and only while it is anonymous: as
  `signupVisitorId` in the `POST /v1/auth/callback` body for an email signup, and as
  `?signup_visitor=` on the `/auth/complete` callback URL for Google and single sign-on, which
  hands it to the API. It carries no website visit, so it comes with or without one.
- **API** (`validators/auth.ts`, `signup-record.service.ts`, `jobs/analytics-visitor-alias.*`).
  `landingVisitorId` and `signupVisitorId` follow the same rules. A value that is not a UUID
  version 7 is dropped (an account id is version 4, so a link never names an account). Only a
  signup that created the account, with `ANALYTICS_OUTBOX_MODE=live`, queues an
  `analytics.visitor-alias` job for each of the two ids it brought (one when both are the same),
  one per visitor id (pg-boss's throttle, keyed on the id and kept 30 days); the worker checks again that the account exists, is not the demo and has not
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
  returns as `distinctId` (null after an objection and for the demo), and reset on sign-out or when
  **Usage analytics** is turned off. That switch is the account's objection (`analyticsObjectedAt`),
  shown in Settings → Privacy on web and mobile, and copied to the browser or device so it applies
  before the server answers (`apps/web/lib/analytics/consent.ts`,
  `apps/mobile/src/lib/telemetry/telemetry-preference.ts`); off, the apps send no usage events at
  all, not only none linked to the account. Neither keeps the identity across launches
  (memory persistence), so each launch is anonymous until the server answers. Neither sets
  person properties except the one the event catalogue declares: `onboarding_goals`, copied from
  `onboarding_goals_selected` and set only on an identified person (web's `before_send` drops
  every other `$set` and `$set_once`). An email signup also
  identifies just before its page navigates, so the signup page's own events join the person; the
  server's alias of the page's id does the same for a Google or single sign-on signup, which leaves
  the page before the account exists.

Signups made with analytics off on either side keep only what the table above says: the route id and
the class on the `signup` event when they are there, and no link to the visit.

## Signups from AI assistants

`referrer_class` answers how many signups each kind of source brings, AI assistants above all.
A PostHog SQL insight, one row per referrer class, over the last 90 days:

| Column | What it counts | Undercount |
|---|---|---|
| `entrances` | The site's `$pageview` events with that `referrer_class`, arriving from outside the site (the same rule as the per-tool funnel: any referrer but `wonder.money` and `www.wonder.money`, or none, so a return from the app or the docs is another entrance in the visit's class). Every page of the site, not only the tools and lists | Visitors who turn the site's analytics off, and a visit whose analytics was turned back on after its first page (it has no class) |
| `signups` | `signup` events with that `referrer_class` | As `entrances`, and also every new user who turned analytics off in the app: the class reaches the `signup` event only with analytics on on both sites |
| `activations` | Of those signups, the accounts with a `first_budget_created` or `first_goal_created`, at any time after their signup | As `signups`: the activation events are service events, but they are counted only for signups that carry a class |

The query is [`docs/analytics/referrer-class.sql`](analytics/referrer-class.sql), on the Acquisition
sources dashboard (`docs/analytics/README.md`). Read it as the per-tool funnel: signups and activations
undercount against the site's visits by roughly the share of new users who turn the app's
analytics off, so compare classes with each other, and a column with itself over time, rather than
signups with entrances as a conversion rate. Signups that came from no website visit, or with
analytics off on either side, carry no class and are not in the table.

Search Console's AI report, GA4's channel for AI assistants and citation tracking, which
complete this picture, are in [`ai-referral-measurement.md`](ai-referral-measurement.md).

## The per-tool funnel

A PostHog SQL insight, one row per tool or list, over the last 90 days. Entrances are page views
arriving from outside the site (search, other sites, direct). Activations count accounts with a
first budget or goal, at any time after their signup in the window.

The query is [`docs/analytics/landing-funnel.sql`](analytics/landing-funnel.sql), on the
Acquisition sources dashboard (`docs/analytics/README.md`).

Read it with the switches in mind: a signup counts only when analytics was on on both sites
(the default), so signups and activations undercount against the site's columns, by roughly the
share of new users who turn the app's analytics off. Before #808 (2026-11-29) both were opt-in, so
counts jump at that date.

## Changing it

- A new tool or list needs nothing: its route id flows from the page archetype. A calculator
  outside `/tools`, like the FIRE calculator, is added to `TOP_LEVEL_LANDING_SOURCES`.
- A new signup path in the app (another sign-in provider, a page other than `/auth/signup`)
  forwards `getConsentedLandingSource(searchParams)`, the referrer class, the website visitor id
  and `getConsentedSignupVisitorId()` the same way `SignupForm.tsx` does
  (`startProviderSignup` for a provider that leaves the page), and records `signup_submitted`
  with its method, a value the catalogue lists.
- Keep the route id, the referrer class and the visitor's PostHog id the only things the link
  carries: no other visitor data, no free text, never the referrer or a campaign value (the
  campaign parameters reach the person through the website's own page views once it is linked). The API's `LANDING_SOURCE_PATTERN` and the
  web's copy of it must stay in step; the referrer classes are the catalogue's
  `ANALYTICS_REFERRER_CLASSES`, which the API and the web import and the website copies
  (`REFERRER_CLASSES`).
- A new AI assistant, search engine or social network is a hostname (or `utm_source` name) in
  `referrerClass.ts`, with a case in `referrerClass.test.ts`.
