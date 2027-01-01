# User journeys and messages

For the web and mobile screen flows, see the [screen and journey catalog](../.atlas/COVERAGE.md).
This document covers the messages people receive throughout those journeys.

What a person sees and is told, from the first visit to deleting their account: why each message
exists, who gets it, when, and with whose consent. It covers the emails, the phone notifications
and the notices inside the web and mobile apps.

- [The ten journeys](#the-ten-journeys): each as a picture and a list of steps.
- [When messages meet](#when-messages-meet): which ones can arrive on the same day.
- [The catalogue](#the-catalogue): one entry per message.
- [Emails sent by hand](#emails-sent-by-hand): the register of one-off emails.
- [Decisions](#decisions) records all seven choices and their dates.

**Keeping it true.** Everything here was read from the code, not from the public docs. A pull
request that adds or changes a message updates its entry here in the same pull request. A test
(`apps/api/src/services/email/__tests__/user-journeys-catalogue.test.ts`) fails when an email
template, an optional email category, an email campaign or a push category is missing from the
catalogue, when an entry leaves a field out or when its index link is missing. Review new
in-app notices by hand. The apps have no central list of them.

This repository is public: no usage figures, audience sizes or names belong in this file.

## Words used here

| Word | Meaning |
|---|---|
| Always-sent email | About the account itself. No switch stops it, and it has no unsubscribe link. |
| Optional email | Belongs to a category the person can turn off. All categories start on. |
| Push | A notification on a phone. All push categories start off. |
| Pause all | One switch that stops every optional email: "Pause all optional emails" in the web and mobile apps. It does not stop always-sent emails or push. |
| Tips to get started | The name people see for the `GROWTH` category: the reminders to start, bank key lapse rescue, "your first transactions are in", "your first plan", the quiet check-in and "while you were away". |
| Household viewer | A member who can only look, not change anything. |
| Demo | The shared, read-only example account. |
| Bank key | The Enable Banking key a person sets up so the server may connect their bank. |
| By hand | Typed in by the person, not imported and not from a bank. |

## The ten journeys

### 1. Visitor to sign-up

```mermaid
flowchart LR
  site["Website"] --> signup["Sign-up page"]
  site --> demo["Demo"]
  demo --> signup
  store["App store"] --> intro["Intro in the mobile app"]
  intro --> signup
  intro --> demo
  invite["Invitation email"] --> join["Join page"]
  join -- "New account" --> signup
  join -- "Already signed in" --> confirm["Confirm joining"]
  signup --> account["Account created"]
```

| Step | Web | Mobile | Message |
|---|---|---|---|
| Finds WonderMoney | The website | An app store | None |
| Looks before signing up | "Try the demo" opens the example account | Five screens: what it does, budgets, privacy, goals, "Save your setup" | [Intro before sign-up](#intro-before-sign-up-mobile) |
| Explores the example | Can look at everything and change nothing | The same | [Demo banner](#demo-banner) |
| Was invited | The email opens Join with the invited address | The email opens the web page. A mobile join link opens sign-up or asks a signed-in person to confirm | [Household invitation](#household-invitation), [invitation check](#invitation-check) |
| Signs up | Email and password, Google or single sign-on | Those, or Apple | None |

### 2. Sign-up to first data

```mermaid
flowchart TD
  account["Account created"] --> welcome["Welcome email, at once"]
  account -- "Calculator result" --> review["Calculator handoff review"]
  review -- "Save or discard, no accounts" --> bridge["Calculator account bridge"]
  bridge --> bank
  bridge --> import
  bridge -- "Manual setup" --> hand
  bridge -- "Not now" --> nothing
  account -- "No calculator result" --> onboarding["Onboarding"]
  onboarding --> bank["Connect a bank"]
  onboarding --> import["Import a statement"]
  onboarding --> hand["Add an account by hand"]
  onboarding --> nothing["Skips, or leaves"]
  bank -- "SimpleFIN" --> bridgeToken["Claim a SimpleFIN Bridge setup token"]
  bridgeToken -- "First sync" --> data
  bank -- "Enable Banking" --> key{"Bank key needed?"}
  key -- "yes" --> setup["Key setup, 7 days to finish"]
  key -- "no" --> consent["The bank's own page"]
  setup -- "activated" --> consent
  setup -- "first refusal or unknown ID after retries" --> help["Check the key or paste an existing one"]
  help -- "second manual failure" --> more["More checks and alternatives"]
  help --> import
  setup -- "lapses without data" --> rescue["Optional setup tip"]
  rescue -- "confirmed address" --> import
  rescue -- "confirmed address" --> setup
  rescue -- "otherwise" --> homeTip["Open Home"]
  consent --> data["First transactions"]
  import --> data
  hand -- "Mobile setup: save and add" --> entry["Review a transaction"]
  entry -- "Confirm" --> data
  entry -- "Cancel" --> empty
  hand -- "Save account only" --> empty["Account with no transactions"]
  nothing --> first["First reminder, about 1 hour later"]
  empty --> first
  setup -- "waiting on empty Home with storage" --> import
  setup -- "left waiting" --> first
  first --> last["Last reminder, 2 to 5 days later"]
```

| Step | Web | Mobile | Message |
|---|---|---|---|
| Account created | Starts with the calculator result if they brought one, otherwise onboarding | Lands in onboarding, only the account step if they saw the intro | [Welcome](#welcome), [onboarding](#onboarding-web) |
| Brings a calculator result | Review a budget or goal, then choose how to add a first account | Web only | [Calculator handoff review](#calculator-handoff-review), [calculator account bridge](#calculator-account-bridge) |
| Connects through SimpleFIN, if enabled | [SimpleFIN setup](#simplefin-setup) | The same | A linking error appears in setup. Accounts arrive with the first sync |
| Connects through Enable Banking | Bank list, or the key setup first | The same. Every step of the key setup works on the phone; for someone who would rather use a computer, a quiet second action emails them a link to that step | [Waiting bank key card](#waiting-bank-key-card) until the key is active; [bank key setup link](#bank-key-setup-link), only if asked for |
| Checks what a bank connection allows | Expand the explanation when adding an account | A short note in Settings under Connections | [Open banking read-only notice](#open-banking-read-only-notice) |
| Cannot activate the key | Checks the application or pastes an existing key, with a statement import option where available | The same | [Bank key troubleshooting](#bank-key-troubleshooting) from the first failed attempt, then [bank key lapse rescue](#bank-key-lapse-rescue) if the key expires without data |
| Comes back from the bank | A notice says whether it worked | The same, then an offer of phone alerts | [Bank connection result](#bank-connection-result), [phone alerts offer](#phone-alerts-offer-mobile) |
| Imports a statement | [Statement file and column preview](#statement-file-and-column-preview) from onboarding, Home or an account | The same | None while it goes well |
| Adds an account by hand | The account's page offers its first transactions | During setup, save and add a transaction or save just the account | [Empty account actions](#empty-account-actions) |
| Not ready to add an account | A quiet option below the ways in opens a made-up household to look at | The same | [Example data](#example-data) |
| Finishes later | Home resumes the chosen goal or shows available starting points | The same | [First account card](#first-account-card), then the [first reminder](#first-reminder) and the [last reminder](#last-reminder) |
| First data arrives | Home fills in | The same | [Your first transactions are in](#your-first-transactions-are-in) |

The last reminder ends the sign-up reminders. While the key is pending, empty Home also offers a statement import on both clients if file storage is available.
A pending bank key that later expires can still trigger one setup tip. Only a confirmed, matching address receives details of the expired key.

The link to the key setup opens the web app at the same step, and the setup in the mobile app stays as
it was. Where the server cannot send email, or the email does not go, the app offers the phone's
share sheet with the same link; where it has no web address, neither. Asking for the email counts as
setting something up, so both reminders wait an hour after it. A link that opens one thing on Home
(this one, or the ways to start in the reminders) comes before onboarding: the page stays, through a
reload or signing in again, until the person moves on to another page.

### 3. First data to habit

```mermaid
flowchart LR
  data["First transactions"] -- "Eligible sync or import" --> email["Email: your first transactions are in"]
  data --> home["Home with a setup checklist"]
  home --> budget["First budget"]
  home --> portfolio["First portfolio"]
  home --> goal["First goal"]
  home --> card["Credit card"]
  data --> plan["No plan after 3–5 days and inactive"] --> tip["Email offering one next step"]
  budget --> alerts["Budget alerts can start"]
  data --> weekly["Weekly summary on a Monday other than the 1st"]
  data --> monthly["First monthly story, on the 1st"]
```

| Step | Web | Mobile | Message |
|---|---|---|---|
| Sees Home with data | The checklist puts the first unfinished onboarding choice on Home | The same | [Setup checklist](#setup-checklist) |
| Has no plan after three to five days | A single link to start one | The same | [Your first plan](#your-first-plan) |
| Opens a page for the first time | A short tour opens by itself on Accounts, Transactions and Budgets | None | [Page tours](#page-tours-web) |
| Has one month of spending | Transactions shows the largest spending category and offers to review missing categories | The same | [First spending insight](#first-spending-insight) |
| Fixes categories | After three alike, an offer to make it a rule | The same | [Rule suggestion](#rule-suggestion) |
| Saves a rule | Offers to update matching transactions if the rule is active | Offers to update matching transactions | [Rule apply offer](#rule-apply-offer) |
| Checks a budget | Review detected recurring payments | The same | [Recurring expense review](#recurring-expense-review) |
| Opens Bills & subscriptions | Compare two payments and inspect the series | The same | [Recurring charge change](#recurring-charge-change) |
| Plans category amounts | Suggestions in the budget wizard and category editor | First-budget review and category editor | [Budget suggestions card](#budget-suggestions-card) |
| Uses the app regularly or arrives from an AI assistant | Reports offers a read-only connection | None | [AI connections](#ai-connections-web) |
| Opens the current budget month over a category limit | Review the plan or transactions | The same | [Category over budget](#category-over-budget) |
| Saves a first budget | Confirmation on Budgets | Confirmation and an optional [budget alerts offer](#budget-alerts-offer-mobile) | [First budget saved](#first-budget-saved) |
| Opens Goals with a monthly savings shortfall | Review one contribution | The same | [Goal contribution](#goal-contribution) |
| Reaches a savings or debt target | Confirmation beside the goal | The same | [Goal reached](#goal-reached) |
| Creates a first goal | None | None | None |
| Adds a portfolio | If an account may hold the same money, a question | The same | [Is this the same money?](#is-this-the-same-money) |
| Has opened the app on three days, with data in it | None | The phone's own prompt to rate the app, at most once per version | [Store rating prompt](#store-rating-prompt-mobile) |
| Gets a first summary | None | None | [Weekly insights](#weekly-insights), [monthly story](#monthly-story) |

### 4. Regular use

```mermaid
flowchart TD
  use["Uses WonderMoney"] --> week["Monday except the 1st: weekly insights"]
  use --> home["Direct Home visit with a transaction to review"]
  home --> review["One optional weekly check-in"]
  use --> month["1st of the month: monthly story"]
  use --> day["Daily check, 09:00 Lisbon"]
  day --> budget["A budget category reaches 80% or 100%"]
  budget --> balert["Budget alert"]
  use --> card["Card payment due within 3 days"]
  card --> calert["Card payment reminder"]
  use --> imports["Keeps accounts by importing"]
  imports --> missing["Last month is missing on the 4th to 8th"]
  missing --> ireminder["Import reminder"]
```

| Step | Email | Push | In the apps |
|---|---|---|---|
| Transactions await review | None | None | [Review status](#review-status) in Latest transactions |
| A new week | [Weekly insights](#weekly-insights) unless Monday is the 1st | [Weekly review reminder](#weekly-review-reminder) on the chosen phone | [Weekly spending summary](#weekly-spending-summary) in the spending preview, otherwise the [Weekly Home check-in](#weekly-home-check-in) on an eligible visit |
| A new month | [Monthly story](#monthly-story) | None | [Monthly review in Reports](#monthly-review-in-reports) |
| Last month's statement is missing | [Import reminder](#import-reminder) | None | None |
| Creates a first budget | None | None | [Budget alerts offer](#budget-alerts-offer-mobile) |
| Views or imports a card statement | None | None | [Card reminders offer](#card-reminders-offer-mobile) |
| A budget category nears or passes its limit | [Budget alert](#budget-alert) | [Budget push](#budget-push) | [Home insights](#home-insights), and the budget itself |
| A card payment is close | [Card payment reminder](#card-payment-reminder) | [Card payment push](#card-payment-push) | The card on Home shows the due date |
| An account could fall below zero | None | None | [Account forecast shortfall](#account-forecast-shortfall) |
| A total or chart lacks exchange rates | None | None | [Unconverted amounts and FX notices](#unconverted-amounts-and-fx-notices) |
| Spending is unusual | None | None | [Home insights](#home-insights) |

### 5. Something broke

```mermaid
flowchart TD
  conn["Enable Banking connection"] --> ending["Access ends within 7 days"]
  conn --> revoked["Bank ended it early"]
  conn --> failing["Failing for 2 days"]
  conn --> firstfail["The first sync failed"]
  conn --> cancelled["Consent not finished"]
  ending --> alert["Email, push and banner"]
  revoked --> alert
  failing --> alert
  alert --> reconnect["Reconnect"]
  ending -- "nobody acts" --> ended["Access has ended: banner, and one email 3 to 6 days later"]
  ended --> reconnect
  firstfail -- "Eligible failure" --> recovery["Recovery email, 1 hour later"]
  cancelled --> notice["Notice on screen only"]
  key["Bank key setup"] -- "first refusal or unknown ID after retries" --> retry["Check the application, retry or continue another way"]
  retry -- "second manual failure" --> checks["More checks and alternatives"]
  key -- "lapses at 7 days" --> lapse["Optional email if the household has no data"]
  imp["Import"] --> ifail["Stops with an error"]
  ifail --> iscreen["Format guidance"]
  imp --> review["Unfinished review on web Home for up to 48 hours"]
  ifail --> empty["First import, still no data"]
  review --> empty
  empty --> help["One recovery email after a quiet hour"]
```

| What broke | What the person is told | If they do nothing |
|---|---|---|
| Enable Banking access ends soon | [Bank connection alert](#bank-connection-alert) at 7 days and in the last day, [push](#bank-push), [banner](#bank-alert-banner) | From the end date the [banner](#bank-alert-banner) says the access ended, until they reconnect, remove the connection, close its accounts or dismiss it. One [email](#bank-connection-alert) three to six days after the end, and no push |
| The bank ended access early | One alert, push and banner | The banner stays, also past the original end date. No second email |
| Syncs failing for 2 days | One alert, push and banner, if it is something the person can act on or the bank is not answering | The banner stays until dismissed or fixed |
| Syncs failing for another reason | Nothing by email or push. The [account sync badge](#account-sync-badge) turns old after a day | Nothing |
| The first sync after connecting failed | [Bank recovery](#bank-recovery) email an hour later for eligible failures | Nothing more |
| The bank stopped sharing one account | [Account bank unavailable notice](#account-bank-unavailable-notice) with the date and a next step | Stays until the bank gives access again |
| Enable Banking refused an inactive application | [Bank application inactive notice](#bank-application-inactive-notice) | They cannot connect a bank with that application |
| Enable Banking refused a key that worked before | [Bank key refused notice](#bank-key-refused-notice) | They cannot connect a bank until they replace the key |
| The person left the bank's page before finishing | A [notice](#bank-connection-result) only if the bank redirects them back | Nothing by email: no connection was made |
| The key is refused or the application ID is unknown | [Bank key troubleshooting](#bank-key-troubleshooting) after the first failed check, with more help after two manual failures | Automatic retries never count |
| The bank key was never activated | [Waiting bank key card](#waiting-bank-key-card), and the [first reminder](#first-reminder) if sign-up was recent | The key lapses after 7 days. [Bank key lapse rescue](#bank-key-lapse-rescue) can offer a statement import or a fresh key |
| An import failed or was left unfinished | [Import help and resume](#import-help-and-resume) on the import screen and web Home | [Import recovery](#import-recovery) after an hour if the first import left them without data |

### 6. Going quiet and coming back

```mermaid
flowchart LR
  last["Last day of use"] --> regular["Weekly, monthly and alerts go on"]
  last --> manual["14 to 21 days later, manual or imported data and no news"]
  manual --> due{"Import reminder due within five days?"}
  due -- "yes" --> reminder["Leave room for the import reminder"]
  due -- "no" --> checkin["Quiet check-in"]
  checkin --> back["Comes back"]
  last --> quiet["21 to 35 days later"]
  quiet --> new{"New transactions since?"}
  new -- "yes" --> away["While you were away"]
  new -- "no" --> none["No news email"]
  away --> back
  regular --> back
```

| Step | What happens |
|---|---|
| Stops opening the apps | Nothing changes: the weekly, monthly and alert emails go on, as they do not look at use |
| 14 to 21 days without use | A [quiet check-in](#quiet-check-in) for someone who adds transactions by hand or imports them, with no bank sync, new transactions or [import reminder](#import-reminder) due within five days |
| 21 to 35 days without use | One [While you were away](#while-you-were-away) email, only if their own accounts have new transactions. On day 21 this takes priority. The two emails share one six-month limit |
| After day 35 | The server forgets the day they last used WonderMoney. No further inactivity emails |
| Keeps accounts by importing and stopped | The [import reminder](#import-reminder) stops after two in a row without an answer |
| Has no data at all | No further sign-up reminders after the [last reminder](#last-reminder). A [key lapse](#bank-key-lapse-rescue) can still trigger its own message |
| Comes back | On the first visit after at least 30 days on this device, Home may offer a [transaction review](#return-review). No extra email or push |

### 7. Household

```mermaid
flowchart LR
  owner["Owner or admin invites"] --> mail["Invitation email, 7 days"]
  mail --> newp["New person signs up"]
  mail --> old["Someone with an account confirms"]
  mail -- "Invalid or unavailable" --> stop["No change to membership"]
  newp --> welcome["Welcome, naming the household"]
  newp --> accepted["Email to the inviter"]
  old --> accepted
  newp --> guide["Optional guide to the current role"]
  old --> guide
  guide --> member["Member"]
  member --> share["Shares an account"]
  member --> same["Links a bank account already there"]
  same --> shared["Email to the member who had it"]
  member --> leave["Leaves"]
  member --> removed["Is removed"]
  removed --> remmail["Email to the removed member"]
```

| Step | The person acting | The others |
|---|---|---|
| Invites someone | Sees the pending invitation in Settings, can resend or cancel it | [Household invitation](#household-invitation) to the person invited |
| Opens the invitation | [Invitation check](#invitation-check) before joining | None |
| Accepts | [Household guide](#household-guide) in the app. [Welcome](#welcome), only if the account is new | [Household invitation accepted](#household-invitation-accepted) to the person who invited them |
| Shares an account | The account owner or household owner chooses who can view or edit | No email. A [read-only notice](#read-only-access) explains restrictions |
| Links a bank account another member already has | [Joint account question](#joint-account-question): use that one or add a copy | [Account shared](#account-shared) to the member who had it, if that one is used |
| Leaves | A non-owner leaves and signs out on that client | None |
| Is removed | Loses access at once. The server attempts to sign them out everywhere and sends [Removed from household](#removed-from-household) by email | None |
| Changes a role or hands over ownership | A short confirmation on screen | None |

### 8. Account and security

```mermaid
flowchart TD
  acc["Account"] --> change["Password, passkey or two-factor changed"]
  acc --> device["Sign-in from a new kind of device"]
  change --> sec["Security email"]
  device --> sec
  acc --> forgot["Forgot the password"]
  forgot --> reset["Password reset email"]
  reset --> sec
  acc --> token["API token close to its end"]
  token --> tmail["Token email"]
  acc --> export["Asks for a data export"]
  export -- "Stored successfully" --> ready["Export ready email"]
  export -- "No storage" --> download["Download on web"]
```

| Step | Message |
|---|---|
| Needs a second factor | [Two-factor challenge](#two-factor-challenge) before sign-in completes |
| Signs in with a password on the web, without a passkey | [Passkey offer](#passkey-offer-web), once |
| Opens a pairing link or scans a pairing code on the phone | [Mobile pairing confirmation](#mobile-pairing-confirmation) before sign-in |
| Signs in from a new kind of device | [Security email](#security-emails) |
| Changes the password, adds or removes a passkey, turns two-factor on or off | [Security email](#security-emails) |
| Forgets the password | [Password reset](#password-reset), then a security email once it is changed |
| Has an API token about to end | [API token expiring](#api-token-expiring) |
| Asks for a copy of their data | [Export status](#export-status) in Settings → Privacy. [Data export ready](#data-export-ready) only for a successful stored export |

### 9. Leaving

```mermaid
flowchart TD
  mail["An optional email"] --> foot["Unsubscribe link"]
  mail --> button["The mail app's own button"]
  foot --> page["Page that asks to confirm"]
  page --> cat["That category off"]
  button --> cat
  settings["Settings"] --> cat
  settings --> all["All optional emails paused"]
  settings --> delete["Delete the account"]
  delete --> bye["Email: account deleted"]
```

| Step | What happens |
|---|---|
| Presses unsubscribe in an email | The [unsubscribe confirmation](#unsubscribe-confirmation-web) names the category. Nothing changes until they confirm. No sign-in needed; the link works for 30 days |
| Uses the mail app's own unsubscribe button | That category goes off at once |
| Pauses all optional email | All eight categories stop. [Notification settings](#notification-settings) keep the individual choices |
| Turns push off | Each push category has its own switch, only in the mobile app |
| Deletes the account | Asked to confirm on screen, then [Account deleted](#account-deleted) to the old address. The team gets [an alert](#sign-up-and-account-deletion-alerts) |

No message tries to keep someone who is leaving, and none asks why.

### 10. Self-hosted

```mermaid
flowchart TD
  server["New server"] --> setup["Setup page: first account"]
  setup --> list["What is on and what is off"]
  list --> e{"Email provider?"}
  e -- "no" --> log["No email leaves the server"]
  e -- "yes" --> inbox{"Support inbox?"}
  inbox -- "no" --> noreply["No invitation to reply, no team alerts, no feedback form"]
  inbox -- "yes" --> full["As the hosted service"]
  list --> f{"File storage?"}
  f -- "no" --> noimport["No statement import offered, no import reminder or recovery, no export email"]
```

| Without | What changes |
|---|---|
| An email provider | Nothing is delivered. The reminders to start, bank key lapse rescue, first data, first plan, quiet, import reminder, import recovery, monthly story, card payment, API token, household invitation accepted, removed from household and account deleted emails are not even prepared. With a web address the mobile app offers to share the [bank key setup link](#bank-key-setup-link) instead of emailing it. The others (welcome, password reset, security, invitations, budget alerts, weekly insights, bank alerts and so on) are written in full to the server's log, links included |
| A support inbox (`SUPPORT_EMAIL`) | Emails do not invite a reply, the team alerts are only logged, and the feedback form is not offered |
| File storage | Statement import is not offered, so the reminders leave that step out and neither import reminders nor import recovery emails go. Web streams an export directly. Mobile directs the person to the web app. Neither sends an export email |
| A push setup | Nothing to set up: push is always available, and off until a person turns a category on |
| Email confirmation (`AI_REQUIRES_VERIFIED_EMAIL`) | AI features do not wait for a confirmed address. Even where it is on, no confirmation email goes at sign-up and the tips and import reminder do not wait for it; an AI feature can ask for confirmation. Reconnecting an older account with an unverified login can also send a link, independently of AI |
| The scheduler | The worker registers periodic checks only with `PGBOSS_SCHEDULE` enabled. An eligible failed initial sync queues [bank recovery](#bank-recovery) directly with a one-hour delay. It still needs a running worker |

A self-hosted server also shows the [first server setup](#first-server-setup-web) page.

## When messages meet

The periodic checks below use the schedules in `apps/api/src/jobs/worker.ts`. Times are when jobs are due.
Delivery depends on the worker, eligibility and provider. Four rules apply across messages.

- **Monday the 1st** (`jobs/financial-emails.coordinator.ts`,
  `services/email/financial-email-user-worker.service.ts`). When the 1st of a month in Lisbon time
  is a Monday (for example, Monday 1 February 2027), [weekly insights](#weekly-insights) is skipped
  so the [monthly story](#monthly-story) is the only summary sent that morning.
- **The weekly limit** (`withinOptionalEmailWeeklyCap` in
  `apps/api/src/services/email/recent-optional-email.ts`). Non-urgent optional emails stop once a
  person has received three optional emails in the past seven days. Jobs reserve a slot before
  sending, so two jobs cannot both take the last one. Failed or suppressed deliveries free the
  slot. An uncertain outcome counts in case the message arrived. The limit applies to
  [first reminder](#first-reminder), [last reminder](#last-reminder),
  [bank key lapse rescue](#bank-key-lapse-rescue),
  [your first transactions are in](#your-first-transactions-are-in), [your first plan](#your-first-plan),
  [quiet check-in](#quiet-check-in), [while you were away](#while-you-were-away), [import reminder](#import-reminder),
  [budget alert](#budget-alert) (email only; [budget push](#budget-push) is never suppressed),
  [weekly insights](#weekly-insights) and [monthly story](#monthly-story).
  [Bank connection alert](#bank-connection-alert), [bank recovery](#bank-recovery),
  [import recovery](#import-recovery) and [card payment reminder](#card-payment-reminder) are exempt from being blocked because missing them
  can cost the person data or money, though when sent they still count toward the seven-day total
  for non-urgent emails. Always-sent emails (including [welcome](#welcome), security, password,
  confirmation, export, bank key setup link, invitation, invitation accepted, account shared,
  removed from household, API token and account deleted) never count and are never blocked, and push never counts.
- **The three-day rule** (`noOptionalEmailSince` in
  `apps/api/src/services/email/recent-optional-email.ts`). The
  [import reminder](#import-reminder), [bank key lapse rescue](#bank-key-lapse-rescue),
  [your first plan](#your-first-plan), [quiet check-in](#quiet-check-in) and [while you were away](#while-you-were-away) never go
  within three days of another optional email. Always-sent emails and push do not count.
- **Around the import reminder.** The check-in leaves room for a reminder due today or in the next five days.
  The reminder waits 30 days after either quiet email.

The [last reminder](#last-reminder) waits two days after the first one, and records
`appuser.last_activation_email_at` so the activation reminders, first-plan tip and manual emails never reach
the person again, even after `sent_email` rows are purged at 30 days. It and the
[first reminder](#first-reminder) also wait an hour after the person asks for the
[bank key setup link](#bank-key-setup-link), as after any other step of setting up.
There is no per-day cap below the rolling weekly limit of three optional emails.

| When | Regular time | Messages |
|---|---|---|
| Every 15 minutes | At 00, 15, 30 and 45 minutes past the hour (`*/15 * * * *`) | First reminder, last reminder |
| Every 15 minutes | At 07, 22, 37 and 52 minutes past the hour (`7-59/15 * * * *`) | Your first transactions are in and Your first plan |
| Every 15 minutes | At 12, 27, 42 and 57 minutes past the hour (`12-59/15 * * * *`) | Import recovery |
| Every day | 08:00 UTC | Bank connection alert, email and push, and bank key lapse rescue email |
| Every day | 09:00 Lisbon | Budget alert, email and push |
| Every day | 09:00 UTC | Card payment reminder, email and push; API token expiring |
| Mondays | 09:00 Lisbon | Weekly insights (skipped when the Monday is the 1st of the month in Lisbon time) |
| The 1st | 09:00 Lisbon | Monthly story |
| Every day | 14:30 Lisbon | Quiet check-in or While you were away |
| The 4th to the 8th | 15:30 Lisbon | Import reminder |

What can still reach one person on the same day:

| Together | Why it can happen |
|---|---|
| A budget alert with either summary | Both run at 09:00 Lisbon while the person is still under the weekly limit of three optional emails |
| A bank alert, a budget alert and a card reminder | Three separate daily checks within about an hour; bank alerts and card reminders are exempt from the weekly limit |
| Several card reminders | One per card statement, not one per person, and exempt from the weekly limit |
| Email and push about the same event | Each mobile push switch shows the matching email status. With both on, both can arrive. The weekly email limit never blocks push |
| Welcome and the first reminder | About an hour apart on the day of sign-up; welcome is an always-sent email and does not count toward the weekly limit |
| Bank or import recovery and any other email | Bank recovery waits an hour after the final failure. Import recovery waits for a quiet hour. Both are exempt from the weekly limit |
| "Your first transactions are in" and a summary or alert | It waits for the person to stop, not for other emails, while under the weekly limit |
| An email sent by hand and any of these | Manual emails follow the 90-day rule below and count toward the three-day and weekly limits only if recorded in `sent_email` |

## The catalogue

Every entry has the same nine fields. "None" and "not measured" are answers, not gaps.

**Languages.** "All six" means English (`en`), Portuguese (`pt`), Spanish (`es`), Italian (`it`),
French (`fr`) and German (`de`). Both apps, emails and push notifications support all six. Emails and
their links into the web app use the language of the person's account unless the entry says otherwise.

**How we know it works.** Opening an email is never tracked. For optional emails the API records
provider-accepted sends as `comms_email_sent` (`campaign`, `category`, `locale`), and both the web
and mobile apps count visits that came from a link in one as `email_link_opened` with the email's
campaign name, unless the person turned usage analytics off. The query is
[`docs/analytics/email-campaigns.sql`](analytics/email-campaigns.sql). Push notifications record
provider-accepted sends as `comms_push_sent` on the server and `push_offer_shown`,
`push_category_toggled` and `push_notification_opened` in the mobile app. Key in-app nudges record
`in_app_nudge_interacted` (`shown`, `clicked`, `dismissed` and, for the first spending insight, recurring review and return review, `completed`) on web and mobile. All events are in
[`docs/analytics-events.md`](analytics-events.md).

**Code.** Email templates are in `packages/react-email/src/templates/`. Paths that start with
`services/` or `jobs/` are under `apps/api/src/`.

### Emails that are always sent

They have no unsubscribe link and no switch. Each says at the bottom why the person got it.

| Message | Why | When |
|---|---|---|
| [Welcome](#welcome) | Say the account is ready and how to start | At sign-up |
| [Confirm your address](#confirm-your-address) | Prove the address is theirs | On request |
| [Password reset](#password-reset) | Let them back in | On request |
| [Security emails](#security-emails) | Warn of a change to how they sign in | At once |
| [Data export ready](#data-export-ready) | Their file is waiting | When it is done |
| [Bank key setup link](#bank-key-setup-link) | Continue the bank key setup in a browser elsewhere | On request |
| [API token expiring](#api-token-expiring) | Avoid a connection stopping by surprise | Within the final week |
| [Household invitation](#household-invitation) | Bring someone into a household | When invited |
| [Household invitation accepted](#household-invitation-accepted) | Tell the inviter who joined and let them share accounts | When an invitation is accepted |
| [Account shared](#account-shared) | Say who else now sees an account | When it happens |
| [Removed from household](#removed-from-household) | Tell a removed member they lost access and were signed out | When removed by an owner or admin |
| [Account deleted](#account-deleted) | Confirm it is done | After deletion |

#### Welcome

| Field | |
|---|---|
| Purpose | Say the account is ready, show the three ways to add a first account, and invite a reply |
| Audience and conditions | Everyone who creates an account. Someone who joined a household by invitation gets a version that names the household's owner and skips the "how to start" steps |
| Timing and frequency | Once, right after the account is created. Not tried again if it fails |
| Never when | The demo account |
| Consent | None needed: about the account |
| Action | Add your first account (opens Accounts), or open the app for a household member |
| Languages | All six |
| How we know it works | [Welcome reporting](analytics/welcome.md) separates `welcome:v1` provider outcomes, signed-in web visits from the button (`email_link_opened` with `welcome_setup` or `welcome_home`, subject to analytics choices) and first-week financial accounts and booked transactions across entry points. Opening the email itself is never tracked. |
| Code | Template `welcome`; `services/email/welcome-email.service.ts` |

#### Confirm your address

| Field | |
|---|---|
| Purpose | Check that the address belongs to the person |
| Audience and conditions | Someone with an unverified address who presses "Send confirmation email" (or "Resend") on the notice shown when they use an AI feature on a server with `AI_REQUIRES_VERIFIED_EMAIL`, or who reconnects an older account |
| Timing and frequency | At once, on each request |
| Never when | Automatically at sign-up (even when `AI_REQUIRES_VERIFIED_EMAIL` is on) |
| Consent | None needed: about the account |
| Action | Confirm email address |
| Greeting | The first name on the profile, or the sign-up name if there is no first name yet |
| Languages | All six |
| How we know it works | Private. In synthetic `auth-email-language.better-auth.test.ts`, following the link leaves the address unverified until the recipient submits the confirmation form. Do not track verification links or decisions. |
| Code | Template `email-verification`; `services/auth/better-auth.ts` |

#### Password reset

| Field | |
|---|---|
| Purpose | Let someone choose a new password |
| Audience and conditions | Someone asked for it on the sign-in page, and the address has an account. The page answers the same either way |
| Timing and frequency | At once, on each request |
| Never when | The address has no account |
| Consent | None needed: asked for |
| Action | Choose a new password. Using it signs the account out everywhere |
| Greeting | The first name on the profile, or the sign-up name if there is no first name yet |
| Languages | All six |
| How we know it works | Private. Synthetic `password-reset-sessions.better-auth.test.ts` checks that the new password works and previous sessions end, including a paired phone. An invalid token leaves sessions intact. Keep recovery activity out of analytics. |
| Code | Template `password-reset`; `services/auth/better-auth.ts` |

#### Security emails

| Field | |
|---|---|
| Purpose | Let the person notice a change they did not make |
| Audience and conditions | One of seven things happened: a sign-in from a new kind of device; password changed; password added to an account that had none; two-factor turned on; two-factor turned off; passkey added; passkey removed. A "kind of device" is a browser on a system, or the mobile app on iOS or Android |
| Timing and frequency | At once, once per event. A device counts as new again after 30 days without use. After the first device, an unknown device always triggers an alert. Not tried again if it fails |
| Never when | The demo account; the first device when establishing the baseline, even if unknown |
| Consent | None needed: about the account's safety |
| Action | Open the security settings. The email says what to do if it was not them |
| Languages | All six |
| How we know it works | Private. Synthetic `security-emails.better-auth.test.ts` checks one warning for a new browser and one for a password change. `security-alerts.integration.test.ts` covers second factors and passkeys. Whether someone recognized or acted on an alert stays private. |
| Code | Template `security-alert`; `services/email/security-email.service.ts`, `services/auth/security-alerts.ts`, `services/auth/sign-in-device.service.ts` |

#### Data export ready

| Field | |
|---|---|
| Purpose | Say the file they asked for can be downloaded |
| Audience and conditions | The person who asked for the export, on a server with file storage |
| Timing and frequency | When the file is ready, once per export. The file stays for 24 hours |
| Never when | The export failed or the server has no file storage (download directly on web) |
| Consent | None needed: asked for |
| Action | Download your data (opens the privacy settings) |
| Languages | All six |
| How we know it works | Private. Synthetic `data-export.service.test.ts` checks archive readiness, expiring access, and one-time streaming without file storage. `data-export.http.test.ts` downloads the ZIP and denies another member access. Keep download activity private. |
| Code | Template `data-export-ready`; `services/data-export/data-export.service.ts` |

#### Bank key setup link

| Field | |
|---|---|
| Purpose | Let someone setting up a bank key in the mobile app carry on in a browser elsewhere, at the same step. An offer, never a need: every step works on the phone |
| Audience and conditions | Someone who presses "Email me a link to finish on a computer" in the mobile app's key setup, on a server that has an email provider, a web address and Enable Banking on. It goes to the account's own address, confirmed or not, and the link gives no access without signing in |
| Timing and frequency | At once, on each request: up to five an hour and ten a day for each account, three a day while its address is not confirmed. A send the provider refused does not count, up to twenty attempts a day |
| Never when | The demo account; a household viewer; the server cannot send it (the app offers the share sheet instead) |
| Consent | None needed: asked for |
| Action | A secondary action emails a link to the current step. Sign in with the same account to resume it. A lapsed certificate needs replacing first. The phone stays on the same step |
| Languages | All six |
| How we know it works | The [handoff query](analytics/bank-key-handoff.sql) counts each mature requester once. `bank_key_setup_link_requested` precedes provider acceptance. A matching signed-in web `bank_key_setup_link_opened` requires usage analytics. `bank_key_setup_step_viewed` is an impression. Only a later `bank_key_activated` within the attempt counts toward `activated_after_open`. Service objections, lapse and replacement limit [seven-day attribution](analytics/bank-key-handoff.md). Synthetic `bank-key-handoff.test.mjs` checks ordering and retries. Delivery and a device switch remain unknown. |
| Code | Template `bank-key-setup-link`; `services/email/bank-key-setup-link-email.service.ts`, `apps/mobile/src/features/banking/bank-key-handoff-action.tsx` |

#### API token expiring

| Field | |
|---|---|
| Purpose | Give time to replace a token before a connection stops |
| Audience and conditions | The owner of a personal API token that ends within seven days, while they are an active member of the household |
| Timing and frequency | Checked every day at 09:00 UTC. Once per token |
| Never when | The token was revoked; the server has no email provider |
| Consent | None needed: about the account |
| Action | Open API tokens |
| Languages | All six |
| How we know it works | Private. Synthetic `api-token-expiry.worker.test.ts` checks one reminder per eligible expiry, suppression after revocation or loss of membership, and no send without a provider. Replacement and continued token use stay private. |
| Code | Template `api-token-expiry`; `jobs/api-token-expiry.worker.ts` |

#### Household invitation

| Field | |
|---|---|
| Purpose | Invite someone into a household |
| Audience and conditions | The address an owner or admin typed |
| Timing and frequency | At once, and again on each resend. The link lasts seven days |
| Never when | The address is the demo account or the inviter's own; the household is full |
| Consent | None from the person invited: a member asked for it, and they may have no account |
| Action | Accept the invitation |
| Languages | All six, in the language of the person who invites |
| How we know it works | `household_invite_sent` and `household_invite_accepted` |
| Code | Template `household-invite`; `services/household/household-invite.service.ts` |

#### Household invitation accepted

| Field | |
|---|---|
| Purpose | Tell the person who sent an invitation that it was accepted, and let them choose private accounts to share |
| Audience and conditions | The member who sent (or last resent) the invitation, once the invited person joins, whether by creating a new account or confirming from an existing one |
| Timing and frequency | Once, right after the invitation is accepted. Not tried again if it fails |
| Never when | The demo account; the inviter's account is no longer active; the server has no email provider |
| Consent | None needed: about the household |
| Action | Choose accounts to share (opens Accounts) |
| Languages | All six |
| How we know it works | The service event `household_invite_accepted` records joining before this notice. Synthetic `household-lifecycle-emails.test.ts` checks the inviter notified and `account-shares.http.test.ts` checks effective access after a share. Keep subsequent sharing choices private. |
| Code | Template `household-invite-accepted`; `services/household/household-invite.service.ts` |

#### Account shared

| Field | |
|---|---|
| Purpose | Tell the owner of an account that another member now sees it |
| Audience and conditions | A member linked the same bank account and chose read access to an existing private account. The email goes to its owner |
| Timing and frequency | Queued once per share. Retry a temporary provider refusal using the same share key |
| Never when | A separate copy or a settings change. The worker skips a removed share or account, an account now shared with everyone, or either person no longer active in that household |
| Consent | None needed: about who sees their data |
| Action | Review who sees this account |
| Languages | All six |
| How we know it works | Private. Synthetic `account-share-notice.worker.test.ts` checks one owner notice and suppresses stale shares. `account-shares.http.test.ts` checks what each member can actually see. An owner review stays private. |
| Code | Template `account-shared`; `jobs/account-share-notice.worker.ts` |

#### Removed from household

| Field | |
|---|---|
| Purpose | Tell a removed member they lost access to the household. Confirm sign-out only when all sessions ended successfully |
| Audience and conditions | A member removed from a household by an owner or admin |
| Timing and frequency | Once, right after the removal is saved. Not tried again if it fails |
| Never when | The member left voluntarily, has a demo or inactive account, or the server has no email provider |
| Consent | None needed: about the account |
| Action | None |
| Languages | All six |
| How we know it works | Private. Synthetic `household-lifecycle-emails.test.ts` checks forced removal, voluntary departure and failed session revocation. `household-leave-bank-sync.test.ts` checks the removed member’s bank stops syncing into the household. Receipt stays private. |
| Code | Template `household-member-removed`; `services/household/household-membership.service.ts` |

#### Account deleted

| Field | |
|---|---|
| Purpose | Confirm the deletion and say what happens to the data |
| Audience and conditions | Someone who deleted their account, at the address it had |
| Timing and frequency | Once, right after. Not tried again if it fails |
| Never when | The demo account; the server has no email provider |
| Consent | None needed: about the account |
| Action | None |
| Languages | All six |
| How we know it works | The existing service event `account_deleted` counts deletions subject to service objections. Synthetic `account-deletion-confirmation-email.test.ts` checks one confirmation after commit, none on rollback and no send without a provider. Leave receipt private. |
| Code | Template `account-deleted`; `services/account/account-deletion.service.ts` |

### Optional emails

All are on until the person turns them off, in Settings or from the email itself. Each carries an
unsubscribe link for its own category. "Pause all" stops all of them. None goes to a deleted
account.

| Message | Category people see | Why | When |
|---|---|---|---|
| [First reminder](#first-reminder) | Tips to get started | Help someone who has not started | About an hour after sign-up |
| [Last reminder](#last-reminder) | Tips to get started | End the sign-up reminders | Two to five days later |
| [Bank key lapse rescue](#bank-key-lapse-rescue) | Tips to get started | Offer an alternative when a key expires | After 7 days without activation |
| [Your first transactions are in](#your-first-transactions-are-in) | Tips to get started | Bring them back to look | An hour or more after the first data |
| [Your first plan](#your-first-plan) | Tips to get started | Offer one step based on onboarding | Three to five days after first data |
| [Quiet check-in](#quiet-check-in) | Tips to get started | Review the month on Home | After 14 to 21 days |
| [While you were away](#while-you-were-away) | Tips to get started | Say what is new after an absence | After 21 to 35 days |
| [Import reminder](#import-reminder) | Import reminders | Keep imported accounts up to date | The 4th to the 8th |
| [Budget alert](#budget-alert) | Budget alerts | Warn before a budget runs out | Daily check |
| [Weekly insights](#weekly-insights) | Weekly insights | Last week in short | Mondays |
| [Monthly story](#monthly-story) | Monthly money story | Last month in short | The 1st |
| [Bank connection alert](#bank-connection-alert) | Bank connection alerts | Keep the data coming | Daily check |
| [Import recovery](#import-recovery) | Account recovery emails | Help after an unfinished first import | After an hour |
| [Bank recovery](#bank-recovery) | Account recovery emails | Rescue a first connection that failed | An hour after |
| [Card payment reminder](#card-payment-reminder) | Card payment reminders | Avoid a missed payment | Up to three days before |

The two reminders to get started, the bank key lapse rescue, the first data and first plan emails,
both quiet emails, the import reminder and import recovery go on the same schedule whether or not
the address is confirmed. The quiet check-in always opens Home with the same generic invitation.
Import recovery always gives general CSV tips and links to Home.
For the remaining tips and the import reminder, only a login that has verified the delivery address gets the
personal version. If the login is missing, unverified or has a different address, the email
gives a general tip in the same language.
It leaves the name out of the greeting and To header and keeps activity, setup progress and
account identifiers out of the message and links. The category unsubscribe still works.
None of these emails asks for verification, even when AI requires it. See
`services/email/lifecycle-email.ts` for the address check and fallback links.

A batch can take several minutes. Before claiming a first or last reminder, first-data email,
quiet email or import reminder, the worker checks the person's eligibility and reads the details
for the links again. If the delivery address changed, the worker skips that person for this run.

#### First reminder

| Field | |
|---|---|
| Purpose | Help someone who signed up and has no data yet, with the step that fits where they stopped |
| Audience and conditions | Signed up between one hour and four days ago, may change the household, and nobody in it has a bank account linked, a transaction (even hidden) or a linked portfolio. Private accounts count. If accounts exist, at least one must be open and writable by this person. For a confirmed address, the reminder covers a pending bank key they still need, the first transactions for empty accounts or adding a first account |
| Timing and frequency | Checked every 15 minutes, and not while they were setting something up in the last hour, asking for the [bank key setup link](#bank-key-setup-link) included. Once ever, whichever version |
| Never when | Three optional emails already went in the last seven days; `appuser.last_activation_email_at` is set; a household viewer; the demo |
| Consent | Email category `GROWTH`, on by default |
| Action | An unconfirmed address gets a general tip to open the app and connect a bank, import a statement (when file storage is available) or add an account by hand, without setup details. A confirmed address gets the next step for that person. For an empty manual account, the button opens the transaction form with the account selected. A second link opens statement import when file storage is available. Both links survive sign-in. A waiting bank key links to setup, with a second link to import a statement, which needs no key, when file storage is available. The first-account version for confirmed addresses suggests comparing a plan from a calculator or guide with a month of spending. Everyone receiving that version sees the suggestion. No analytics data selects the copy |
| Languages | All six |
| How we know it works | `activation_email_sent` with the version sent. The general tip always uses `activation_first_account` to keep setup progress out of the link. We count `comms_email_sent` and `email_link_opened` with campaign `activation_bank_key_waiting`, `activation_first_transactions` or `activation_first_account`. See the before and after comparison in [`activation-reporting.md`](analytics/activation-reporting.md) |
| Code | Template `bank-key-waiting-nudge`, template `first-transactions-nudge`, template `activation-nudge`, template `lifecycle-tip`. `services/email/activation-nudge.service.ts` |

#### Last reminder

| Field | |
|---|---|
| Purpose | One last offer of help getting started |
| Audience and conditions | Got the first reminder two to five days ago, signed up at least three days ago, and still sees no transaction or trade, their own or shared with them |
| Timing and frequency | Checked every 15 minutes, after an hour without setting anything up. Once ever; stamps `appuser.last_activation_email_at` so the promise outlasts the 30-day `sent_email` purge |
| Never when | Three optional emails already went in the last seven days; `appuser.last_activation_email_at` is already set; they ever had data of their own, even if deleted; a sync or import is running; a household viewer; the demo |
| Consent | Email category `GROWTH`, on by default |
| Action | Open the app to enter a purchase by hand. For a confirmed address, open the appropriate setup step, leading with a statement import when available |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `activation_last_reminder` |
| Code | Template `last-activation-nudge`, template `lifecycle-tip`. `services/email/last-activation-nudge.service.ts` |

#### Bank key lapse rescue

| Field | |
|---|---|
| Purpose | Help the person get started after a pending key expires |
| Audience and conditions | The person's own pending Enable Banking key lapsed after seven days. The household still has no transactions or trades, including in private accounts |
| Timing and frequency | At the daily 08:00 UTC bank sweep that removes the key. Once per lapse, at most once per person in 90 days. Delivery details expire after 30 days and the claim lasts 90 days |
| Never when | An active or replacement key, previous personal data, an import or sync in progress, another optional email in three days or three in seven days. No demo, viewer, inactive account or server without an email provider |
| Consent | Email category `GROWTH`, on by default. Pause all and the category unsubscribe both stop it. After claiming the email, check that the login has confirmed the exact delivery address. A missing, mismatched or unverified login still gets a general tip, with no name, identifiers or setup details |
| Action | The general tip opens Home. A confirmed match gets the expiry explanation and links to import a statement or start a fresh key. Without file storage it only offers a fresh key |
| Languages | English, Portuguese, Spanish, Italian, French and German |
| How we know it works | `bank_key_setup_abandoned` records the lapse. `comms_email_sent` and `email_link_opened` use campaign `bank_key_lapse_rescue` for the detailed email and campaign `activation_first_account` for the general tip |
| Code | Template `bank-key-lapse-rescue`, template `lifecycle-tip`, `jobs/bank-sync-alert.worker.ts`, `services/email/bank-key-lapse-rescue.service.ts` |

#### Your first transactions are in

| Field | |
|---|---|
| Purpose | Explain how to check transactions against a statement. A confirmed address also gets transaction and account or portfolio counts and the earliest date. Never an amount |
| Audience and conditions | A successful bank sync or their own file import brought visible booked transactions or trades to their own accounts or portfolios in a regular household they still belong to |
| Timing and frequency | At least an hour after the last row arrived and after an hour with no activity the server recorded; at most four days after the first data. Once ever |
| Never when | Three optional emails already went in the last seven days; a sync or import is still running, they had earlier data (even deleted), everything was typed by hand, or the account is the demo |
| Consent | Email category `GROWTH`, on by default |
| Action | Open the app. A confirmed address gets a direct link to transactions or a portfolio |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `first_data` |
| Code | Template `first-data`, template `lifecycle-tip`, `services/email/first-data-email.service.ts`, `jobs/first-data-email.queue.ts` |

#### Quiet check-in

| Field | |
|---|---|
| Purpose | Offer a two-minute look at the month on Home. The same invitation goes to any address, with no name, amounts, activity details or account links |
| Audience and conditions | Last used the app or API 14 to 21 days ago. They own an open manual or imported account with a visible booked transaction in a regular household where they can make changes. Credit cards count |
| Timing and frequency | Checked every day at 14:30 Lisbon. At most one quiet email every six months, shared with [While you were away](#while-you-were-away) |
| Never when | A bank is linked to an open account of theirs or needs attention, there is [news](#while-you-were-away), an import or sync is running, or an import reminder is due today or within five days. Also skips the demo, viewers, anyone with no known last use and anyone with an optional email in the last three days or three in the last seven |
| Consent | Email category `GROWTH`, on by default. Turning off tips clears the day of last use |
| Action | Open Home |
| Languages | All six |
| How we know it works | `comms_email_sent` on provider acceptance and `email_link_opened` with campaign `quiet_check_in` |
| Code | Template `quiet-check-in`, `services/email/quiet-email.service.ts`, `services/email/import-reminder.service.ts` |

#### Your first plan

| Field | |
|---|---|
| Purpose | Help someone start a plan with one suggestion and no amounts |
| Audience and conditions | A booked transaction arrived in their own account in a household they can edit. They have no visible budget and no goal or portfolio in any current household |
| Timing and frequency | Once ever, three to five days after their first data arrived. At least 24 hours without activity. Last use is recorded by UTC day, so today, yesterday and unknown dates are excluded |
| Never when | They paused optional email, turned off tips, received a last-reminder promise, had another optional email in three days or reached three in seven days. Also excluded during a sync or import, in the demo or without an email provider |
| Consent | Email category `GROWTH`, on by default |
| Action | Open Home for the next step. For a confirmed address the first saved choice opens budget setup with spending suggestions, portfolio creation, goal creation or adding a card. Skip an existing card. Default to budget setup |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `goal_first_plan` |
| Code | Template `goal-first-plan`, template `lifecycle-tip`, `services/email/goal-first-plan.service.ts`, `jobs/first-data-email.worker.ts` |

#### While you were away

| Field | |
|---|---|
| Purpose | Explain how categories affect spending reports. A confirmed address also gets the number of new transactions and accounts involved. Never an amount or account name |
| Audience and conditions | Last used the app or API 21 to 35 days ago. Visible booked transactions in their own accounts arrived after that UTC day and are dated within the past 60 days |
| Timing and frequency | Checked every day at 14:30 Lisbon. At most one quiet email every six months, shared with the [quiet check-in](#quiet-check-in) |
| Never when | Another optional email in the last three days, or three optional emails in the last seven days; nothing new; one of their bank connections needs them; a household viewer; the demo; the server does not know when they last came |
| Consent | Email category `GROWTH`, on by default. The day of last use is kept only while this category is on |
| Action | Open the transactions list. The personal version can link straight to the account |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `while_away`; [`retention.sql`](analytics/retention.sql) for the wider picture |
| Code | Template `quiet`, template `lifecycle-tip`. `services/email/quiet-email.service.ts` |

#### Import reminder

| Field | |
|---|---|
| Purpose | Explain how to import a statement. A confirmed address also gets the missing month and account names. Never an amount |
| Audience and conditions | They were the last to import into the account, within three months; they may still change it; it is open, not a credit card and has no working bank connection; and it does not have the month that ended |
| Timing and frequency | 15:30 Lisbon on the 4th to the 8th. At most once a month. Stops after two without an import, until they import again |
| Never when | Another optional email in the last three days, or three optional emails in the last seven days; either quiet email in the last 30 days; an import or sync running; the server has no file storage; the demo |
| Consent | Email category `IMPORT_REMINDERS`, on by default |
| Action | Open Accounts and choose where to import the statement. A confirmed address gets one import link per account |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `import_reminder`; [`imports.sql`](analytics/imports.sql) for imports in general |
| Code | Template `import-reminder`, template `lifecycle-tip`. `services/email/import-reminder.service.ts`, `services/email/import-reminder-window.ts` |

#### Budget alert

| Field | |
|---|---|
| Purpose | Warn while there is still time to change something |
| Audience and conditions | A category in a budget they can see reached 80% or 100% of what it has for the month, money carried over included |
| Timing and frequency | Checked every day at 09:00 Lisbon. All of a day's crossings in one email, each category, month and level once per person. Jobs expire after a day |
| Never when | Three optional emails already went in the last seven days (email only; [budget push](#budget-push) still goes); the category has nothing available, or its figures are incomplete; the household still has an account on the old bank provider; the demo |
| Consent | Email category `BUDGET_ALERTS`, on by default |
| Action | View budgets |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `budget_alert` |
| Code | Template `budget-threshold-alert`; `jobs/financial-emails.coordinator.ts`, `services/email/financial-email-user-worker.service.ts`, `services/budget/tenant-financial-aggregation.service.ts` |

#### Weekly insights

| Field | |
|---|---|
| Purpose | Last week in short: what was spent, compared with the week before, the top category and the budgets |
| Audience and conditions | They can see spending in the week that ended |
| Timing and frequency | Mondays at 09:00 Lisbon, once a week. Dropped if it is three days late |
| Never when | The Monday is the 1st of the month in Lisbon time (the [monthly story](#monthly-story) goes alone); three optional emails already went in the last seven days; nothing was spent that week; the household still has an account on the old bank provider; the demo |
| Consent | Email category `WEEKLY_INSIGHTS`, on by default |
| Action | View summary (opens Home) |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `weekly_insights` |
| Code | Template `weekly-insights`; `jobs/financial-emails.coordinator.ts`, `services/email/financial-email-user-worker.service.ts` |

#### Monthly story

| Field | |
|---|---|
| Purpose | Last month in short: income, spending, what changed, recurring payments, budgets, savings and net worth |
| Audience and conditions | They can see at least one transaction in the month, transfers aside. With fewer than three earlier months to compare, a simpler version. On a server with AI, a model words the opening unless the person hid AI features |
| Timing and frequency | The 1st at 09:00 Lisbon, once a month. Dropped if it is three days late |
| Never when | Three optional emails already went in the last seven days; the month had no activity; the household still has an account on the old bank provider; the demo; the server has no email provider |
| Consent | Email category `MONTHLY_STORY`, on by default |
| Action | See your reports |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `monthly_story` |
| Code | Template `monthly-story`; `jobs/financial-emails.coordinator.ts`, `services/email/financial-email-user-worker.service.ts` |

#### Bank connection alert

| Field | |
|---|---|
| Purpose | Get a bank connection renewed or repaired before data goes missing |
| Audience and conditions | Only the member who connected the bank through Enable Banking. Consent warnings take priority over sync failures on that connection. One of five: access ends within seven days; within a day; it ended three to six days ago and nobody reconnected; the bank ended it early; or syncs have failed for 48 hours for something the person can act on, or because the bank is not answering |
| Timing and frequency | Checked every day at 08:00 UTC. Once per stage of each consent, and once per run of failures: a renewed consent or a new run of failures can alert again. The one about an ended access goes three to six days after the end, or not at all |
| Never when | The access ended more than six days ago; it ended, on its date or early, and was [reconnected](#bank-alert-banner); the bank ended it early and that was already said; the failure is one the person cannot change; it was fixed before sending; the connection has no open account |
| Consent | Email category `BANK_SYNC_ALERTS`, on by default |
| Action | Reconnect your bank, or open the bank provider settings when Enable Banking refuses the key |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `bank_connection_alert`; [`bank-connections.sql`](analytics/bank-connections.sql) and [`bank-sync-failures.sql`](analytics/bank-sync-failures.sql) for the connections |
| Code | Template `bank-sync-alert`; `services/bank-sync-alerts/bank-sync-alert-policy.ts`, `services/bank-sync-alerts/bank-sync-alert-email.channel.ts` |

#### Import recovery

| Field | |
|---|---|
| Purpose | Give general CSV tips without disclosing setup progress, files or accounts, even to an unconfirmed address |
| Audience and conditions | The latest statement preview, transaction import or broker import failed or was left unfinished and remains usable. The person can still import in that household and has no transactions or trades of their own there |
| Timing and frequency | Every 15 minutes, once an hour has passed since the last attempt and before 48 hours. At most one email per person, even after the delivery log expires |
| Never when | A completed import (even duplicates only), a successful bank sync (even empty), an active job, cancellation or expiry, a viewer, the demo, no storage or no email provider |
| Consent | Email category `ACCOUNT_RECOVERY`, on by default. Pausing all optional email also stops it |
| Action | Open Home to resume an available review or try a fresh CSV |
| Languages | English, Portuguese, Spanish, Italian, French and German |
| How we know it works | `comms_email_sent` on acceptance and `email_link_opened` with campaign `import_recovery`, followed by `import_committed` |
| Code | Template `import-recovery`, `services/email/import-recovery.service.ts` |

#### Bank recovery

| Field | |
|---|---|
| Purpose | Bring back someone whose new bank connection did not load |
| Audience and conditions | The bank was linked, but its first sync ended without all the data. The incident must still match an active account at send time. Abandoning consent before linking creates no incident |
| Timing and frequency | Once per incident. The initial sync queues `bank-recovery.send` directly for one hour after the final failure. The backup `bank-recovery.dispatch` worker is registered but unscheduled, so it does not periodically pick up missed jobs |
| Never when | The same first sync succeeded before sending (a later regular sync does not count), or the failure is in `NO_RECOVERY_ERROR_CODES`. The account belongs to another household (`account_in_other_household`), the bank no longer shares it (`account_unavailable`), only the balance is missing (`balance_unavailable`) or the Enable Banking application is inactive (`provider_application_inactive`) |
| Consent | Email category `ACCOUNT_RECOVERY`, on by default |
| Action | View your accounts (opens Accounts), to see what came in and connect the bank again if something is missing |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `bank_recovery`; [`bank-sync-incidents.sql`](analytics/bank-sync-incidents.sql) for the failures |
| Code | Template `bank-recovery`, `services/bank-sync/bank-recovery.service.ts`, `services/bank-sync/bank-sync-incident.service.ts`, `jobs/account-initial-sync.worker.ts`, `jobs/bank-recovery-dispatch.queue.ts`, `jobs/worker.ts` |

#### Card payment reminder

| Field | |
|---|---|
| Purpose | Avoid a missed payment. Says the amount |
| Audience and conditions | The owner of a credit card with a closed statement that still has a balance and is due today or in the next three UTC calendar days |
| Timing and frequency | Checked every day at 09:00 UTC. Once per statement |
| Never when | The statement is paid; the owner left the household; the server has no email provider |
| Consent | Email category `CREDIT_CARD_DUE_REMINDERS`, on by default |
| Action | View statement |
| Languages | All six |
| How we know it works | `comms_email_sent` and `email_link_opened` with campaign `card_payment_reminder` |
| Code | Template `credit-card-due-reminder`; `services/account/credit-card-due-reminder-email.channel.ts` |

### Phone notifications

Only in the mobile app. Every category is off until the person turns it on, and the phone asks for
its own permission the first time. A phone stops getting them when it is signed out. The text
omits amounts, balances, merchants and banks. A single budget crossing can show the category
name on the lock screen. "Pause all" does not stop push.

| Message | Why | When |
|---|---|---|
| [Budget push](#budget-push) | Warn before a budget runs out | Daily check |
| [Bank push](#bank-push) | Keep the data coming | Daily check |
| [Card payment push](#card-payment-push) | Avoid a missed payment | Up to three days before |
| [Weekly review reminder](#weekly-review-reminder) | Revisit the last week of spending | Monday at 09:00 Lisbon time |
| [Test notification](#test-notification) | Check the phone gets them | On request |

#### Budget push

| Field | |
|---|---|
| Purpose | Warn of budget pressure. One crossing names the category, several give a count |
| Audience and conditions | The same crossings as the [budget alert](#budget-alert), whether or not the email went |
| Timing and frequency | With the daily check at 09:00 Lisbon, all in one. Each crossing once |
| Never when | The category is off, no phone is registered or there is no new eligible crossing. Email preferences and the weekly email limit do not block push |
| Consent | Push category `budgetAlerts`, off by default, and the phone's permission. The app [offers it after the first budget](#budget-alerts-offer-mobile) |
| Action | Opens the budget month if all crossings belong to it, otherwise the Budgets list |
| Languages | All six |
| How we know it works | `comms_push_sent`, `push_offer_shown`, `push_category_toggled` and `push_notification_opened` (`budgetAlerts`) |
| Code | `services/push/budget-push.ts`, `services/push/push-messages.ts` |

#### Bank push

| Field | |
|---|---|
| Purpose | The same as the bank connection alert email. Does not name the bank |
| Audience and conditions | The same events as the [bank connection alert](#bank-connection-alert), except an access that ended on its date |
| Timing and frequency | With the daily check at 08:00 UTC. Once per event |
| Never when | The access end date has passed; the category is off; no phone is registered; the cases of the email |
| Consent | Push category `bankSyncAlerts`, off by default, and the phone's permission. The app [offers it after a connection](#phone-alerts-offer-mobile) |
| Action | Opens the bank connections |
| Languages | All six |
| How we know it works | `comms_push_sent`, `push_offer_shown`, `push_category_toggled` and `push_notification_opened` (`bankSyncAlerts`) |
| Code | `services/bank-sync-alerts/bank-sync-alert-push.channel.ts`, `services/push/push-messages.ts` |

#### Card payment push

| Field | |
|---|---|
| Purpose | The same as the card payment email, without the amount |
| Audience and conditions | The same statements as the [card payment reminder](#card-payment-reminder) |
| Timing and frequency | With the daily check at 09:00 UTC. Once per statement |
| Never when | The category is off; no phone is registered; the statement is paid |
| Consent | Push category `creditCardDueReminders`, off by default, and the phone's permission. The app [offers it on a card statement or import](#card-reminders-offer-mobile) |
| Action | Opens the card |
| Languages | All six |
| How we know it works | `comms_push_sent`, `push_offer_shown`, `push_category_toggled` and `push_notification_opened` (`creditCardDueReminders`) |
| Code | `services/push/push-messages.ts`, `services/account/credit-card-due-reminder.service.ts` |

#### Weekly review reminder

| Field | |
|---|---|
| Purpose | Tell someone their weekly spending summary is ready without putting financial details on the lock screen. |
| Audience and conditions | A writable member of a regular household with Preview features on, whatever their goals, who has finished a review and opted in on a supported phone. The Home switch for spending setup and weekly reviews does not change it. |
| Timing and frequency | Monday at 09:00 in Europe/Lisbon. One delivery attempt per membership, registration and eligible week. Pending jobs expire after Monday. |
| Never when | No qualifying activity, incomplete data, pending imports or sync, completed or skipped weeks, including reopened skips. Turning off Preview features ends the opt-in. The worker checks consent, membership, device and session again before dispatch. |
| Consent | Off by default. After a completed review, the app offers reminders once. Enabling requires permission on the chosen phone. Change this under Settings → Appearance → Preview features. Web can turn it off. Weekly email remains independent. |
| Action | The notification opens the current review or its completed summary after sign-in. A skipped week stays skipped. Stale or unauthorized links return Home. |
| Languages | All six |
| How we know it works | The category `weeklyReview` distinguishes offers, toggles, Expo acceptances and opens. An acceptance does not confirm delivery. |
| Code | `services/home-progress/weekly-reminder.ts`, `jobs/push-send.worker.ts`, `apps/mobile/src/features/notifications/weekly-reminder.tsx` |

#### Test notification

| Field | |
|---|---|
| Purpose | Let the person check that their phone receives notifications |
| Audience and conditions | They pressed "Send test notification" |
| Timing and frequency | Queued on request, normally up to ten requests an hour per person |
| Never when | No phone is registered or the rate limit is reached |
| Consent | None beyond the phone's permission: asked for |
| Action | Opens the notification settings |
| Languages | All six |
| How we know it works | Synthetic `push.http.test.ts` requires a registered phone. `comms-telemetry.test.ts` excludes test tickets from `comms_push_sent`. `use-push-lifecycle.test.tsx` routes a test tap to settings without an open event. Only the person can confirm receipt on the device. |
| Code | `controller/push.ts`, `middleware/rate-limit.ts`, `services/push/push-messages.ts`, `services/push/push-notifier.ts` |

### In the apps: getting started

Notices, cards, tours and offers. Error messages next to a form or a failed page load are not
listed. In these entries **Timing and frequency** says how it goes away and whether it returns.
"None asked" means the notice appears in the app. Each entry says when an action needs confirmation.
A dismissal is remembered on that browser or phone, not on the account, unless the entry says so.

| Message | Where | Goes away when |
|---|---|---|
| [Demo banner](#demo-banner) | Web, mobile | Leaving the demo |
| [Intro before sign-up](#intro-before-sign-up-mobile) | Mobile | Skipped or finished |
| [Mobile pairing confirmation](#mobile-pairing-confirmation) | Mobile | Confirmed or cancelled |
| [First server setup](#first-server-setup-web) | Web | The first account exists |
| [Onboarding](#onboarding-web) | [Web](#onboarding-web), [mobile](#onboarding-mobile) | Skipped or finished |
| [First manual entry](#first-manual-entry-mobile) | Mobile | The first transaction on the new account |
| [Invitation check](#invitation-check) | Web, mobile | Joined, cancelled or left |
| [Household guide](#household-guide) | Web, mobile | Skipped, followed, reloaded or access changes |
| [Read-only access](#read-only-access) | Web, mobile | Leaving the view or the notice clearing |
| [Calculator handoff review](#calculator-handoff-review) | Web | Saved or discarded |
| [Calculator account bridge](#calculator-account-bridge) | Web | Setup chosen, skipped or an account appears |
| [First account card](#first-account-card) | Web, mobile | The first account exists |
| [Example data](#example-data) | Web, mobile | Leaving it, or the first account exists |
| [Setup checklist](#setup-checklist) | Web, mobile | Hidden for 14 days, or all done |
| [Review status](#review-status) | Web, mobile | No editable rows left or another review replaces it |
| [First spending answer](#first-spending-answer) | Web, mobile | Paused for 14 days, hidden in Settings or cleared with Done |
| [Weekly spending summary](#weekly-spending-summary) | Web, mobile | Finish, skip, hide in Settings or reach the next Monday. Review history stays in Reports. |
| [Weekly Home check-in](#weekly-home-check-in) | Web, mobile | Dismissed, followed, leaving Home or no eligible review left |
| [Return review](#return-review) | Web, mobile | Dismissed, followed, leaving Home or no review left |
| [Mobile companion](#mobile-companion) | Web | Hidden for 90 days, or when the app is in use |
| [Monthly review in Reports](#monthly-review-in-reports) | Web, mobile | Dismissed for the month, that month selected, or no eligible result |
| [AI connections](#ai-connections-web) | Web | Dismissed, connected or AI hidden |
| [Category over budget](#category-over-budget) | Web, mobile | No actual overrun left, period ends, access changes or dismissed for this budget month |
| [First budget saved](#first-budget-saved) | Web, mobile | Leaving the first view of the saved budget |
| [Goal contribution](#goal-contribution) | Web, mobile | Dismissed or assigned this UTC month, or no longer eligible |
| [Goal reached](#goal-reached) | Web, mobile | The goal is no longer active or falls below target |
| [Empty account actions](#empty-account-actions) | Web, mobile | The first transaction |
| [Two-factor challenge](#two-factor-challenge) | Web, mobile | Sign-in completes or is abandoned |
| [Export status](#export-status) | Web, mobile | A new request, expiry or leaving Settings |
| [Notification settings](#notification-settings) | Web, mobile | Leaving Settings |
| [Unsubscribe confirmation (web)](#unsubscribe-confirmation-web) | Web | Confirmed or left |
| [Page tours](#page-tours-web) | Web | Seen once |

#### Demo banner

| Field | |
|---|---|
| Purpose | Say the data is an example, and offer the two ways to have their own |
| Audience and conditions | Anyone in the demo account, on every screen |
| Timing and frequency | Always there; cannot be dismissed |
| Never when | Any other account |
| Consent | None asked |
| Action | Create an account (only where sign-up is open), or read how to host your own |
| Languages | All six |
| How we know it works | `demo_session_started` counts the demo sessions; `in_app_nudge_interacted` (`demo_banner`) tracks impressions and clicks; `from_demo` on `signup_started` and `signup` attributes sign-ups from the banner |
| Code | `apps/web/components/layout/DemoBanner.tsx`, `apps/mobile/src/features/navigation/demo-banner.tsx` |

#### Intro before sign-up (mobile)

| Field | |
|---|---|
| Purpose | Show what the app is before asking for an account, and ask what they want to improve |
| Audience and conditions | Someone signed out who has never signed in on this phone, using the default server |
| Timing and frequency | Welcome, budget, privacy, goals, "Save your setup". The middle ones can be skipped. It shows each time the app opens until someone signs in on the phone, then never again there |
| Never when | Someone signed in on the phone before, or the app points at another server: those go straight to sign-in |
| Consent | None asked. The goals are kept on the phone until there is an account |
| Action | Sign up with Apple, Google or email; sign in; or open the demo |
| Languages | All six |
| How we know it works | `onboarding_step_viewed`, `onboarding_step_skipped` and `onboarding_goals_selected` (once the goals reach the account) |
| Code | `apps/mobile/src/app/welcome.tsx`, `apps/mobile/src/features/intro/intro-screen.tsx`, `apps/mobile/src/lib/auth/first-run-intro.ts`, `apps/mobile/src/features/root/root-router.tsx` (who gets it) |

#### Mobile pairing confirmation

| Field | |
|---|---|
| Purpose | Let the person check which server the phone will sign in to |
| Audience and conditions | They open a pairing link at sign-in or scan a QR code from the server selection screen |
| Timing and frequency | Once per request. The single-use code expires after two minutes. Confirming closes the sheet and shows progress or an error on the original screen. Cancel or Android Back drops the code |
| Never when | There is no pending pairing request |
| Consent | The phone shows the full server address and waits for confirmation before contacting the server or saving a session |
| Action | Check the address, then confirm to exchange the code and sign in, or cancel |
| Languages | All six |
| How we know it works | Private. Synthetic `use-pairing.test.tsx` checks that confirmation stores the session before switching servers and cancellation does neither. `mobile-pairing.concurrency.test.ts` allows one session for concurrent exchanges. Never track codes, servers or pairing decisions. |
| Code | `apps/mobile/src/features/auth/pairing-confirm.tsx`, `apps/mobile/src/features/auth/pairing-notice.ts`, `apps/mobile/src/features/auth/use-pairing.ts`, `services/auth/mobile-pairing.service.ts` |

#### First server setup (web)

| Field | |
|---|---|
| Purpose | Create the first account of a new server and show which optional parts are on |
| Audience and conditions | Any signed-out visit while the server has never had an account |
| Timing and frequency | Until the first account exists; never again after |
| Never when | The server has an account |
| Consent | None asked |
| Action | Create the account; a link to the docs for each part that is off |
| Languages | All six |
| How we know it works | Synthetic `first-run-setup.better-auth.test.ts` checks initial provisioning ends setup and makes the first user admin under local authentication. `setup-page.test.tsx` covers the single sign-on exception. A signup alone cannot establish setup, and self-hosted servers need no analytics. |
| Code | `apps/web/app/[locale]/(no-layout)/setup/page.tsx`, `apps/web/components/instance-setup/InstanceSetupChecklist.tsx` |

#### Onboarding (web)

| Field | |
|---|---|
| Purpose | Explain read-only bank access, ask for goals and get a first account in |
| Audience and conditions | Accounts created since 24 August 2026 that have not finished it and have no account yet |
| Timing and frequency | Welcome, goals, privacy, account, what to expect, done. Goals can be skipped; skipping the bank first offers an import or an account by hand. It comes back on every visit until finished or an account exists. "Finished" is kept on the account |
| Never when | They finished it on any device; they are in the middle of a result brought from a calculator on the website; a link from an email or the mobile app opened one thing on Home, until they move on to another page |
| Consent | None asked |
| Action | Connect a bank, import, add by hand, or restore an export from another server |
| Languages | All six |
| How we know it works | `onboarding_started`, `onboarding_step_viewed`, `onboarding_step_skipped`, `onboarding_goals_selected`, `onboarding_completed` |
| Code | `apps/web/components/onboarding/first-run/`, `apps/api/src/controller/onboarding.ts` |

#### Onboarding (mobile)

| Field | |
|---|---|
| Purpose | The same as on the web |
| Audience and conditions | Accounts created since 24 August 2026 with onboarding still required by the server. Someone who finished the intro gets only the account step |
| Timing and frequency | Welcome, goals, privacy, account. Can be skipped from any step; skipping on the account step first offers an import or an account by hand. Skipping counts as finished, on the account |
| Never when | It was finished or skipped on any device. An invitation guide takes priority and the bank picker can stay open during setup |
| Consent | None asked |
| Action | Connect a bank, import, or add by hand |
| Languages | All six |
| How we know it works | `onboarding_step_viewed`, `onboarding_step_skipped`, `onboarding_goals_selected` and `onboarding_completed` |
| Code | `apps/mobile/src/features/onboarding/onboarding-screen.tsx`, `apps/mobile/src/features/onboarding/onboarding-gate.hook.ts` |

#### First manual entry (mobile)

| Field | |
|---|---|
| Purpose | Let someone who chose manual setup record a transaction as soon as they save the account |
| Audience and conditions | People reviewing a manual account during [onboarding](#onboarding-mobile), including after skipping the bank |
| Timing and frequency | Once at review. Saving the account finishes setup. Until a real transaction arrives, [empty account actions](#empty-account-actions) remain available even with an opening balance |
| Never when | Creating an account outside onboarding or on the statement import path. An uncertain save or a server that returns no account key never opens the transaction form. Only the new, open, writable manual account owned by the caller qualifies |
| Consent | Both saves are optional and confirmed separately. Usage analytics can be turned off in Privacy. No new email or push |
| Action | Save the account only, or save and open Add transaction with that account selected. Retry a delayed account read without saving again. Back or Close leaves the saved account available. Confirm the transaction to see the ledger |
| Languages | All six |
| How we know it works | With usage analytics on, compare `onboarding_step_viewed` for `first_transaction` when the form is ready with the API's `first_manual_transaction_created` for `platform=mobile` and `entry_point=onboarding`. The latter uses one event ID per person, separate from `onboarding_completed`. Other manual entries use `entry_point=other`. Neither event includes account or transaction details |
| Code | `apps/mobile/src/features/onboarding/onboarding-create-account-route.tsx`, `apps/mobile/src/features/transactions/manual-transaction-route.tsx`, `apps/api/src/controller/account/transactions.ts` |

#### Invitation check

| Field | |
|---|---|
| Purpose | Check an invitation before joining a household |
| Audience and conditions | Someone opens the emailed web link or a mobile join link. The app checks the invitation and shows the invited address for sign-up or asks an existing member to confirm |
| Timing and frequency | On each visit. An invalid, used, revoked or expired invitation cannot be accepted. A failed lookup offers Retry |
| Never when | No invitation link. A sign-in alone never accepts one for an existing account |
| Consent | Sign up with the invited address or explicitly choose Join while signed in with that address |
| Action | Join, leave or retry. A signed-out mobile user with an invalid invitation can continue without it |
| Languages | All six |
| How we know it works | The invitation check itself is not measured. After a successful join at sign-up or with an existing account, the API records the service event `household_invite_accepted` only when the analytics outbox is in live mode and the person has not objected to service analytics. The usage analytics switch does not affect this event |
| Code | `apps/web/components/auth/JoinInviteFlow.tsx`, `apps/mobile/src/features/auth/use-invite-deep-link.ts`, `apps/mobile/src/features/household/household-join-route.tsx`, `services/household/household-invite.service.ts` |

#### Household guide

| Field | |
|---|---|
| Purpose | Show where to find Household in Settings and explain the current role |
| Audience and conditions | A new account that joined at signup or an existing account that confirmed an invitation. Both apps check the signed-in person, active household membership and visible accounts again before showing guidance and before opening the next step |
| Timing and frequency | Once immediately after acceptance, before first run. Skip, taking the step, reloading, signing out or changing households ends it. The selected page opens without completing onboarding |
| Never when | A login alone, an expired, revoked or used invitation, a failed join or access check, a removed member, an unknown role or a different session or household |
| Consent | None asked. Sharing stays as it was. The existing welcome and invitation acceptance emails are unchanged |
| Action | View accounts if any open account is visible, otherwise view members in Household. Both are read actions, including for viewers |
| Languages | All six |
| How we know it works | After `household_invite_accepted`, count the first verified choice with `in_app_nudge_interacted` (nudge `household_join`, action `clicked`) where usage analytics is enabled. No invitation, household, role, account or destination in this event |
| Code | `apps/api/src/controller/household.ts`, `apps/web/components/auth/HouseholdJoinGuide.tsx`, `apps/mobile/src/features/household/household-join-guide.tsx` |

#### Read-only access

| Field | |
|---|---|
| Purpose | Explain why a member cannot edit household data or change an account’s sharing |
| Audience and conditions | A household viewer, a member with view access to an account, or someone without permission to manage its shares |
| Timing and frequency | Web groups simultaneous rejected changes into a toast for each kind of restriction. Mobile explains read-only access in account editing and sharing |
| Never when | An allowed change. Hidden accounts stay out of the list |
| Consent | None asked |
| Action | None. Only the account owner or household owner can manage sharing |
| Languages | All six |
| How we know it works | Not measured |
| Code | `apps/web/components/household/HouseholdReadOnlyNotifier.tsx`, `apps/mobile/src/features/accounts/account-edit-screen.tsx`, `apps/mobile/src/features/accounts/account-sharing-section.tsx` |

#### Calculator handoff review

| Field | |
|---|---|
| Purpose | Let someone check a calculator result before saving it in a budget or goal |
| Audience and conditions | They chose to bring a result from the website into the web app, signing up or signing in if needed |
| Timing and frequency | Before onboarding, once per handoff. A private cookie holds the proposal for up to 30 minutes and is cleared on save or discard |
| Never when | The proposal is missing, invalid, expired or for the other kind of review |
| Consent | They choose what to save. Figures stay out of URLs and analytics |
| Action | Edit and confirm or discard. Either choice leads to the [calculator account bridge](#calculator-account-bridge) when they have no accounts and can add one |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`calculator_review`) for showing, confirming and discarding the proposal |
| Code | `apps/web/components/budget/CalculatorBudgetHandoffReview.tsx`, `apps/web/components/goals/CalculatorGoalHandoffReview.tsx` |

#### Calculator account bridge

| Field | |
|---|---|
| Purpose | Show how a month of transactions can help check an estimate, a budget or a savings goal |
| Audience and conditions | They see no accounts and may add one to their household |
| Timing and frequency | Immediately after saving or discarding a calculator proposal, just for that review |
| Never when | A household viewer, any visible account, or the account list or role is unknown |
| Consent | No bank connection or import starts until they choose it |
| Action | Open bank setup or statement import on Home. Add by hand is offered when either is unavailable. “Not now” continues to the saved plan or, after discarding, the list |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`calculator_bridge`) for showing, choosing setup or skipping, then `first_account_created` |
| Code | `apps/web/components/calculator-handoff/CalculatorAccountBridge.tsx`, `apps/web/components/activation/NoAccountsCard.tsx` |

#### First account card

| Field | |
|---|---|
| Purpose | Offer a first account on empty Home, including after Finish later |
| Audience and conditions | They see no account at all, and may add one |
| Timing and frequency | A chosen goal can show one suggestion and an alternative. All starting points opens the list. Someone who deferred choosing a goal sees the list directly. Existing plans, a portfolio or a waiting bank key can take precedence |
| Never when | A household viewer; while the accounts load or failed to load |
| Consent | The card works with usage analytics off. Measurement follows the existing usage analytics choice |
| Action | Add by hand, import a statement with file storage or connect a bank where offered. Changing a goal and opening the list select no account action |
| Languages | All six |
| How we know it works | `first_account_choices_viewed` records the available choices once per exposure. `first_account_choice_selected` records a press. Compare separately with `bank_key_setup_started` from `home_card`, `first_account_created` and [first data](analytics/activation-reporting.md#first-account-choices-on-empty-home). [Setup outcomes](analytics/setup-outcomes.md) compares offered paths with later saves and reports booked data separately |
| Code | `apps/web/components/activation/NoAccountsCard.tsx`, `apps/web/components/activation/EmptyHome.tsx`, `apps/mobile/src/features/net-worth/no-accounts-card.tsx` |

#### Example data

| Field | |
|---|---|
| Purpose | Let someone who has just signed up see what WonderMoney does before adding an account, and never let it pass for their own data |
| Audience and conditions | The household has no account, on the account step of [onboarding](#onboarding-web) or under the [first account card](#first-account-card), on a server with its demo on |
| Timing and frequency | An option, not a message: nothing opens by itself. In the example a frame and a bar in a colour of their own stay on every screen and cannot be dismissed. A reload, a link or a new tab shows the person's own Home. On mobile so does coming back from the background, a tapped notification and a locked app |
| Never when | The household has an account; the server has no demo household; the demo account |
| Consent | None asked |
| Action | "Look around with example data" opens Home, transactions, budgets and portfolio of the demo household, to read only. "Add my own data" goes back to the ways to add an account |
| Languages | All six |
| How we know it works | `example_data_opened`, by where it was opened. It counts neither as onboarding done nor as a first account |
| Code | `apps/web/components/example/`, `apps/web/lib/example/`, `apps/mobile/src/features/example-data/`, `apps/api/src/middleware/example-household.ts` |

#### First spending answer

| Field | |
|---|---|
| Purpose | Let someone finish setup by answering “Where did my money go?” |
| Audience and conditions | Preview features on, permission to edit and a visible account, whatever the saved goals. Finished or hidden setup does not matter. The [setup checklist](#setup-checklist) stays beside it with its own dismissal. The switch under Preview features says how to reach the first report. |
| Timing and frequency | On Home with Everyone selected. Later pauses the card across devices for 14 days. Resume, or seeing the report in Reports, ends the pause. The switch under Appearance and Preview features hides it on Home until enabled again. Reports still counts the first report while it is paused or hidden on Home. |
| Never when | Demo or household viewer. A bank problem, a waiting bank key, an unfinished import or a [return review](#return-review) comes first on Home. Hidden amounts withhold the breakdown. An unfinished import, sync in progress or missing conversion holds up completion. |
| Consent | The person turns on Preview features. No push permission. Suppress the default spending-to-budget email in the preview when there is no separate plan goal. |
| Action | A visible account earns the first step, a posted spending payment the second. See my spending reveals the category breakdown for the latest populated month in the last year. Seeing the result earns the third step. Viewing the same unfiltered month in Reports also counts. When no recent month qualifies, choose a full older month there. Inspect any category. Done clears the card for this member and household. The transaction inbox is unchanged. |
| Languages | All six |
| How we know it works | The `first_answer` nudge records display, opening, pause and successful reveal. The API records personal progress independently of analytics. |
| Code | `apps/api/src/services/home-progress`, `packages/shared/lib/first-answer`, `apps/web/components/activation/FirstAnswer.tsx`, `apps/mobile/src/features/net-worth/first-answer.tsx` |

#### Setup checklist

| Field | |
|---|---|
| Purpose | Show the next unfinished choice above the remaining account, transaction, budget and portfolio steps |
| Audience and conditions | At least one step is missing. After a real transaction arrives, the saved onboarding choices set the order and can add a goal or credit card step. An opening balance does not count |
| Timing and frequency | On Home, after any [return review](#return-review) clears. "Hide for now" hides only the checklist, for 14 days on that browser or phone, then it returns. Gone when all are done |
| Never when | Household viewers on both clients and the demo on web. While the [first account card](#first-account-card) shows, web omits the account step and mobile hides the checklist. While the [first spending answer](#first-spending-answer) shows its steps, both omit the account and transaction steps |
| Consent | None asked |
| Action | The collapsed checklist links to the first unfinished choice. Spending, budgeting and all-in-one start a budget, investments open a portfolio, financial freedom starts a goal and credit card opens account setup. Exploring or no choice defaults to budgeting. On the web the wizard asks for visibility and budget details before showing spending suggestions first. On mobile, the first budget opens with a spending review available after creation |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`setup_checklist`); the steps include `first_account_created`, `first_budget_created`, `first_portfolio_created`, `first_goal_created` |
| Code | `apps/web/components/activation/SetupChecklistCard.tsx`, `apps/mobile/src/features/net-worth/home-sections.tsx` |

#### Review status

| Field | |
|---|---|
| Purpose | Show what is waiting for review above the latest transactions on Home |
| Audience and conditions | A real transaction is visible in the list and the household review count is positive. Only editable, unreviewed rows count. The total adds absolute amounts in the reader’s currency, omitting amounts without an exchange rate |
| Timing and frequency | While Latest transactions is visible. The row stays until a weekly or return review takes its place and returns on dismissal if still eligible |
| Never when | Only an opening balance, missing or failed summary, or no eligible work. Transfers and view-only accounts do not count. Both clients hide cached totals for household viewers and people with only read access |
| Consent | None asked. Opening the list changes nothing |
| Action | Open the review inbox on web or the unreviewed list on mobile |
| Languages | All six |
| How we know it works | Not measured separately from the weekly and return offers |
| Code | `apps/web/components/home-overview/LatestTransactionsSection.tsx`, `apps/mobile/src/features/net-worth/home-cashflow.tsx`, `apps/mobile/src/features/net-worth/net-worth-route.tsx`, `services/transaction/transaction-review-summary.service.ts` |

#### Weekly spending summary

| Field | |
|---|---|
| Purpose | Let someone see a full week of spending and build a record of the weeks they chose to review. |
| Audience and conditions | A writable member of a regular household with Preview features on and a recorded first answer, whatever their goals. Home uses Everyone and a visible Latest transactions section. Reports also offers the summary and personal history. |
| Timing and frequency | Take the first complete Monday through Sunday after the answer, using Lisbon time. Offer the summary the following Monday. Each Monday replaces the available period. Bookings that arrive later in the week can make it eligible. |
| Never when | No qualifying posted spending or incomplete data means no new invitation. Bank recovery and the return prompt take priority on Home. The Home switch hides it there and keeps the current week and history in Reports. Hiding the setup checklist does not affect it. Hidden amounts withhold the breakdown. The ordinary inbox stays available, including when a member skips a week. |
| Consent | Part of the spending preview. The [weekly review reminder](#weekly-review-reminder) needs a separate opt-in. The weekly email setting stays independent. |
| Action | **Review my week** opens the totals and categories. A comparison appears only for a comparable preceding week. Back keeps the week ready. **Finish review** counts once across devices, in the month of the Monday it opened. **Skip this week** leaves the count alone and allows reopening until the next Monday. No action changes the transaction inbox. History recalculates totals from records the member can still see. |
| Languages | All six |
| How we know it works | The `weekly_spending_summary` nudge tracks Home impressions and openings. The API emits `weekly_review_finished` or `weekly_review_skipped` for a new decision. Progress works independently of analytics. |
| Code | `apps/api/src/services/home-progress/weekly-reviews.ts`, `packages/shared/lib/first-answer`, `apps/web/components/activation/WeeklySummary.tsx`, `apps/mobile/src/features/net-worth/weekly-summary.tsx` |

#### Weekly Home check-in

| Field | |
|---|---|
| Purpose | Help someone outside the spending preview review one waiting transaction during a regular visit |
| Audience and conditions | A direct visit to Home after a recent visit in the same account and household. The [return review](#return-review) access and bank checks pass, setup is complete, Latest transactions shows a real transaction and the fresh inbox summary confirms editable work. Solo households and Everyone qualify. The check-in shows no amounts or names |
| Timing and frequency | At most once per local Monday to Sunday on that browser or phone. Before display, save and verify the Monday date under the instance and opaque account and household scope. This limit survives sign-out. Dismissal, following the link, leaving Home, backgrounding or losing eligibility ends the offer |
| Never when | First visit, unknown scope or access, demo, viewer, member filter, stale or failed review, missing local storage or browser locking, onboarding, directed arrival, household join, bank or import recovery, other active Home prompts or a [return review](#return-review) that week |
| Consent | Local UI state determines eligibility. Usage analytics is optional. [Weekly insights](#weekly-insights) runs independently |
| Action | The usual review row moves under the lead. Review now opens the web inbox or the mobile unreviewed list. Not now restores the ordinary row |
| Languages | All six |
| How we know it works | With usage analytics on, `in_app_nudge_interacted` with `weekly_review` counts shown, clicked and dismissed. Only the first successful mark as reviewed from this link counts as completed. [Review outcomes](analytics/review-outcomes.md) separates it from ordinary access and `return_review`. |
| Code | `packages/shared/lib/return-visit`, `apps/web/components/home-overview/WeeklyReview.tsx`, `apps/mobile/src/features/net-worth/net-worth-route.tsx`, `apps/mobile/src/features/net-worth/return-review.tsx` |

#### Return review

| Field | |
|---|---|
| Purpose | Help someone pick up one unfinished task on Home |
| Audience and conditions | A signed-in person with a previous visit on this browser or phone in the same account and household. They must be able to edit at least one open account. No open account may be unavailable from the bank or have a sync status other than fresh. The fresh review summary must include a transaction they can change |
| Timing and frequency | On a direct return to Home after at least 30 elapsed days. Every signed-in visit replaces one local timestamp and scope, even on another screen. Dismissing, following the link, leaving Home or backgrounding ends the offer. Signing out clears the record |
| Never when | First visit, unknown history, unavailable storage, demo, unknown or read-only access, hidden latest transactions, a member filter, a deep link, unfinished onboarding, a pending web passkey offer, an empty or failed review, bank problems, unresolved bank choices, a required bank key waiting for activation or a pending web import review. Joining a household clears the previous visit on both clients, even when rejoining the same household |
| Consent | Local UI state only. No analytics or email history is used. Server retention stays the same. Usage analytics is optional |
| Action | Review one transaction. The usual review row moves up under the Home lead. Web opens the review inbox and mobile opens Transactions filtered to unreviewed rows. Not now leaves the usual row in place |
| Languages | All six |
| How we know it works | With usage analytics on, `in_app_nudge_interacted` with `return_review` records shown, dismissed or clicked. The first successful mark as reviewed in the linked inbox records `completed` once. No amounts, dates, counts or identifiers |
| Code | `packages/shared/lib/return-visit`, `apps/web/components/home-overview/ReturnReview.tsx`, `apps/mobile/src/features/net-worth/return-review.tsx` |

#### Mobile companion

| Field | |
|---|---|
| Purpose | Offer the phone app and explain that optional alerts keep amounts and merchant names off the lock screen |
| Audience and conditions | A booked transaction on an account they own or a transaction in their own portfolio, with web activity on at least two distinct UTC days in the retained `user_active` history |
| Timing and frequency | Below the sections on web Home once any [return review](#return-review) clears. Dismissal lasts 90 days in that browser. Home checks again on return or when the tab regains focus |
| Never when | Demo, missing either store listing, analytics off or objected to, mobile activity in the retained history, a registered push device or a completed pairing |
| Consent | No new permission. Pairing starts only on request and alerts stay off until enabled on the phone |
| Action | Open the App Store or Google Play, or go to Connect the mobile app in Settings → Security |
| Languages | English, Portuguese, Spanish, Italian, French and German |
| How we know it works | With usage analytics on, `in_app_nudge_interacted` with `mobile_companion` records shown, clicked or dismissed. [Seven-day outcomes](analytics/discovery-outcomes.md) separate mobile dashboard visits from authenticated mobile activity (`user_active`). Neither proves an install or pairing. |
| Code | `apps/web/components/home-overview/MobileCompanionCard.tsx`, `apps/api/src/services/user/mobile-companion.ts`. Set `APP_STORE_URL` and `PLAY_STORE_URL` on the web server |

#### Monthly review in Reports

| Field | |
|---|---|
| Purpose | Show last month’s income and expenses and offer a closer look. Compare spending only with the immediately preceding month when both are fully inside the range and both have data |
| Audience and conditions | A signed-in member, including a viewer, opens Reports. The reporting time zone matches the device and the selected range includes the previous calendar month. Cash flow has activity in that month and confirms the filters, currency and completeness |
| Timing and frequency | Below cash flow while eligible. Dismissing hides it for that month on this browser or device for that person and household. The next month is a new choice |
| Never when | Amounts hidden, demo, membership unavailable, report loading or failed, missing rates, unknown calendar or scope, transfers or pending transactions included, month missing or cut short, or already viewing just that month |
| Consent | Optional in the app, independent of messaging preferences. Only dismissal is stored locally. Usage analytics is optional. |
| Action | “View monthly report” sets the range to that month, keeps the other filters and returns to cash flow. Without earlier history the same action works without a comparison |
| Languages | All six |
| How we know it works | With usage analytics on, `in_app_nudge_interacted` with `monthly_review` counts shown, clicked and dismissed. Completed means the requested month of cash flow became visible with the same filters and amounts unmasked. [Review outcomes](analytics/review-outcomes.md) measures a visit, without inferring any further action. |
| Code | `packages/shared/lib/month-review`, `apps/web/components/reports/MonthReview.tsx`, `apps/mobile/src/features/reports/month-review.tsx` |

#### AI connections (web)

| Field | |
|---|---|
| Purpose | Explain how to let an external AI assistant read data with OAuth |
| Audience and conditions | A member with a booked transaction in an account they own or a transaction in their own portfolio, on a server offering MCP with OAuth |
| Timing and frequency | Reports after five distinct signed-in days in this browser, or earlier on an AI assistant referral. Wait for cash flow to settle and any [monthly review](#monthly-review-in-reports) to clear. The browser keeps only the last UTC day and a count until the threshold, then a flag |
| Never when | Demo, AI hidden, an OAuth grant or active MCP read token exists, the check fails, or the member dismissed the card on any device |
| Consent | The early offer uses only a consented referral class. Opening settings grants no access. Each client needs separate approval |
| Action | Open the OAuth instructions in Settings or dismiss permanently for this account |
| Languages | All six |
| How we know it works | With usage analytics on, `in_app_nudge_interacted` with `ai_connections` records shown, clicked and saved dismissal. [Seven-day outcomes](analytics/discovery-outcomes.md) separate Settings visits from a later `ai_client_connected`. Neither proves use of the assistant. |
| Code | `apps/web/components/activation/McpDiscoveryCard.tsx`, `apps/web/lib/reports/mcp-discovery.ts`, `apps/api/src/controller/mcp.ts` |

#### Category over budget

| Field | |
|---|---|
| Purpose | Explain one actual overrun and let the person check the transactions or adjust the plan |
| Audience and conditions | Anyone who can see the personal or household budget. On opening its current month, show the largest category excess where net spending is positive and exceeds the monthly equivalent plus carry by a visible amount. A zero plan counts. Viewers can only review transactions |
| Timing and frequency | One at a time until refreshed figures resolve it, access changes or the budget’s own UTC period ends. Dismissal stays on this device for this person, household, budget and period |
| Never when | A projection alone, equal amounts, refunds that clear the excess, a stale month, incomplete spending or rollover, missing category recurrence, unknown access, demo or hidden amounts |
| Consent | In the app only. Subject to usage analytics. No email, push or automatic changes |
| Action | View transactions for the category, linked accounts and budget dates, or open Review plan. Preview remaining, total planned and any known income gap. Save changes only this month unless the person explicitly selects following months |
| Languages | All six |
| How we know it works | [Planning outcomes](analytics/planning-outcomes.md) uses `in_app_nudge_interacted` with `budget_overrun` for displays, dismissals and separate plan and transaction clicks. Only a successful change through Review plan counts as completed. |
| Code | `packages/shared/tests/budget-review.test.ts`, `apps/web/components/budget/BudgetOverrunReview.test.tsx`, `apps/mobile/src/features/budgets/budget-overrun-review.test.tsx` |

#### First budget saved

| Field | |
|---|---|
| Purpose | Confirm that the first budget was saved and can be adjusted |
| Audience and conditions | The member who created their first budget in this household, shared or personal |
| Timing and frequency | Once on the first view of the saved budget, in the same browser tab or mobile session. The overview can show it when the month does not open |
| Never when | A failed save, an edit, another member’s save or a later budget |
| Consent | In the app only. No email or change to push settings. When available, the [budget alerts offer](#budget-alerts-offer-mobile) shares the confirmation and needs a tap to enable alerts |
| Action | Review the plan and adjust it as needed |
| Languages | All six |
| How we know it works | With usage analytics enabled, `in_app_nudge_interacted` with `first_budget` records the impression |
| Code | `apps/api/src/controller/budget.ts`, `apps/web/components/activation/MilestoneNotice.tsx`, `apps/mobile/src/features/budgets/first-budget-push-offer.tsx` |

#### Goal contribution

| Field | |
|---|---|
| Purpose | Let someone review a smaller savings contribution while leaving room for other expenses |
| Audience and conditions | A writer opens Goals in a personal or shared household. Take the highest-priority eligible active save-up goal, keeping list order for ties. Show the least of the monthly shortfall, remaining target and Available to assign, rounded down in the viewer’s currency |
| Timing and frequency | One offer at a time. Dismissal or a successful assignment through this review stops it for the UTC month on this device. Only the opaque account and household scope, month and expiry are kept locally |
| Never when | Amounts hidden, demo, missing write access or scope, debt, paused, archived, completed or funded goal, missing monthly need, incomplete figures, mismatched currency or no positive amount after rounding |
| Consent | In the app only. Subject to usage analytics. No email or push |
| Action | Review, lower the amount or cancel. Only explicit confirmation rechecks eligibility and availability and requests a reservation in WonderMoney. The goal target stays the same and no bank transfer occurs |
| Languages | All six |
| How we know it works | [Planning outcomes](analytics/planning-outcomes.md) uses `in_app_nudge_interacted` with `goal_contribution` for displays, dismissals and editor openings. Only a confirmed reservation that succeeds through this review counts as completed. |
| Code | `packages/shared/lib/goal-contribution`, `apps/web/components/goals/GoalContribution.tsx`, `apps/mobile/src/features/goals/goal-contribution.tsx` |

#### Goal reached

| Field | |
|---|---|
| Purpose | Confirm that a savings or debt goal has reached its target |
| Audience and conditions | Someone viewing an active goal at full progress on Goals |
| Timing and frequency | Beside the goal while it is at or above target, based on the unrounded progress in its summary |
| Never when | Below target, paused, archived or marked complete |
| Consent | In the app only. No email or push |
| Action | Open the goal to archive it or set another target |
| Languages | All six |
| How we know it works | With usage analytics enabled, `in_app_nudge_interacted` with `goal_reached` records the impression without goal details |
| Code | `apps/web/components/activation/MilestoneNotice.tsx`, `apps/mobile/src/features/goals/goals-screen.tsx` |

#### Empty account actions

| Field | |
|---|---|
| Purpose | Offer the ways to fill an account added by hand |
| Audience and conditions | An open manual account with no linked portfolio and no transaction beyond its opening balance, visible to someone who can edit it |
| Timing and frequency | On the account's page until the first transaction; cannot be dismissed |
| Never when | A household viewer, or an account shared to look at only |
| Consent | None asked |
| Action | Under the balance, add a transaction here, choose a statement from device files (with file storage), or connect the bank as a separate account where available. CSV works without AI. Both apps offer PDF when the server can read it and AI is visible. Reading pages with AI requires an explicit choice and may require email verification. Review the rows and acknowledge any balance mismatch before importing |
| Languages | All six |
| How we know it works | With usage analytics on, `in_app_nudge_interacted` records when `empty_account_actions` enters view and which option is clicked (add, import or connect) on web and mobile. The import and bank connection events cover the next steps |
| Code | `apps/web/components/account/EmptyAccountActions.tsx`, `apps/mobile/src/features/accounts/empty-account-actions.tsx` |

#### Two-factor challenge

| Field | |
|---|---|
| Purpose | Complete a sign-in that requires a second factor |
| Audience and conditions | Someone whose login still needs a second factor. The account stays inaccessible during the challenge |
| Timing and frequency | Each time the sign-in service requests a code, until completed or abandoned |
| Never when | A successful passkey sign-in already satisfies both factors |
| Consent | None asked. Part of signing in |
| Action | Enter an authenticator or backup code, or leave sign-in |
| Languages | All six |
| How we know it works | Not measured separately. Keep codes private |
| Code | `apps/web/components/auth/MfaForm.tsx`, `apps/mobile/src/features/auth/access-blocked-screen.tsx`, `apps/mobile/src/features/auth/mfa-challenge-form.tsx` |

#### Export status

| Field | |
|---|---|
| Purpose | Show whether the requested archive is preparing, ready or failed |
| Audience and conditions | The requester, in Settings → Privacy. A protected archive is marked as such |
| Timing and frequency | While viewing the latest request. One export in progress per person and up to three starts in any 24 hours. A stored archive is available for 24 hours |
| Never when | No stored download after failure or expiry. Without storage the web app streams the archive once within 30 minutes and mobile directs the person to web |
| Consent | Only on request. Password protection is optional |
| Action | Download the ready archive or try again after failure |
| Languages | All six |
| How we know it works | Not measured separately. A [ready email](#data-export-ready) does not establish a download |
| Code | `apps/web/components/settings/DataExport.tsx`, `apps/mobile/src/features/security/data-export-section.tsx`, `services/data-export/data-export.service.ts` |

#### Notification settings

| Field | |
|---|---|
| Purpose | Show which optional emails and phone alerts can arrive |
| Audience and conditions | Signed-in people viewing Notifications. Each email switch shows its effective status. Mobile shows the matching email status alongside each push switch and reports permission or registration problems |
| Timing and frequency | On each visit. Mobile also shows the result of a [test request](#test-notification) |
| Never when | No push switches on web. A missing email status on mobile is unknown |
| Consent | Optional email starts on, push starts off. Pausing email keeps each category choice and leaves push alone |
| Action | Change a switch, allow notifications on the phone or request a test |
| Languages | All six |
| How we know it works | With usage analytics, `push_category_toggled` records mobile push changes. A queued test does not confirm receipt |
| Code | `apps/web/components/settings/Notifications.tsx`, `apps/mobile/src/features/notifications/notifications-screen.tsx`, `services/email/email-notification-preference.service.ts`, `services/push/push-preference.service.ts` |

#### Unsubscribe confirmation (web)

| Field | |
|---|---|
| Purpose | Show exactly which email choices a link changes |
| Audience and conditions | Anyone following the footer link, even when signed out. Current emails name a single category. Older links can cover several or all categories |
| Timing and frequency | On each visit. Links expire after 30 days. An invalid link points to Settings and an unavailable check offers Retry |
| Never when | The mail app’s one-click unsubscribe acts directly without a page |
| Consent | Opening the page changes nothing. Only confirmation applies the opt-out |
| Action | Unsubscribe, retry or open notification settings |
| Languages | All six |
| How we know it works | Not measured separately. The stored preference determines eligibility |
| Code | `apps/web/components/email/UnsubscribeFlow.tsx`, `apps/web/components/email/UnsubscribeConfirm.tsx`, `services/email/email-global-opt-out.service.ts` |

#### Page tours (web)

| Field | |
|---|---|
| Purpose | Explain a page with three example slides |
| Audience and conditions | First visit to Accounts, Transactions, a budget's month or a budget's year |
| Timing and frequency | Each opens by itself once, a second after the page loads, and counts as seen when it opens. "Seen" is kept on the account, so no other browser opens it again. A small button on the page opens it again at any time |
| Never when | It was seen on any browser |
| Consent | None asked |
| Action | Next, then "Got it" |
| Languages | All six |
| How we know it works | With usage analytics on, `in_app_nudge_interacted` with `page_tour` and a fixed `feature` separates visible opening, Next, dismissal and the final button (`completed`). The saved step still means opened. [Seven-day outcomes](analytics/discovery-outcomes.md) distinguish visits, prior use and later writes. Synthetic `tours.test.tsx` checks the interactions. |
| Code | `apps/web/components/onboarding/AccountsOnboarding.tsx`, `AccountsTransactionsOnboarding.tsx`, `BudgetsMonthlyViewOnboarding.tsx` and `BudgetsYearlyViewOnboarding.tsx` beside it, with `PageTour.tsx` and `apps/web/lib/analytics/use-discovery.ts` |

### In the apps: bank connections

| Message | Where | Goes away when |
|---|---|---|
| [Open banking read-only notice](#open-banking-read-only-notice) | Web, mobile | Collapsed or leaving the screen |
| [SimpleFIN setup](#simplefin-setup) | Web, mobile | Connected or closed |
| [Bank application inactive notice](#bank-application-inactive-notice) | Web, mobile | The error clears or they leave setup |
| [Bank key refused notice](#bank-key-refused-notice) | Web, mobile | The error clears or they leave setup |
| [Bank key troubleshooting](#bank-key-troubleshooting) | Web, mobile | The person moves on or closes setup |
| [Waiting bank key card](#waiting-bank-key-card) | Web, mobile | The key is active, or lapses |
| [Statement file and column preview](#statement-file-and-column-preview) | Web, mobile | Replaced, left or reviewed |
| [Import help and resume](#import-help-and-resume) | Web, mobile | Resolved, dismissed or expired |
| [Portfolio file selection and review](#portfolio-file-selection-and-review) | Web, mobile | Completed, discarded or expired |
| [Bank alert banner](#bank-alert-banner) | Web, mobile | Dismissed or fixed |
| [Bank connection result](#bank-connection-result) | Web, mobile | Leaving the page |
| [Phone alerts offer](#phone-alerts-offer-mobile) | Mobile | Answered; shown once |
| [Account sync badge](#account-sync-badge) | Web, mobile | Web updates the time and mobile hides it after a good sync |
| [Account forecast shortfall](#account-forecast-shortfall) | Web, mobile | Dismissed for this visit or the forecast no longer shows a new shortfall |
| [Account bank unavailable notice](#account-bank-unavailable-notice) | Web, mobile | The bank shares the account again |
| [Joint account question](#joint-account-question) | Web, mobile | Answered |
| [Same card question](#same-card-question) | Web, mobile | Answered |
| [Old provider banner](#old-provider-banner-web) | Web | The move is finished |

#### Open banking read-only notice

| Field | |
|---|---|
| Purpose | Explain that WonderMoney can read account details, balances and transactions but cannot move money or make payments |
| Audience and conditions | On the web, someone adding an account from Accounts or a budget. On mobile, anyone viewing Connections in Settings |
| Timing and frequency | Expand the Open Banking question each time on the web. The shorter mobile note stays on the Connections screen |
| Never when | The web question is closed. The terms and privacy links appear only when the server provides both |
| Consent | Reading the notice grants no access. The person authorizes access at their bank and can withdraw it there |
| Action | Read about Enable Banking, consent expiry and how to stop syncing. The mobile note has no action |
| Languages | All six |
| How we know it works | Synthetic `OpenBankingNotice.test.tsx` checks links with and without instance terms. `connections-screen.test.tsx` checks the read-only explanation even on an empty list. Display cannot prove comprehension or consent. |
| Code | `apps/web/components/account/OpenBankingNotice.tsx`, `apps/mobile/src/features/banking/connections-screen.tsx` |

#### SimpleFIN setup

| Field | |
|---|---|
| Purpose | Explain how to get a one-time token from SimpleFIN Bridge and what WonderMoney stores |
| Audience and conditions | Someone allowed to connect a bank chooses SimpleFIN in setup or bank connections on a server that offers it |
| Timing and frequency | On opening setup. Both apps clear the token on submission and show a failure in place |
| Never when | SimpleFIN is unavailable or the server has yet to confirm it. Viewers and demo users cannot connect |
| Consent | The person submits the token. The server exchanges it for an access URL and stores that URL encrypted |
| Action | Open SimpleFIN Bridge, paste the token and connect. Web confirms the connection and mobile returns to bank connections. The first sync brings in accounts separately |
| Languages | All six |
| How we know it works | With usage analytics enabled, submitting the token records `bank_connection_started` with provider `simplefin`. Opening or cancelling setup records no start. The server records `bank_connection_completed` or `bank_connection_failed` for the link attempt. A successful link does not establish a successful sync |
| Code | `apps/web/components/settings/Connections/SimplefinConnectDialog.tsx`, `apps/mobile/src/features/banking/simplefin-connect-screen.tsx`, `apps/mobile/src/features/banking/simplefin-connect-route.tsx`, `controller/banking-simplefin.ts`, `services/simplefin/simplefin-connection.service.ts` |

#### Bank application inactive notice

| Field | |
|---|---|
| Purpose | Explain why the household cannot connect a bank with its current Enable Banking application |
| Audience and conditions | Enable Banking reports `enable_banking_application_not_activated` when listing banks or starting a connection |
| Timing and frequency | Each time the error occurs, until it clears or the person leaves the screen |
| Never when | The request succeeds or fails for another reason |
| Consent | None asked |
| Action | Reactivate the application in Enable Banking or register a new one and add its key. The web notice links to the setup guide and, outside onboarding, bank provider settings. Mobile gives instructions |
| Languages | All six |
| How we know it works | With usage analytics enabled, `in_app_nudge_interacted` records `bank_app_inactive_notice` once in view and web clicks on the guide or settings where available. Mobile records no notice click. [Setup outcomes](analytics/setup-outcomes.md) treats a later Enable Banking `bank_connection_started` or `bank_connection_completed` as a proxy. Neither establishes provider reactivation. |
| Code | `apps/web/components/account/BankApplicationInactiveNotice.tsx`, `apps/mobile/src/features/banking/connect-bank-screen.tsx`, `apps/mobile/src/features/banking/use-start-bank-connection.ts` |

#### Bank key refused notice

| Field | |
|---|---|
| Purpose | Say that Enable Banking refused the key, instead of a connection or sign-in problem |
| Audience and conditions | Listing banks, starting a connection or a Reconnect answers `enable_banking_credential_refused` |
| Timing and frequency | Each time the error occurs, until it clears or the person leaves the screen. A web Reconnect shows it once as a toast |
| Never when | The request succeeds or fails for another reason |
| Consent | None asked |
| Action | Check the application in Enable Banking or add a new key. The web notice links to the setup guide and, outside onboarding, bank provider settings. Mobile names the web settings |
| Languages | All six |
| How we know it works | The server records `bank_connection_failed` with reason `authentication` for a refused start. The notice itself is not measured |
| Code | `apps/web/components/account/BankApplicationInactiveNotice.tsx`, `apps/web/components/settings/Connections/ConnectionsTable.tsx`, `apps/mobile/src/features/banking/connect-bank-screen.tsx`, `apps/mobile/src/features/banking/use-start-bank-connection.ts` |

#### Bank key troubleshooting

| Field | |
|---|---|
| Purpose | Help someone correct an application ID or key without replacing a working certificate |
| Audience and conditions | Someone allowed to set up a bank key on web or mobile, using a generated certificate or a private key from Enable Banking |
| Timing and frequency | Check the ID and any pasted key locally before submission. For a generated key, explain the first refusal or unknown application once automatic retries have finished or been cancelled. Show the longer troubleshooting list after two manual failures in the same setup |
| Never when | No input diagnosis for an outage, timeout or rate limit. Only manual `credential_refused` and `application_not_found` failures count towards the longer list. Stop on success or leaving setup. A new certificate starts a new count |
| Consent | Inline in the setup the person opened. Analytics settings never affect the help. No new email or push |
| Action | Copy the application ID from the Control Panel or paste a complete private key. Check that the Production application uses this certificate and has a linked account. Review the retained ID and try again, import a statement where available or add an account by hand. The phone still offers the optional [computer handoff](#bank-key-setup-link) |
| Languages | English, Portuguese, Spanish, Italian, French and German |
| How we know it works | [Setup outcomes](analytics/setup-outcomes.md) separates manual `bank_key_activation_failed`, visible `bank_setup_help` and the next deliberate choice (`in_app_nudge_interacted`), then `bank_key_activated`, linking and full sync. Automatic retries send no click. Local validation and credential input stay private |
| Code | `apps/web/components/settings/BankProvider/EnableBankingSetupWizard.tsx` and `EnableBankingKeySetupDialog.tsx`, `apps/mobile/src/features/banking/enable-banking-setup-route.tsx`, `enable-banking-setup-screen.tsx` and `bank-key-own-key-form.tsx`, `packages/shared/lib/enable-banking/index.ts` |

#### Waiting bank key card

| Field | |
|---|---|
| Purpose | Bring someone back to a key setup they left, with the day it lapses |
| Audience and conditions | Their own key was made and not activated, they have no active one, and they need one to connect a bank |
| Timing and frequency | On Home until the key is active or lapses, seven days after it was made; cannot be dismissed. Returns if they start another |
| Never when | A household viewer; the server's shared key covers the household |
| Consent | None asked |
| Action | Continue, at the step where they left off. On an empty Home, where this card hides the ways to add a first account, a row below it starts a statement import when file storage is available |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`waiting_bank_key_card` on entering view, with `choice: import` on an import press); [`bank-key-setup-funnel.sql`](analytics/bank-key-setup-funnel.sql); `bank_key_setup_abandoned` counts the lapsed ones |
| Code | `apps/web/components/activation/BankKeyWaitingCard.tsx`, `apps/web/components/activation/EmptyHome.tsx`, `apps/mobile/src/features/net-worth/bank-key-waiting-card.tsx` |

#### Statement file and column preview

| Field | |
|---|---|
| Purpose | Help the person check a bank export before reviewing transactions |
| Audience and conditions | On web or mobile, someone chooses a file for an open account they can edit. File storage must be available |
| Timing and frequency | On selection and after each column or format change. A new file clears the old preview. Stop on leaving or moving to review |
| Never when | No import for viewers, demo users or read-only accounts. Unsupported, empty or oversized files cannot proceed. Portfolio imports have their own flow |
| Consent | File selection alone sends no PDF pages. Reading a PDF requires enabled statement AI, explicit consent, verification and the server’s allowance and file and page limits. Optional analytics never decide access |
| Action | For a local rejection, choose a supported file or export a shorter period. Check the suggested columns and sample, choose between tied columns, and correct the date order or decimal separator if needed. Retry a failed read with the same upload. Review duplicate decisions and confirm before any transaction is written |
| Languages | English, Portuguese (Portugal), Spanish, Italian, French and German |
| How we know it works | With analytics consent, compare `import_started` on selection, `import_mapped` when the staged file is ready for review, `import_reviewed` on confirmation and `import_committed` when at least one row was written. Group `import_failed` by step and fixed reason. No filenames, headers or values |
| Code | `apps/api/src/services/account/account-statement-detection.service.ts`, `apps/web/components/account/AccountTransactionImportModal.tsx`, `apps/mobile/src/features/transactions/use-transaction-import.ts` |

#### Import help and resume

| Field | |
|---|---|
| Purpose | Explain the expected columns after a read failure and reopen an unfinished review |
| Audience and conditions | The importer in the current household, on web or mobile. Web Home offers the most recently updated review |
| Timing and frequency | Help appears with the problem. The Home banner lasts up to 48 hours from the last update, until dismissal, completion or expiry. Mobile keeps its existing on-device transaction review |
| Never when | Home offers no review to a viewer, without confirmed write access or without file storage. A signed-out phone shows no previous import. No PDF suggestion without storage and enabled statement AI. No feedback link without a support inbox |
| Consent | The person opens their own mail app to ask for help. Only the format appears in the subject. Usage analytics follow their choice |
| Action | Check the CSV columns, change format, ask for help or resume the review |
| Languages | English, Portuguese, Spanish, Italian, French and German |
| How we know it works | `in_app_nudge_interacted` for `import_guidance` and `import_resume` alongside `import_failed` and `import_committed` |
| Code | `apps/web/components/home-overview/ImportResumeBanner.tsx`, `apps/web/components/import/ImportGuidance.tsx` and `apps/mobile/src/features/imports/import-guidance.tsx` |

#### Portfolio file selection and review

| Field | |
|---|---|
| Purpose | Get a broker export to review without losing the upload when a preview stalls |
| Audience and conditions | A person with write access selects a portfolio file on web or mobile, with file storage available |
| Timing and frequency | On selection, show progress through upload, reading and column matching. Offer recovery at a refusal or a preview timeout. Stop on discard, expiry or completion |
| Never when | No upload on picker cancellation, an empty file or an unsupported extension. No automatic retry of a commit. No email, push or analytics requirement |
| Consent | Only an explicit request can send column names and data patterns to an available AI provider. The existing preference, verification and allowance checks apply. Usage analytics follow the person’s choice |
| Action | Choose another export, retry reading or check the same preview. Review suggested columns or match them manually, resolve ambiguous assets and confirm once. On the phone, a save that never left keeps the chosen columns and assets to send again. After an uncertain commit check the portfolio first |
| Languages | English, European Portuguese, Spanish, Italian, French and German |
| How we know it works | Compare `import_started` with `import_cancelled`, `import_failed`, `import_mapped` (ready for review), `import_reviewed` and the existing server `import_committed`. Client events use the portfolio kind and broker CSV format, with fixed failure classes only. No filenames, row contents or broker identifiers |
| Code | `apps/web/components/portfolio/PortfolioTransactionImportModal.tsx`, `apps/mobile/src/features/portfolios/use-portfolio-import.ts`, `apps/api/src/controller/portfolio-import-session.ts`, `packages/shared/lib/analytics/import-funnel.ts` |

#### Bank alert banner

| Field | |
|---|---|
| Purpose | The [bank connection alert](#bank-connection-alert) on Home: the most urgent one in words, and how many more |
| Audience and conditions | The same decision as the email, for the person's own connections. From the end date on it says the access ended, or, if the bank ended it early, still that. It does not depend on the email or push switches |
| Timing and frequency | On Home until fixed or dismissed. Dismissing hides those alerts on that browser or phone; the next stage, or a new failure, shows again |
| Never when | The access ended, on its date or early, and a Reconnect took over any of its accounts, even if one stayed behind, for as long as that connection is not removed; the connection was removed or has no open account; the list could not load. A mobile app older than the ended access alert leaves it out |
| Consent | None asked |
| Action | Reconnect, or open the bank provider settings and the guide when Enable Banking refuses the key |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`bank_alert_banner`) |
| Code | `apps/web/components/home-overview/BankAlertsBanner.tsx`, `apps/mobile/src/features/net-worth/bank-alert-banner.tsx`, `services/bank-sync-alerts/bank-sync-alert-in-app.ts` |

Adding the same bank again without Reconnect does not count as reconnecting: if it leaves an account
behind, such as a card, the banner about the old access stays, because that account no longer
updates. The same goes for a Reconnect that signed in with another login and brought only new
accounts.

#### Bank connection result

| Field | |
|---|---|
| Purpose | Say whether the bank was connected, and what to try if not |
| Audience and conditions | They just came back from the bank's page: it worked, it failed, or it worked but shared no account |
| Timing and frequency | Once, on the page they started from; gone after a refresh |
| Never when | They closed the bank's page and did not come back through it. On mobile the connection list then shows what happened |
| Consent | None asked |
| Action | Try again, add by hand or import; for no accounts, open Enable Banking to link the bank |
| Languages | All six |
| How we know it works | `bank_connection_completed`, `bank_connection_failed`, and on mobile `bank_connection_abandoned`; [`bank-connection-failures.sql`](analytics/bank-connection-failures.sql) |
| Code | `apps/web/components/settings/BankConnectionReturn.tsx`, `apps/web/components/account/BankConnectionResultNotice.tsx`, `apps/web/components/account/BankAccountSyncStatusBanner.tsx`, `apps/mobile/src/features/banking/connections-route.tsx` |

#### Phone alerts offer (mobile)

| Field | |
|---|---|
| Purpose | Offer the [bank push](#bank-push) when it makes sense: a bank was just connected |
| Audience and conditions | A new connection worked, no push category is on, and the phone has not refused notifications |
| Timing and frequency | Once per phone, whatever the answer |
| Never when | During onboarding, in the demo, without push support or if the phone cannot store the offer or has already shown it |
| Consent | "Turn on" asks for the phone's permission and turns on that category only |
| Action | Turn on, not now, or open the notification settings |
| Languages | All six |
| How we know it works | `push_offer_shown` and `push_category_toggled` (`bankSyncAlerts`) |
| Code | `apps/mobile/src/features/notifications/push-offer.tsx`, `apps/mobile/src/features/notifications/use-push-offer.ts` |

#### Account sync badge

| Field | |
|---|---|
| Purpose | Say how fresh an account is, so a missing payment does not look like a quiet day |
| Audience and conditions | Bank accounts become stale at 24 hours and very stale at 72 hours or without a sync time. On web, an unavailable account takes precedence over a reconnect warning, then freshness |
| Timing and frequency | Web shows the time even when fresh and uses the same warning colour at both thresholds. The mobile account list includes the time in the row and its accessible label only for a non-fresh account with a usable time |
| Never when | Accounts added by hand |
| Consent | None asked |
| Action | None on the badge itself |
| Languages | All six |
| How we know it works | Synthetic `account-sync-status.service.test.ts` checks freshness boundaries, incident priority and manual accounts. The service event `account_sync_succeeded` covers a full scheduled refresh. It cannot establish a particular badge was seen or an individual account recovered. |
| Code | `apps/web/components/account/AccountSyncBadge.tsx`, `services/account/account-sync-status.service.ts`, `apps/mobile/src/features/accounts/accounts-screen.tsx` |

#### Account forecast shortfall

| Field | |
|---|---|
| Purpose | Show the first day scheduled payments could take the balance below zero and the projected balance in the account currency. Spending and income yet to be recorded can change it |
| Audience and conditions | Anyone who can see the open checking, savings or cash account, including a household viewer or someone with a read share. The current 30-day forecast must be complete, start at the account balance and include a payment on the first negative day |
| Timing and frequency | On account detail beside the forecast. Dismiss hides only this warning for the current visit. A change to the opening, first shortfall or contributing payments updates it. It disappears when the shortfall clears, the data expires or access ends |
| Never when | Amounts are hidden, the opening is negative, the projection only reaches zero, the account type is unknown or a card, the balance is unavailable, derived or stale, conversion data is missing or provisional, or a required read failed |
| Consent | In the app only. Measurement follows usage analytics. Dismissal stays in memory for this visit |
| Action | Review payments opens the scheduled items through that day, including those beyond the preview. The mobile page also lists that day's payments and opens the rest in place. It records no transactions and leaves the ordinary forecast in place |
| Languages | All six |
| How we know it works | [Inspection outcomes](analytics/inspection-outcomes.md) uses `in_app_nudge_interacted` with `forecast_shortfall`. Count the visible offer (`shown`), request (`clicked`), visible contributing payments through the first shortfall (`completed`) and warning dismissal (`dismissed`). Inspection says nothing about a payment or resolution |
| Code | `packages/shared/lib/account-shortfall`, `apps/web/components/account/ForecastShortfall.tsx`, `apps/mobile/src/features/accounts/forecast-card.tsx` |

#### Account bank unavailable notice

| Field | |
|---|---|
| Purpose | Show when the bank first reported the account unavailable. It may have stopped sharing the account or the account may have closed |
| Audience and conditions | Anyone who can see this linked account on web or mobile, including with amounts hidden |
| Timing and frequency | On account detail until the bank shares the account again. The web [account sync badge](#account-sync-badge) stays brief |
| Never when | The account is hidden, manual or has no valid `bankUnavailableSince` date |
| Consent | No separate consent to show this notice. No new notifications or analytics |
| Action | Review bank connections opens Settings → Connections on web or More → Bank connections on mobile. Only for an open account when the server confirms the person manages the current connection and supports the provider. A member can manage their own connection even with a read share. Household viewers cannot. Otherwise, check with the bank or whoever linked the account. Opening the list starts no sync or bank visit |
| Languages | All six |
| How we know it works | Synthetic `account-bank-unavailable.http.test.ts` checks who is offered the connection link. `AccountBankUnavailable.test.tsx` and `account-detail-screen.test.tsx` check the route. In `enable-banking-provider-sync.test.ts`, a subsequent successful transaction response for that account clears the date, even with no rows. Navigation or losing access cannot establish recovery. |
| Code | `apps/api/src/controller/account/accounts.ts`, `apps/web/components/account/AccountBankUnavailable.tsx`, `apps/mobile/src/features/accounts/account-detail-screen.tsx` |

#### Joint account question

| Field | |
|---|---|
| Purpose | Avoid the same account twice in a household |
| Audience and conditions | Their bank link found an account another member already linked |
| Timing and frequency | Until answered; there is no "later" button. On the web: Home, onboarding, the bank connections and after coming back from the bank. On mobile: the bank connections |
| Never when | Nothing to decide. A household viewer sees it without the buttons |
| Consent | None asked |
| Action | Use the household's account (its owner then gets [Account shared](#account-shared)), or add a separate copy |
| Languages | All six |
| How we know it works | Private. Synthetic `bank-link-existing-account.http.test.ts` verifies that using a private household account grants read access without duplication, a separate choice adds a copy, and only the linking member can decide once. Connection completion alone cannot distinguish the choices. |
| Code | `apps/web/components/banking/ExistingAccountOffers.tsx`, `apps/mobile/src/features/banking/existing-account-offers-section.tsx` |

#### Same card question

| Field | |
|---|---|
| Purpose | Match a card after a reconnect, so its history stays in one place |
| Audience and conditions | A reconnect found a card that looks like one they already have, without being sure |
| Timing and frequency | Until answered or dismissed, in the same places as the joint account question. The answer is kept on the server |
| Never when | Nothing to decide. A household viewer sees it without the buttons |
| Consent | None asked |
| Action | Same card, a different card, or dismiss |
| Languages | All six |
| How we know it works | Private. Synthetic `bank-link-reconnect-card.http.test.ts` checks that a match keeps one account, a different card adds one, and dismissal adds none. It rejects repeated answers and answers from another member. Do not track card matches. |
| Code | `apps/web/components/banking/ReconnectCardQuestions.tsx`, `apps/mobile/src/features/banking/reconnect-card-questions-section.tsx` |

#### Old provider banner (web)

| Field | |
|---|---|
| Purpose | Ask to move accounts from the old bank provider to a new connection |
| Audience and conditions | They still have an account on the old provider, or a move not finished |
| Timing and frequency | On Home until the move is finished; cannot be dismissed |
| Never when | No such account. The mobile app does not show it |
| Consent | None asked |
| Action | Open the bank connections |
| Languages | All six |
| How we know it works | Synthetic `LegacyBankMigrationBanner.test.tsx` checks the connections link through a pending match. `enable-banking-reconnect.test.ts` checks that a confirmed migration preserves the account and history and cannot run twice. Opening settings or linking a bank cannot establish migration. |
| Code | `apps/web/components/home-overview/LegacyBankMigrationBanner.tsx` |

### In the apps: suggestions and offers

| Message | Where | Goes away when |
|---|---|---|
| [Budget alerts offer](#budget-alerts-offer-mobile) | Mobile | Answered or left, once per phone |
| [Card reminders offer](#card-reminders-offer-mobile) | Mobile | Answered or left, once per phone |
| [Home insights](#home-insights) | Web, mobile | No longer true |
| [Is this the same money?](#is-this-the-same-money) | Web, mobile | Linked, or dismissed for a year |
| [First spending insight](#first-spending-insight) | Web, mobile | Dismissed or spending spans another month |
| [Rule suggestion](#rule-suggestion) | Web, mobile | Answered or ignored |
| [Ready-made rules offer](#ready-made-rules-offer) | Web, mobile | Installed or declined |
| [Rule apply offer](#rule-apply-offer) | Web, mobile | Answered or closed |
| [Recurring expense review](#recurring-expense-review) | Web, mobile | No eligible payments left or hidden for 14 days |
| [Recurring charge change](#recurring-charge-change) | Web, mobile | Dismissed for this charge or no longer eligible |
| [Budget suggestions card](#budget-suggestions-card) | Web, mobile | Finishing the wizard, leaving the first saved month or closing the category editor |
| [Passkey offer](#passkey-offer-web) | Web | Answered; once |
| [Assistant introduction](#assistant-introduction-web) | Web | Answered |
| [Confirm your email notice](#confirm-your-email-notice) | Web, mobile | Confirmed |
| [AI allowance notice](#ai-allowance-notice) | Web, mobile | The next day |
| [Portfolio status notices](#portfolio-status-notices-web) | Web | The data is complete |
| [Unconverted amounts and FX notices](#unconverted-amounts-and-fx-notices) | Web, mobile | The figures are complete |
| [Store rating prompt](#store-rating-prompt-mobile) | Mobile | Answered or closed; at most once per app version |

#### Budget alerts offer (mobile)

| Field | |
|---|---|
| Purpose | Offer [budget push](#budget-push) while setting up a budget |
| Audience and conditions | A first budget was created successfully from an empty budget list and budget push is off |
| Timing and frequency | On the new budget’s month or the fallback list, once per phone even if ignored |
| Never when | During onboarding, in the demo, without push support, after permission was refused or if the phone cannot remember the offer |
| Consent | Only “Turn on” asks for permission if needed and enables `budgetAlerts`. Email stays as it was |
| Action | Turn on, decline or open notification settings. The offer explains that amounts stay off the lock screen |
| Languages | All six |
| How we know it works | `push_offer_shown` and `push_category_toggled` (`budgetAlerts`) |
| Code | `apps/mobile/src/features/budgets/budget-create-route.tsx`, `apps/mobile/src/features/notifications/push-offer.tsx` |

#### Card reminders offer (mobile)

| Field | |
|---|---|
| Purpose | Offer [card payment push](#card-payment-push) alongside a statement |
| Audience and conditions | The card owner views a loaded statement or imports transactions into a card and card reminders by push are off |
| Timing and frequency | On the statement or import result, once per phone across both screens even if ignored |
| Never when | During onboarding, in the demo, without push support, after permission was refused or if the phone cannot remember the offer |
| Consent | Only “Turn on” asks for permission if needed and enables `creditCardDueReminders`. Email stays as it was |
| Action | Turn on, decline or open notification settings. The offer explains that amounts stay off the lock screen |
| Languages | All six |
| How we know it works | `push_offer_shown` and `push_category_toggled` (`creditCardDueReminders`) |
| Code | `apps/mobile/src/features/accounts/credit-card-statement-section.tsx`, `apps/mobile/src/features/transactions/transaction-import-review-route.tsx`, `apps/mobile/src/features/notifications/push-offer.tsx` |

#### Home insights

| Field | |
|---|---|
| Purpose | Point at a category that is far from normal, or a budget likely to run over |
| Audience and conditions | From day seven. Up to three top-level categories with positive spending at least 25% above or below the average for the same days of the previous three months. The average must reach 20 in the display currency. Budget cards require positive spending projected to exceed the amount available |
| Timing and frequency | On Home while it is true; cannot be dismissed one by one, but "Customize home" hides the section |
| Never when | Nothing unusual. No spending comparison with incomplete history, and no pace warning with incomplete spending or rollover |
| Consent | None asked. No AI is involved |
| Action | Opens the transactions or the budget behind it; "Ask the assistant" on the web when it is available |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`home_insights`) |
| Code | `services/insights/insights.generators.ts`, `services/insights/insights.constants.ts`, `apps/web/components/home-overview/InsightsSection.tsx`, `apps/mobile/src/features/net-worth/home-sections.tsx` |

#### Is this the same money?

| Field | |
|---|---|
| Purpose | Avoid counting an investment twice, once as an account and once as a portfolio |
| Audience and conditions | They see an investment account no portfolio is linked to, and the household has a portfolio with no link. The amounts are not compared |
| Timing and frequency | On Home, with the balance sheet. "Dismiss" hides it for a year on that browser or phone |
| Never when | Everything is linked |
| Consent | None asked |
| Action | Link a portfolio |
| Languages | All six |
| How we know it works | Private. Synthetic `portfolio-account-link.test.ts` checks the saved link and visibility. `net-worth.portfolio-account-link.test.ts` checks that holdings count once, cash-only accounts still add separately and members cannot infer a hidden link. Dismissal establishes no link. |
| Code | `services/portfolio/portfolio-account-link.ts`, `apps/web/components/home-overview/PortfolioLinkSuggestion.tsx`, `apps/mobile/src/features/net-worth/portfolio-link-suggestion.tsx` |

#### First spending insight

| Field | |
|---|---|
| Purpose | Show where money went before a comparison would be useful |
| Audience and conditions | On the default Transactions list, exactly one calendar month through today has positive spending in the viewer’s cash flow. One expense is enough. Category spending uses the same visible accounts, split lines, linked refunds and viewer currency as the Accounts overview |
| Timing and frequency | Until spending covers another month or the person dismisses it on this device for this household. The review link disappears when no spending lacks a category |
| Never when | Demo, privacy mode, incomplete or unavailable totals, a filtered list or no spending. Hidden rows, transfers between own accounts, expired entries, income and categories excluded from spending cannot trigger it |
| Consent | In the app only. No email or push. Analytics is optional and has no effect on eligibility |
| Action | Name the month, largest category and amount. Members who can edit can open the same dates with only uncategorized outgoing spending, choose a category and confirm or cancel. Read-only rows stay read-only. Split lines use the existing split editor. A [rule suggestion](#rule-suggestion) still needs its own decision |
| Languages | All six |
| How we know it works | With usage analytics on, `in_app_nudge_interacted` for `first_spending` records `shown`, `clicked` to open review, `dismissed` and `completed` after the API accepts a confirmed category choice. No dates, amounts, names, merchants or transaction identifiers |
| Code | `packages/shared/lib/first-spending`, `apps/web/components/account/FirstSpendingInsight.tsx`, `apps/mobile/src/features/transactions/first-spending-insight.tsx` |

#### Rule suggestion

| Field | |
|---|---|
| Purpose | Save repeating the same category change |
| Audience and conditions | They changed the category of similar transactions the same way at least three times in 90 days |
| Timing and frequency | Right after the change: 15 seconds on the web, a sheet on mobile. Ignored, it returns with the next similar change. "Don't suggest again" is kept on the server, for good |
| Never when | It was declined for that pattern |
| Consent | None asked. No rule is made without their confirmation |
| Action | Create rule, or don't suggest again |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`rule_suggestion`) |
| Code | `services/rules/rule-suggestion.service.ts`, `apps/web/components/rules/useRuleSuggestionPrompt.ts`, `apps/mobile/src/features/rules/rule-suggestion-prompt.tsx` |

#### Ready-made rules offer

| Field | |
|---|---|
| Purpose | Offer a set of rules for the shops and services of the person's country |
| Audience and conditions | There is a set for their language and country, and the household has none of it |
| Timing and frequency | In Settings, Rules; on the web also at the end of onboarding. "Not now" hides it for good on that browser, and only until the app restarts on mobile |
| Never when | Any of the set is installed; on mobile, in the demo, for a household viewer, or once the household has every rule it can have |
| Consent | None asked. Nothing is installed without a preview and a confirmation |
| Action | Preview, then add |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`ready_made_rules`) |
| Code | `apps/web/components/rules/RulePresetOffer.tsx`, `apps/mobile/src/features/rules/rule-preset-offer.tsx` |

#### Rule apply offer

| Field | |
|---|---|
| Purpose | Show how many existing transactions a saved rule would change |
| Audience and conditions | They save an active rule and the preview finds changes. Installing ready-made rules in Settings also offers to run all active rules if any were added |
| Timing and frequency | After each qualifying save or installation. Closing the dialog or sheet during a run leaves it running in the background |
| Never when | The preview fails or finds no changes. Opening the dialog or sheet by hand can still show a zero count |
| Consent | Only confirmation starts a run. It includes hidden transactions but skips accounts the person cannot edit |
| Action | Apply or choose "Not now" |
| Languages | All six |
| How we know it works | Synthetic `ApplyRulesDialog.test.tsx` and `rule-apply-offer.test.tsx` check the preview, confirmation and reported result. `rule-run.test.ts` checks that the dry run leaves rows untouched, the completed job changes eligible rows only and a repeat changes nothing. Queue acceptance alone cannot establish completion. |
| Code | `apps/web/components/rules/ApplyRulesDialog.tsx`, `apps/mobile/src/features/rules/rule-apply-offer.tsx`, `services/rules/rule-run.service.ts` |

#### Recurring expense review

| Field | |
|---|---|
| Purpose | Find bills and subscriptions that still need a decision while planning spending |
| Audience and conditions | A household owner, admin or member viewing Budgets for everyone with at least one budget and one detected candidate below 90 confidence on a visible, open account they can edit |
| Timing and frequency | One link after the budget list. Hide for now silences it for 14 days on this device for this person and household. It disappears when the last eligible payment leaves the queue |
| Never when | Amounts are hidden, a member filter is active, the account is read-only, the person is a viewer or in the demo, or the required data is unavailable. Skip confirmed, dismissed, paused, ended and already included payments |
| Consent | Optional in the app. Analytics follow the person's choice and never determine eligibility |
| Action | Open Needs review in Bills & subscriptions. Only an explicit Confirm or Not recurring decision changes a payment. Opening or hiding the link never scans, confirms or changes a budget |
| Languages | All six |
| How we know it works | Compare `in_app_nudge_interacted` for `recurring_review` by platform. Count `shown`, `clicked` and `dismissed` separately from `completed`, sent for each successful queue decision reached from Budgets. No payment details or identifiers |
| Code | `apps/web/components/budget/RecurringReviewLink.tsx`, `apps/mobile/src/features/budgets/recurring-review-link.tsx`, `packages/shared/lib/recurring-review/index.ts`, `apps/web/app/[locale]/(full-layout)/accounts/recurring/recurring-client.tsx`, `apps/mobile/src/features/recurring/recurring-route.tsx` |

#### Recurring charge change

| Field | |
|---|---|
| Purpose | Show when the amount paid on a confirmed bill or subscription changed |
| Audience and conditions | Anyone who can see the open account, including a viewer. The latest two settled charges on the series must be one cycle apart and differ by at least 10% of the earlier charge and at least 2 units in the same comparison currency. A variable bill must also fall outside its confirmed range |
| Timing and frequency | On opening or refreshing Bills & subscriptions. Show one change at a time, newest first. Stop when access or eligibility ends or the person dismisses this payment on this device. A different payment can qualify later |
| Never when | Amounts are hidden, the server supplies no comparison, the series is unconfirmed or inactive, or the payments are ambiguous. Exclude hidden, pending and expired entries, refunds, transfers, duplicate cycles, missing or estimated conversions and insufficient history within the detector’s 28 months |
| Consent | Optional in the app. Only an opaque key scoped to this reader, household, account, series and payment and a dismissal expiry stay on the device. Measurement follows usage analytics. No email or push |
| Action | Compare dates and amounts. View series opens the matching account, schedule and expected amount in a read-only panel. Dismiss change hides only the observation. Neither action updates the bill or starts detection |
| Languages | All six |
| How we know it works | [Inspection outcomes](analytics/inspection-outcomes.md) uses `in_app_nudge_interacted` with `recurring_change`. Count the visible offer (`shown`), request (`clicked`), visible matching series (`completed`) and change dismissal (`dismissed`). The separate `recurring_review` measures queue decisions. Neither measures savings |
| Code | `apps/api/src/services/recurring/recurring-charge-changes.ts`, `packages/shared/lib/recurring-review/index.ts`, `apps/web/components/recurring/RecurringChargeReviews.tsx`, `apps/mobile/src/features/recurring/recurring-screen.tsx` |

#### Budget suggestions card

| Field | |
|---|---|
| Purpose | Suggest a category limit from the median spending on visible, open accounts over the last three complete budget months, rounded up to a multiple of five |
| Audience and conditions | Someone choosing categories in the web wizard, a member who just created their first budget on mobile, or someone editing a category in either app |
| Timing and frequency | Home’s spending, budgeting and all-in-one choices open required setup. Web shows suggestions first after creation. Mobile offers a review on the first saved month until completion or leaving that view. Individual editors remain available later |
| Never when | No suggestion with fewer than two months of spending or a zero median. Mobile skips missing categories and unknown recurrences, viewers and demo profiles. A link alone cannot open a first-save review. Manual setup still works without history. A failed request leaves individual editors usable without a suggestion |
| Consent | Navigation changes nothing. Creation and category changes each require confirmation. Usage analytics is optional and independent of eligibility |
| Action | Web applies one or all. On mobile, choose suggestions, edit the amounts per occurrence, check the monthly total and save for that month only. Closing discards unsaved edits. Retry checks the month and skips confirmed writes. In either editor, fill an amount and save |
| Languages | All six |
| How we know it works | With usage analytics enabled, `budget_suggestions_completed` records Finish after successful application on web or confirmation of all selected changes on mobile. No event properties. Compare with `first_budget_created` for first budgets |
| Code | `apps/web/components/budget/BudgetSuggestionsCard.tsx`, `apps/web/components/budget/BudgetCategoryEditSheet.tsx`, `apps/web/app/[locale]/(no-layout)/budgets/wizard/categories/page.tsx`, `apps/mobile/src/features/budgets/first-budget-review.tsx`, `apps/mobile/src/features/budgets/use-budget-suggestions.ts`, `apps/mobile/src/features/budgets/budget-category-editor.tsx`, `services/budget/budget-suggestions.service.ts`, `services/budget/budget-suggestions.ts` |

#### Passkey offer (web)

| Field | |
|---|---|
| Purpose | Offer a safer and quicker way to sign in |
| Audience and conditions | They just signed in with a password, have no passkey, and the server and browser support them |
| Timing and frequency | Once per account and browser. Adding one or "Not now" ends it for good there |
| Never when | It was answered in that browser; the browser does not store the answer |
| Consent | None asked |
| Action | Add a passkey, or not now |
| Languages | All six |
| How we know it works | `in_app_nudge_interacted` (`passkey_offer`) |
| Code | `apps/web/components/auth/PasskeyOffer.tsx`, `apps/web/lib/auth/passkey-offer.ts` |

#### Assistant introduction (web)

| Field | |
|---|---|
| Purpose | Explain what the AI assistant reads and where it goes, before the first question |
| Audience and conditions | They opened the assistant, on a server that has one, and have not turned it on |
| Timing and frequency | Each time they open it until they answer. "Not now" also hides the assistant's button; Settings brings it back. Kept on the account |
| Never when | The server has no assistant; they hid AI features |
| Consent | This is the consent: nothing is sent to the AI provider before "Enable" |
| Action | Enable, or not now |
| Languages | All six |
| How we know it works | Private. Synthetic `AssistantPanel.test.tsx` checks that chat waits for accepted consent, “Not now” hides the launcher and closing alone saves nothing. Keep consent choices and questions out of analytics. |
| Code | `apps/web/components/assistant/AssistantConsentScreen.tsx`, `apps/web/components/assistant/AssistantPanel.tsx` |

#### Confirm your email notice

| Field | |
|---|---|
| Purpose | Say why an AI feature did not run, and send a confirmation link on request |
| Audience and conditions | They used an AI feature with an address not yet confirmed, on a server that asks. On the web: the assistant, receipt reading and imports. On mobile: receipt reading and imports |
| Timing and frequency | Where they were, each time, until confirmed |
| Never when | The server does not ask |
| Consent | None asked |
| Action | [Send or resend the email](#confirm-your-address); in an import, match the columns again |
| Languages | All six |
| How we know it works | Private. Synthetic `EmailVerificationNotice.test.tsx` and `column-match-notice.test.tsx` check resend, failure and retry. A sent request can still leave the address unverified. [Confirmation](#confirm-your-address) requires a separate action. |
| Code | `apps/web/components/auth/EmailVerificationNotice.tsx`, `apps/mobile/src/features/imports/column-match-notice.tsx`, `apps/mobile/src/features/transactions/transaction-ocr-screen.tsx` |

#### AI allowance notice

| Field | |
|---|---|
| Purpose | Say the household used today's AI allowance, and when it comes back |
| Audience and conditions | An AI feature was refused because the day's allowance is gone |
| Timing and frequency | Where they were, until midnight UTC |
| Never when | There is allowance left |
| Consent | None asked |
| Action | None; an import goes on with the columns picked by hand |
| Languages | All six |
| How we know it works | Synthetic `AiAllowanceNotice.test.tsx` and `column-match-notice.test.tsx` check the reset explanation and absence of a retry action on mobile. `ai-allowance.service.test.ts` verifies renewed access on the next UTC day for a daily cap. No evidence that someone retried or completed an import. |
| Code | `apps/web/components/assistant/AiAllowanceNotice.tsx`, `apps/mobile/src/features/imports/column-match-notice.tsx` |

#### Portfolio status notices (web)

| Field | |
|---|---|
| Purpose | Explain why a portfolio's chart or split is not complete yet |
| Audience and conditions | The price history is still loading, partial or unavailable; or some holdings have no known type |
| Timing and frequency | On the portfolio's page until resolved; cannot be dismissed |
| Never when | Everything is known |
| Consent | None asked |
| Action | None |
| Languages | All six |
| How we know it works | Synthetic `PortfolioStatusNotices.test.tsx` checks that processing, partial and unavailable history have distinct warnings. Ready history clears its own warning and classification clears the other independently. A disappearing warning cannot establish someone read it. |
| Code | `apps/web/components/portfolio/PortfolioHistoryStatusBanner.tsx`, `apps/web/components/portfolio/PortfolioUnclassifiedHoldingsBanner.tsx` |

#### Unconverted amounts and FX notices

| Field | |
|---|---|
| Purpose | Explain when a missing exchange rate makes a total, chart or gain incomplete |
| Audience and conditions | An account or transaction is left out, a portfolio is missing on some days of its history, or a fee that could not be converted counts as zero |
| Timing and frequency | Beside the affected figures each time they appear, until conversion is complete. Cannot be dismissed |
| Never when | The data is complete or the server reports no missing conversions |
| Consent | None asked |
| Action | None. Both apps name the affected currencies when known. The web note then explains that rates update automatically |
| Languages | All six |
| How we know it works | Synthetic `UnconvertedTotalWarning.test.tsx`, `unconverted-amounts-note.test.tsx` and both clients’ `fee-conversion-notice.test.tsx` check omissions are explained and complete figures need no warning. Display alone cannot establish that rates recovered or anyone saw the warning. |
| Code | `apps/web/components/ui/UnconvertedAmountsNotice.tsx`, `apps/web/components/portfolio/PortfolioHistoryCurrencyNotice.tsx`, `apps/web/components/portfolio/FeeConversionNotice.tsx`, `apps/mobile/src/components/ui/unconverted-amounts-note.tsx`, `apps/mobile/src/features/portfolios/portfolio-performance-chart.tsx`, `apps/mobile/src/features/portfolios/fee-conversion-notice.tsx` |

#### Store rating prompt (mobile)

| Field | |
|---|---|
| Purpose | Get ratings in the App Store and on Google Play from people the app already works for |
| Audience and conditions | Their own account shows transactions a bank sync brought, or an import on this phone wrote rows; and they opened the app on at least three different days |
| Timing and frequency | On Home with its figures loaded, after four seconds without a touch and at least 15 seconds after the app opened or came back. At most once per app version and once in 14 days. It is the phone's own prompt, with no question of ours before it and no button that opens it. The store decides whether it shows, and never says |
| Never when | During onboarding, a return or weekly review, bank key activation, the demo or the [example data](#example-data). Skip after any failure since startup, while Home shows a bank problem, with app lock on, in TestFlight or an older development build, or without the Play Store on Android. Home must be in front with no sheet or menu open. On Android the system prompt can still cover something opened a moment later |
| Consent | None asked. The phone keeps, and sends nowhere: how many days the app was opened (up to three) with the last of them, whether an import brought data, and the version and day of the last request. All but the last request, which belongs to the phone, is cleared when the session ends or another account takes over |
| Action | Rate, or close it |
| Languages | The phone's; the text is Apple's or Google's |
| How we know it works | With usage analytics, `rating_prompt_requested` counts a request to the operating system. Synthetic `use-rating-prompt.test.tsx` checks one request per version on the device, none when unavailable or after leaving Home. Only the stores report aggregate ratings. Display, cancellation and individual ratings are unknown. |
| Code | `apps/mobile/src/features/rating/use-rating-prompt.ts`, `apps/mobile/src/lib/rating/rating-rule.ts` |

### Emails to the team

[Sign-up and account deletion alerts](#sign-up-and-account-deletion-alerts) and
[support requests and feedback](#support-requests-and-feedback) go to the server's support inbox
(`SUPPORT_EMAIL`), never to a user.

#### Sign-up and account deletion alerts

| Field | |
|---|---|
| Purpose | Let the team follow who arrives and who leaves |
| Audience and conditions | The support inbox, when someone creates or deletes an account |
| Timing and frequency | At once, one per event |
| Never when | There is no support inbox: they are only logged |
| Consent | None: internal. They contain the person's email address |
| Action | None |
| Languages | English |
| How we know it works | The service events `signup` and `account_deleted` count account changes. Synthetic `email.test.ts` checks routing and suppression without a team inbox. Neither change proves delivery or staff review. Keep internal correspondence private. |
| Code | Template `internal-alert`; `services/email/email.ts`, `controller/auth.ts`, `services/account/account-deletion.service.ts` |

#### Support requests and feedback

| Field | |
|---|---|
| Purpose | Bring what people write to someone who can answer |
| Audience and conditions | The support inbox, when someone sends the website's contact form or the feedback form in the apps |
| Timing and frequency | At once, one per message |
| Never when | No support inbox disables both. Feedback also requires an email provider. The contact form reports success only after provider acceptance and requires a valid CAPTCHA when configured |
| Consent | The person wrote to us |
| Action | Reply: it goes to the person |
| Languages | English around the text the person wrote |
| How we know it works | Split `feedback_submitted` by surface with usage analytics. Web records provider acceptance. Mobile records a mail app handoff that can still be cancelled. Synthetic `Feedback.test.tsx` and `more-route.test.tsx` check failures. `support.test.ts` and `feedback.test.ts` check provider acceptance and disabled instances. No support tracking, inbox receipt or reply measurement. |
| Code | Template `internal-alert`; `controller/support.ts`, `controller/feedback.ts` |

## Emails sent by hand

One-off emails written and sent by the maintainer, outside the catalogue. Because no automated job
sends them, whoever prepares a send must follow the written rule (Decision #6B):

- **Frequency:** at most one manual email per person in 90 days.
- **Exclusions:** never send to anyone who paused all optional email (`appuser.marketing_opt_out`
  is set), turned tips off (`email_notification_preference.growth_emails_enabled = false`), or was
  promised "this is the last email" (`appuser.last_activation_email_at` is set).
- **Unsubscribe:** every manual email must include an unsubscribe link.
- **Register first:** add a row to the register below before sending, with what the email promises.
  If a manual email promises silence ("this is the last one"), stamp
  `appuser.last_activation_email_at` on its recipients so the promise survives the 30-day
  `sent_email` retention purge (`services/privacy/retention-period.ts`).

Before the first manual send after upgrading, check earlier promises against the private sending
records. The daily purge preserves promises still on file from the original one-off reminder
and the automated last reminder.
For earlier manual promises, record the timestamp from the original send on each recipient’s
account. Keep recipient lists and the per-person 90-day history private.

The three-day rule and the weekly limit count a manual email only if its sending was recorded in
the server's list of sent emails (`sent_email`). The register describes each send. Keep audience sizes, results and names out of it.

| Date | Email | To whom | Promised |
|---|---|---|---|
| 2026-12-14 to 2026-12-19 | WonderMoney is now free and open source | People who had signed up before October 2026 | None recorded |
| 2026-12-20 | A request for feedback | People who had signed up since October 2026 | An answer to every reply, and word when something they asked for ships |
| 2026-12-28 | "Your account is still empty" | People who had signed up some time before and had no data | That it is the last email about it |

<a id="open-decisions"></a>

## Decisions

**All seven decisions are settled.** Decisions 1, 2 and 4 through 7 use option B.
Decision 3 uses option C. If a choice changes, record the date and update the affected
catalogue entries.

### 1. Which message wins when several are due

**Status: Decided (2026-12-29) — B.**

When the 1st of the month in Lisbon time is a Monday (such as Monday 1 February 2027),
`Weekly insights` is skipped cleanly in both `apps/api/src/jobs/financial-emails.coordinator.ts`
and `apps/api/src/services/email/financial-email-user-worker.service.ts` so `Monthly story` is the
only digest sent that morning.

- **A.** Leave it as it is.
- **B.** When the 1st is a Monday, send only the monthly story and skip that week's summary.
- **C.** An order for every optional email, one a day: alerts first, then summaries, then tips.

### 2. A weekly limit for optional messages

**Status: Decided (2026-12-29) — B.**

A rolling seven-day cap of at most three optional emails per person
(`withinOptionalEmailWeeklyCap` / `optionalEmailCountSince` in
`apps/api/src/services/email/recent-optional-email.ts`) is enforced across non-urgent optional
senders: `activation-nudge`, `last-activation-nudge`, `first-data-email`, `goal-first-plan`, `quiet-email`,
`bank-key-lapse-rescue`, `import-reminder`, `weekly-insights`, `monthly-story` and `budget-alert` (email only — budget push
is never suppressed). Urgent/actionable categories (`BANK_SYNC_ALERTS`, `ACCOUNT_RECOVERY`,
`CREDIT_CARD_DUE_REMINDERS`) and always-sent emails are exempt from being blocked by the cap.
Urgent optional emails sent in the window still count toward the seven-day total for non-urgent
senders; always-sent emails (`welcome:v1`, `security:*`, `bank-key-setup-link:v1`, and the rest)
never count.

- **A.** No limit.
- **B.** At most three optional emails in seven days. Bank connection alerts, recovery emails and
  card payment reminders are exempt, as they are about something that costs the person if missed.
- **C.** No limit, but budget alerts at most twice a week, with the crossings gathered.

### 3. Email and push about the same event

**Status: Decided (2026-12-29) — C.**

Keep both channels independent. The mobile app shows the
matching email status beside each push switch. With both on, both messages can arrive.
The email carries the figures and the push keeps amounts off the lock screen.

### 4. Push for new people

**Status: Decided (2026-12-29) — B.**

Keep push off by default. Alongside the existing
[bank offer](#phone-alerts-offer-mobile), offer [budget alerts](#budget-alerts-offer-mobile)
after creating a first budget and [card reminders](#card-reminders-offer-mobile) on viewing
or importing a card statement. Each offer appears once per phone, outside onboarding.

### 5. Moments with no message

**Status: Decided (2026-12-29) — B.**

- **Decided 2026-12-28:** a bank access that ended keeps its [banner](#bank-alert-banner) and sends
  one [email](#bank-connection-alert) three days later, so it is no longer in this list.
- **Decided 2026-12-29 (option B):** accepting an invitation sends
  [Household invitation accepted](#household-invitation-accepted) to the inviter, and removing a
  member sends [Removed from household](#removed-from-household) to the removed person (leaving
  voluntarily stays silent).
- [Import recovery](#import-recovery) covers a failed or unfinished first import.

When a pending key expires after seven days, its Home card disappears. The
[bank key lapse rescue](#bank-key-lapse-rescue) can go once if the household has no data.

The remaining moments trigger no separate email or push notification.

| Moment | What exists |
|---|---|
| A member leaves voluntarily | They disappear from the household settings |
| First goal created | Nothing beyond the page itself |

- **A.** Leave them all.
- **B.** Two messages: an email to the inviter when an invitation is accepted, and one to a person
  who was removed.
- **C.** All of them, celebrations included.

**Recommendation: B.** Those two tell someone a fact they need and cannot easily find. [First budget saved](#first-budget-saved)
and [Goal reached](#goal-reached) now have inline confirmations only. Creating a goal stays silent.

### 6. Rules for emails sent by hand

**Status: Decided (2026-12-29) — B.**

Manual emails follow the written rule in [Emails sent by hand](#emails-sent-by-hand): at most one
per person in 90 days; never to anyone who paused all optional email, turned tips off, or has
`appuser.last_activation_email_at` set; an unsubscribe link in each; and an entry in the register
before sending. `appuser.last_activation_email_at` is written when
[last reminder](#last-reminder) sends (and when a manual email promises silence) and checked by both
activation reminders so "this is the last email" promises survive the 30-day `sent_email` retention
purge.

- **A.** Decide each time.
- **B.** A written rule: at most one per person in 90 days; never to anyone who paused all optional
  email or turned tips off, nor to someone told "this is the last one"; an unsubscribe link in
  each; recorded in the register above before sending.
- **C.** No more emails by hand: a message worth sending becomes an entry in the catalogue.

### 7. The test a new message must pass

**Status: Decided (2026-12-29) — B.**

Every pull request that adds a new user-facing message answers five questions (matching the
catalogue entry fields in `docs/user-journeys.md`):

1. What does the person learn or avoid?
2. Would they miss it if it did not come?
3. What stops it?
4. What is the one action?
5. How will we know it works, or why is that not measured?

- **A.** Leave it to review.
- **B.** Five questions answered in the pull request: What does the person learn or avoid? Would
  they miss it if it did not come? What stops it? What is the one action? How will we know it
  works, or why is that not measured?
- **C.** The same, plus the maintainer's approval of the text in every language.
