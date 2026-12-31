# Analytics events

<!-- Generated from packages/shared/lib/analytics/catalogue.ts by
     `pnpm --filter @wondermoney/shared analytics-events`. Do not edit by hand. -->

Every product analytics event WonderMoney sends. An event that is not listed here cannot be
sent, and adding one is a pull request that edits the catalogue; the rules each entry must
follow are in `packages/shared/lib/analytics/README.md`.

- **Service** events require `ANALYTICS_OUTBOX_MODE=live` on the API. An account can
  object to service analytics separately from the usage analytics switch.
- **Behavioural** events are sent by the web or mobile app, unless the person turned usage
  analytics off.

Every event, these and the page views of the website and the docs site, also carries three
tags (`super-properties.ts`): `app` (`wondermoney`), `surface` (`landing`, `docs`, `web`,
`mobile` or `server`) and `environment` (`production`, `staging` or `development`, from the
surface's own environment setting). They are not listed per event below. Service events also
set the person property `country`: the two-letter country the account was created from, read
offline at sign-up (`signup-country.ts` in the API), when it is known. For test accounts and the
team's own they also set `internal` (`internal-account.ts`), so insights can leave them out; for
everyone else that property is unset.

| Event | Sent from | Tier | Answers | Properties |
|---|---|---|---|---|
| `account_add_sync_failed` | server | service | Bank connection health | A new connection's first sync did not fully succeed.<br>`account_count` (optional): a count. Accounts the sync covered.<br>`attempt`: a count. Which attempt this was, from 1.<br>`contract_version`: `bank-sync.v1`. The version of these properties.<br>`environment`: `production`, `staging`, `development`. The server that ran the sync.<br>`error_category` (optional): one of 9 values, [listed below](#account_add_sync_failed-error_category). The kind of failure.<br>`error_code` (optional): one of 20 values, [listed below](#account_add_sync_failed-error_code). The failure, as a fixed code.<br>`final`: true or false. Whether no further attempt will follow.<br>`flow`: `initial-add`, `scheduled-refresh`. The first sync of a new connection, or a scheduled refresh.<br>`producer`: `pgboss-initial`, `pgboss-scheduled`. The job that ran it.<br>`result`: `full_success`, `partial`, `failed`. How it ended. |
| `account_created` | server | service | Activation | A financial account was added to the household.<br>`method`: `manual`, `bank_connection`, `import`. Entered by hand, brought in by a bank connection, or created while importing a file.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `account_deleted` | server | service | Retention | The person deleted their WonderMoney account. Recorded with the deletion, before the account loses its identity, and delivered although the account no longer exists.<br>none |
| `account_sync_succeeded` | server | service | Bank connection health | A scheduled refresh fully succeeded.<br>`account_count` (optional): a count. Accounts the sync covered.<br>`attempt`: a count. Which attempt this was, from 1.<br>`contract_version`: `bank-sync.v1`. The version of these properties.<br>`environment`: `production`, `staging`, `development`. The server that ran the sync.<br>`error_category` (optional): one of 9 values, [listed below](#account_sync_succeeded-error_category). The kind of failure.<br>`error_code` (optional): one of 20 values, [listed below](#account_sync_succeeded-error_code). The failure, as a fixed code.<br>`final`: true or false. Whether no further attempt will follow.<br>`flow`: `initial-add`, `scheduled-refresh`. The first sync of a new connection, or a scheduled refresh.<br>`producer`: `pgboss-initial`, `pgboss-scheduled`. The job that ran it.<br>`result`: `full_success`, `partial`, `failed`. How it ended. |
| `activation_email_sent` | server | service | Activation | The first of the two activation reminders was sent (the last one records no event): an email, about an hour after sign-up (two days, before the release that moved it), to a person whose household had not started yet (no account, or only accounts added by hand with no transaction). Once per person, so activation can be compared for people who got it.<br>`locale`: `EN`, `PT`, `ES`, `IT`, `FR`, `DE`. The language of the account, which the email was written in.<br>`variant`: `first_account`, `bank_key_waiting`, `first_transactions`. What the email spoke of: `first_account`, the ways to add a first account; `bank_key_waiting`, the Enable Banking key the person generated and has not activated, with a link to the setup; `first_transactions`, the ways to add the first transactions to an account added by hand, when every account of the household was added by hand and none holds a transaction. |
| `ai_client_connected` | server | service | Retention | The person connected an AI client to the MCP server: gave an OAuth client their consent, or created a personal API token with an MCP scope.<br>`method`: `oauth`, `api_token`. An OAuth client (ChatGPT, Claude, another MCP client), or a personal API token with an MCP scope.<br>`client` (optional): `chatgpt`, `claude`, `local`, `other`. Which assistant, from the host of its redirect or client ID: never the host itself. Absent for an API token, which names no client. |
| `ai_client_disconnected` | server | service | Retention | The person disconnected an AI client in Settings: revoked an OAuth client, or revoked a personal API token with an MCP scope. Grants taken back by the server (a password change, a change of household) and tokens that expire send nothing.<br>`method`: `oauth`, `api_token`. An OAuth client (ChatGPT, Claude, another MCP client), or a personal API token with an MCP scope.<br>`client` (optional): `chatgpt`, `claude`, `local`, `other`. Which assistant, from the host of its redirect or client ID: never the host itself. Absent for an API token, which names no client. |
| `bank_connection_abandoned` | mobile | behavioural | Bank connection health | The person closed the bank's consent page before it returned to the app. The connection may still complete, if the bank had already given consent.<br>`provider`: `enable_banking`. The bank data provider: only Enable Banking sends the person to the bank. |
| `bank_connection_completed` | server | service | Bank connection health | A bank connection was linked. Its accounts may arrive later, from the first sync.<br>`provider`: `enable_banking`, `simplefin`. The bank data provider.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `bank_connection_failed` | server | service | Bank connection health | Connecting a bank failed before any sync ran: the provider refused to start it (before the person reached the bank), or linking it failed afterwards (a refused consent, a bad token, a provider error).<br>`provider`: `enable_banking`, `simplefin`. The bank data provider.<br>`reason`: one of 16 values, [listed below](#bank_connection_failed-reason). Why, as a fixed code: never the provider's own message.<br>`step` (optional): `start`, `link`. Where it failed: asking the provider to start the connection, so the person never reached the bank (and the app sent no `bank_connection_started`), or linking it after the bank's consent or with SimpleFIN's token. Absent on events recorded before it existed.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `bank_connection_started` | web, mobile | behavioural | Bank connection health | The person left for the bank to give consent through Enable Banking or submitted a SimpleFIN setup token. The service records the outcome as `bank_connection_completed` or `bank_connection_failed`.<br>`provider` (optional): `enable_banking`, `simplefin`. The bank data provider. |
| `bank_key_activated` | server | service | Bank connection health | The person's Enable Banking key passed the signed test call and became their active key: the pending key WonderMoney generated, under the application ID they entered, or a key and application ID they pasted in by hand (also when it replaces an active one).<br>`method` (optional): `generated`, `pasted`. How the key got there: generated by WonderMoney and activated with its application ID, or pasted in by hand. Absent on events recorded before it existed, which were all generated.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `bank_key_activation_failed` | server | service | Bank connection health | Activating the person's pending Enable Banking key under the application ID they entered failed, once per attempt. The key stays pending.<br>`reason`: `application_not_found`, `application_sandbox`, `application_not_activated`, `credential_refused`, `pending_credential_missing`, `rate_limited`, `provider_unavailable`, `unknown`. Why, as the API's error code without its `enable_banking_` prefix: an ID Enable Banking does not know with this certificate, a Sandbox application, an application not activated by linking an account, another refusal, no pending key (lapsed or replaced), or Enable Banking rate-limited, unreachable or answering something else. Never the provider's message.<br>`provider_code` (optional): a code matching `^(?:[A-Z][A-Z0-9_]{0,63}|[1-5][0-9]{2})$`. What Enable Banking answered, when it was Enable Banking that refused: its error code (`UNAUTHORIZED_ACCESS`, `NO_ACCOUNTS_ADDED`, ...), or the HTTP status when it sent no code. Absent when the API refused before asking it (an ID that is not one, a Sandbox application, no pending key) or got no answer. Never its message or an ID.<br>`automatic` (optional): true or false. Whether the app sent this attempt on its own, retrying a refusal of a key created less than 30 minutes earlier (every 30 seconds for up to 5 minutes), rather than the person pressing Activate. Count only the false ones for the person's own attempts. Absent on events recorded before it existed, which were all the person's own.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `bank_key_certificate_created` | server | service | Bank connection health | WonderMoney generated an Enable Banking key pair for the person and handed out its certificate to register: their pending key, which lapses after seven days unless activated. Creating another replaces it, and sends this again.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `bank_key_setup_abandoned` | server | service | Bank connection health | The daily bank sync sweep deleted the person's pending Enable Banking key, seven days after its certificate was created, never activated.<br>none |
| `bank_key_setup_floating_guide_opened` | web | behavioural | Bank connection health | The Enable Banking key setup was moved into a small window that stays on top of other windows (Document Picture-in-Picture, desktop Chrome and Edge), so its steps stay visible over Enable Banking. Once per move.<br>`step`: `sign_in`, `create_application`, `activate`, `application_id`, `done`. The step shown when it moved. |
| `bank_key_setup_link_opened` | web | behavioural | Bank connection health | The signed-in web app opened the setup from a link explicitly requested by email in the mobile app. The step actually shown is recorded by `bank_key_setup_step_viewed`.<br>`step`: `sign_in`, `create_application`, `activate`, `application_id`. The step requested on the phone. |
| `bank_key_setup_link_requested` | server | service | Bank connection health | The server accepted a request from mobile to email a link to bank key setup on the web. Recorded before sending, even if the provider refuses the email. Rate-limited requests send nothing. Never includes the address or link.<br>`step`: `sign_in`, `create_application`, `activate`, `application_id`. The requested step, before activation. |
| `bank_key_setup_started` | web, mobile | behavioural | Bank connection health | The Enable Banking key setup opened, once per opening: the web wizard, or the mobile bank picker showing the setup. A household viewer, who can only read, sends nothing on mobile. The certificate and the activation are the service events `bank_key_certificate_created` and `bank_key_activated`.<br>`entry`: `first_run`, `add_account`, `home_card`, `bank_picker`, `settings`. Where it was opened from: first-run onboarding's account step, the add account dialog (the Accounts screen on mobile), the home page's no-accounts card, the bank picker, or Settings (Bank connections on mobile). |
| `bank_key_setup_step_viewed` | web, mobile | behavioural | Bank connection health | A step of the Enable Banking key setup was shown, once per step and opening, on web or mobile. A step behind the "sign in again" notice is not shown. On mobile, `done` is the bank list taking over once the key is active.<br>`step`: `sign_in`, `create_application`, `activate`, `application_id`, `done`. The step's stable id. |
| `bank_sync_completed` | server | service | Bank connection health | A bank sync attempt ended, other than the two cases below (`analytics/bank-sync-contract.ts` in the API).<br>`account_count` (optional): a count. Accounts the sync covered.<br>`attempt`: a count. Which attempt this was, from 1.<br>`contract_version`: `bank-sync.v1`. The version of these properties.<br>`environment`: `production`, `staging`, `development`. The server that ran the sync.<br>`error_category` (optional): one of 9 values, [listed below](#bank_sync_completed-error_category). The kind of failure.<br>`error_code` (optional): one of 20 values, [listed below](#bank_sync_completed-error_code). The failure, as a fixed code.<br>`final`: true or false. Whether no further attempt will follow.<br>`flow`: `initial-add`, `scheduled-refresh`. The first sync of a new connection, or a scheduled refresh.<br>`producer`: `pgboss-initial`, `pgboss-scheduled`. The job that ran it.<br>`result`: `full_success`, `partial`, `failed`. How it ended. |
| `budget_created` | server | service | Activation | A budget was created.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `budget_suggestions_completed` | web, mobile | behavioural | Activation | Finished budget setup after successfully applying spending suggestions in the web wizard or saving the first-budget review on mobile.<br>none |
| `comms_email_sent` | server | service | Retention | An optional email was accepted by the email provider for delivery, across all optional email campaigns.<br>`campaign`: one of 17 values, [listed below](#comms_email_sent-campaign). Which optional email campaign was sent.<br>`category`: `account_recovery`, `bank_sync_alerts`, `budget_alerts`, `credit_card_due_reminders`, `growth`, `import_reminders`, `monthly_story`, `weekly_insights`. The optional email consent category the email belongs to.<br>`locale`: `EN`, `PT`, `ES`, `IT`, `FR`, `DE`. The language of the account, which the email was written in. |
| `comms_push_sent` | server | service | Retention | A push notification was accepted by the push provider for at least one device of the person. Test notifications send nothing.<br>`category`: `weeklyReview`, `budgetAlerts`, `bankSyncAlerts`, `creditCardDueReminders`. The push category the notification belongs to.<br>`locale`: `EN`, `PT`, `ES`, `IT`, `FR`, `DE`. The language of the account, which the notification was written in. |
| `demo_session_started` | server | service | Activation | Someone signed in to the shared, read-only demo account (`POST /v1/auth/demo`). Every visitor is the same demo account, so the count is of sessions, not people.<br>none |
| `email_link_opened` | web, mobile | behavioural | Retention | The person opened the web or mobile app from a link in one of the optional emails, once per opening. On web, someone signed out is counted when the page opens after they sign in. The transactional welcome counts only its verified signed-in web action during the first week (welcome_setup for Accounts, welcome_home for Home). Other account and security links and opening the email itself are never tracked.<br>`campaign`: one of 19 values, [listed below](#email_link_opened-campaign). Which email the link was in, never whose. |
| `example_data_opened` | web, mobile | behavioural | Activation | Someone without an account of their own opened the example data, once per visit to it. Looking around finishes no step of onboarding and is not counted as using the app: the example screens send no `feature_screen_viewed`.<br>`source`: `first_run`, `home`. Where they opened it: the account step of the first run, or Home while the household has no accounts. |
| `feature_screen_viewed` | web, mobile | behavioural | Retention | A screen of the app was shown. Web sends it on each navigation, in place of a pageview.<br>`screen`: one of 98 values, [listed below](#feature_screen_viewed-screen). The screen's identifier, never its path. |
| `feedback_submitted` | web, mobile | behavioural | none | Web records feedback after the email provider accepts it. Mobile records the handoff to the mail app, where the person can still cancel. Split by `surface` and exclude mobile when counting provider acceptance. Analytics receives only the category.<br>`category`: `bug`, `feature_request`, `other`. The kind of feedback chosen. |
| `first_account_choice_selected` | web, mobile | behavioural | Activation | The person chose a way to start on empty Home. A link opening a flow automatically and later steps inside that flow do not count.<br>`presentation`: `suggested`, `list`. A suggested task with an alternative, or an open list of starting points.<br>`choice`: `manual`, `import`, `bank`. Add by hand, import a statement or connect a bank. See [first account measurement](analytics/activation-reporting.md#first-account-choices-on-empty-home) for comparison with outcomes. |
| `first_account_choices_viewed` | web, mobile | behavioural | Activation | An eligible person saw the first account choices on empty Home. Count once per exposure, even if the card renders again.<br>`presentation`: `suggested`, `list`. A suggested task with an alternative, or an open list of starting points.<br>`choices`: a list of up to 3 of `manual`, `import`, `bank`. The account actions offered together on Home. |
| `first_account_created` | server | service | Activation | The first account_created of this person; later ones repeat its event id, so the outbox keeps only the first.<br>`method`: `manual`, `bank_connection`, `import`. As on account_created.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `first_budget_created` | server | service | Activation | The first budget_created of this person; later ones repeat its event id.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `first_goal_created` | server | service | Activation | The first goal_created of this person; later ones repeat its event id.<br>`type`: `save_up`, `debt_paydown`. As on goal_created.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `first_manual_transaction_created` | server | service | Activation | The first transaction this person saved through the manual entry form. As for first_account_created, later saves repeat the event id. Opening balances are excluded.<br>`entry_point`: `onboarding`, `other`. Whether the entry followed the mobile save-and-add choice. Older clients count as other.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `first_portfolio_created` | server | service | Activation | The first portfolio_created of this person; later ones repeat its event id.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `goal_created` | server | service | Activation | A goal was created.<br>`type`: `save_up`, `debt_paydown`. Saving towards an amount, or paying down a debt.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `household_invite_accepted` | server | service | Activation | Someone joined a household with an invite, as the person who joined: a new account signing up with it, or an existing one confirming it.<br>`role`: `admin`, `member`, `viewer`. The role they joined with.<br>`via`: `signup`, `existing_account`. A new account signing up with the invite, or an existing account confirming it.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `household_invite_sent` | server | service | Activation | An owner or admin invited someone into their household. Sending the same invite again sends nothing.<br>`role`: `admin`, `member`, `viewer`. The role the invite is for.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `import_cancelled` | web, mobile | behavioural | Imports | The person discarded a selected portfolio file before committing it, or the session was cancelled. Closing a picker without choosing a file or leaving a review to resume later does not count.<br>`kind`: `transactions`, `portfolio`. Transactions into accounts, or a portfolio from a broker export.<br>`format` (optional): one of 9 values, [listed below](#import_cancelled-format). The file format, once known (`statement` is a bank CSV, `pdf` the AI statement import). |
| `import_committed` | server | service | Imports | An import finished and wrote at least one row, once per import. One that wrote none (failed, or every row a duplicate) sends nothing.<br>`kind`: `transactions`, `portfolio`. Transactions into accounts, or a portfolio from a broker export.<br>`format`: one of 9 values, [listed below](#import_committed-format). The file format (`statement` is a bank CSV, `pdf` the AI statement import).<br>`result`: `succeeded`, `partial`. Every row read was written or skipped as a duplicate, or some rows failed or did not read, or the import stopped part way.<br>`failed_rows` (optional): `0`, `1`, `2_9`, `10_49`, `50_plus`. How many rows failed or did not read, as a range. Only on a `partial` import; `0` when it stopped part way with no row refused. Absent from older servers.<br>`failure_class` (optional): one of 13 values, [listed below](#import_committed-failure_class). Why most of those rows were refused, or `account_access` when the import stopped because its starter lost access to an account. A fixed class, never the row, its values or the error. Only on a `partial` import; absent from older servers. |
| `import_failed` | web, mobile | behavioural | Imports | An import stopped on an error the person saw. A cancelled import, columns still to pick and a new try at matching them are not failures, and the same stop met again by polling or trying again is sent once.<br>`kind`: `transactions`, `portfolio`. Transactions into accounts, or a portfolio from a broker export.<br>`format` (optional): one of 9 values, [listed below](#import_failed-format). The file format, once known (`statement` is a bank CSV, `pdf` the AI statement import).<br>`step`: `upload`, `read`, `mapping`, `review`, `commit`. The step that failed: sending the file, reading it, matching its columns, saving review choices, or importing.<br>`phase` (optional): `presign`, `file_put`, `import_start`. The request that failed while the file was sent: obtaining the upload link (including session creation), putting the file in storage, or starting the import/read after upload. The legacy step is preserved. Absent when the import stopped anywhere else, and on older clients; never infer a phase from the step.<br>`reason` (optional): one of 26 values, [listed below](#import_failed-reason). Allowlisted classification only when known; otherwise unknown. The file: `unsupported_file`, `unreadable`, `empty_file`, `columns_not_found`, `too_many_*`, `size_limit`, `mixed_number_formats`, `extraction_failed` (the model could not read a page). `empty_file` is a file with no transactions, also one that was read and holds only a balance (`step: review`). A file the server refuses without saying why is `unknown`. Its content: `invalid_mapping`, `unsupported_assets`, `duplicates_only`, `rows_rejected`. The person or server: `access_denied`, `feature_disabled`, `session_expired`, `conflict`, `server_error`, `timeout`. Storage means a rejected file PUT or a missing PDF upload link, not an inferred API failure. No raw error code, message, filename, file content, URL, financial value or identifier. Absent on older clients. |
| `import_mapped` | web, mobile | behavioural | Imports | The file was read and its columns matched, so the import is ready for review. A file whose columns the format fixes (OFX, QIF, CAMT.053, YNAB, Actual, a PDF) reaches this step as soon as it is read. Sent once per import, and never for a file that could not be read. Before the release with #1698, statement imports sent it when the file was handed over, before the read.<br>`kind`: `transactions`, `portfolio`. Transactions into accounts, or a portfolio from a broker export.<br>`format` (optional): one of 9 values, [listed below](#import_mapped-format). The file format, once known (`statement` is a bank CSV, `pdf` the AI statement import). |
| `import_reviewed` | web, mobile | behavioural | Imports | The person confirmed the review and asked to import. The rows written are the service event `import_committed`.<br>`kind`: `transactions`, `portfolio`. Transactions into accounts, or a portfolio from a broker export.<br>`format` (optional): one of 9 values, [listed below](#import_reviewed-format). The file format, once known (`statement` is a bank CSV, `pdf` the AI statement import). |
| `import_started` | web, mobile | behavioural | Imports | A file was chosen to import.<br>`kind`: `transactions`, `portfolio`. Transactions into accounts, or a portfolio from a broker export.<br>`format` (optional): one of 9 values, [listed below](#import_started-format). The file format, once known (`statement` is a bank CSV, `pdf` the AI statement import). |
| `in_app_nudge_interacted` | web, mobile | behavioural | Retention | An in-app nudge, card, banner or offer was shown (once per mount/session), clicked, dismissed or completed.<br>`nudge`: one of 32 values, [listed below](#in_app_nudge_interacted-nudge). Which in-app nudge was shown or acted on.<br>`action`: `shown`, `clicked`, `completed`, `dismissed`. Shown, clicked, dismissed or completed. For first_answer, completion follows viewing a populated breakdown. For first_spending, completion follows a successful response to a confirmed category choice. For recurring_review, it follows a successful Confirm or Not recurring decision in the queue opened from Budgets. For return_review and weekly_review, it follows the first successful mark as reviewed in the inbox opened from that Home offer. For monthly_review, it means the requested month of cash flow became visible with the same filters. For budget_overrun and goal_contribution, completion requires a successful response to a changed plan or confirmed reservation from that review. For forecast_shortfall and recurring_change, it means the requested payment list or matching series became visible.<br>`feature` (optional): `accounts`, `transactions`, `budget_month`, `budget_year`. Web page_tour only. The tour shown on opening. Next is clicked, closing early is dismissed and only the final button is completed. Feature use is measured separately.<br>`choice` (optional): one of 9 values, [listed below](#in_app_nudge_interacted-choice). Empty account action, waiting key import, bank_setup_help recovery (retry, existing_key, add or import), or a web bank_app_inactive_notice link (guide or settings). A budget_overrun click distinguishes `plan` from `transactions`. |
| `login` | server | service | Retention | An existing account signed in, once per session.<br>`method`: `email`, `google`, `apple`, `oidc`, `other`. How the person signed in.<br>`locale`: `EN`, `PT`, `ES`, `IT`, `FR`, `DE`. The language of the account.<br>`platform` (optional): `web`, `mobile`, `api`. Which app the person signed in from: the web app or the mobile app. |
| `onboarding_completed` | web, mobile | behavioural | Activation | The person finished onboarding.<br>none |
| `onboarding_goals_selected` | web, mobile | behavioural | Activation | The person's onboarding goals ("What do you want to improve first?") were saved to their account: chosen in onboarding, or the answer the browser or phone kept from before uploaded once, while the account held none. Sent by the clients rather than the server, so the answer joins the person's usage events.<br>`goals`: a list of up to 2 of `all_in_one`, `spending`, `budget`, `credit_card`, `investments_net_worth`, `financial_freedom`, `exploring`. The goals, in the order they were chosen.<br>Sets the person property `onboarding_goals` to `goals`, once the person is identified. |
| `onboarding_started` | web | behavioural | Activation | The person began onboarding, once per browser (the progress is kept in browser storage).<br>none |
| `onboarding_step_skipped` | web, mobile | behavioural | Activation | The person skipped a step of onboarding or the mobile intro.<br>`step`: one of 9 values, [listed below](#onboarding_step_skipped-step). The onboarding or intro step. |
| `onboarding_step_viewed` | web, mobile | behavioural | Activation | A step of onboarding or the mobile intro was shown, once per step and visit.<br>`step`: one of 9 values, [listed below](#onboarding_step_viewed-step). The onboarding or intro step. |
| `portfolio_created` | server | service | Activation | An investment portfolio was created.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `portfolio_transaction_created` | server | service | Activation | A trade, dividend or cash movement was added to a portfolio by hand. Rows an import writes are import_committed instead.<br>`type`: `buy`, `sell`, `dividend`, `deposit`, `withdrawal`, `offer`, `other`. The kind of transaction; `other` for a type added after this list.<br>`platform` (optional): `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `push_category_toggled` | mobile | behavioural | Retention | The person turned a push notification category on or off in the mobile app (from notification settings or an in-app push offer), recorded once the server accepts the change.<br>`category`: `weeklyReview`, `budgetAlerts`, `bankSyncAlerts`, `creditCardDueReminders`. Which push category was changed.<br>`enabled`: true or false. Whether the category is now on or off. |
| `push_notification_opened` | mobile | behavioural | Retention | The person tapped a WonderMoney push notification to open the mobile app. Test notifications send nothing.<br>`category`: `weeklyReview`, `budgetAlerts`, `bankSyncAlerts`, `creditCardDueReminders`. Which push category the tapped notification belonged to. |
| `push_offer_shown` | mobile | behavioural | Retention | The mobile app showed an in-app offer to turn on a push notification category, once per offer.<br>`category`: `weeklyReview`, `budgetAlerts`, `bankSyncAlerts`, `creditCardDueReminders`. Which push category was offered. |
| `rating_prompt_requested` | mobile | behavioural | Retention | The app asked the phone's system for its own store rating prompt, at most once per app version. It says that the app asked, never that the prompt showed or what the person did: the store does not say.<br>none |
| `signup` | server | service | Activation | A new account was created.<br>`method`: `email`, `google`, `apple`, `oidc`, `other`. How the person signed up.<br>`locale`: `EN`, `PT`, `ES`, `IT`, `FR`, `DE`. The language of the account.<br>`platform` (optional): `web`, `mobile`, `api`. Which app the person signed in from: the web app or the mobile app.<br>`landing_source` (optional): a code matching `^[a-z][A-Za-z0-9]{1,63}$`. The website page ID for a web signup or an Android signup from a tagged Play install, sent only with analytics enabled on both the website and the app (`docs/landing-attribution.md`).<br>`referrer_class` (optional): `ai_assistant`, `search`, `social`, `direct`, `other`. Where the visitor came to the website from before signing up (an AI assistant, search, social, direct or other), sent only with analytics consent on both the website and the app (`docs/landing-attribution.md`).<br>`from_demo` (optional): true or false. Whether the person reached sign-up from the shared demo account. |
| `signup_failed` | web | behavioural | Activation | A signup did not go through: the form was refused, or the account was made but the app could not finish signing in. A signup that succeeds is the service event `signup`.<br>`reason`: `recaptcha`, `auth_provider`, `missing_user`, `app_callback`, `unknown`. Where it failed: the bot check, the sign-in provider, a response without an account, or finishing sign-in in the app. |
| `signup_started` | web, mobile | behavioural | Activation | The signup form was shown.<br>`from_demo` (optional): true or false. Whether the signup form was opened from the shared demo account. |
| `signup_submitted` | web | behavioural | Activation | The person sent the signup form, or chose Google or single sign-on on the signup page. A signup that succeeds is the service event `signup`; one that does not is `signup_failed`. Someone who already has an account and chooses Google or single sign-on there is only signed in, with no `signup`, so a ratio of signups to this event reads slightly low.<br>`method`: `email`, `google`, `oidc`. How the person chose to sign up: the email and password form, Google, or the server's single sign-on. |
| `user_active` | server | service | Retention | The person used WonderMoney today from this client: their first authenticated request of the UTC day from the web app, the mobile app or the API, so at most one a day per client.<br>`platform`: `web`, `mobile`, `api`. Which client sent the request: the web app, the mobile app, or a personal API token or MCP client. |
| `weekly_review_finished` | server | service | Retention | A member finished a weekly spending summary. Emitted once after the decision commits.<br>none |
| `weekly_review_skipped` | server | service | Retention | A member explicitly skipped a weekly spending summary.<br>none |

## Value lists

### account_add_sync_failed-error_category

Values of `error_category` on `account_add_sync_failed`:

- `authentication`
- `cancelled`
- `consent`
- `data_validation`
- `internal`
- `provider`
- `queue`
- `timeout`
- `unknown`

### account_add_sync_failed-error_code

Values of `error_code` on `account_add_sync_failed`:

- `account_in_other_household`
- `account_phase_failed`
- `account_unavailable`
- `authentication`
- `balance_unavailable`
- `cancelled`
- `consent_expired`
- `data_validation`
- `institution_action_required`
- `institution_unavailable`
- `internal`
- `invalid_requisition`
- `provider_application_inactive`
- `provider_unavailable`
- `queue_unavailable`
- `rate_limited`
- `timeout`
- `transaction_phase_failed`
- `unknown`
- `unsupported_currency`

### account_sync_succeeded-error_category

Values of `error_category` on `account_sync_succeeded`:

- `authentication`
- `cancelled`
- `consent`
- `data_validation`
- `internal`
- `provider`
- `queue`
- `timeout`
- `unknown`

### account_sync_succeeded-error_code

Values of `error_code` on `account_sync_succeeded`:

- `account_in_other_household`
- `account_phase_failed`
- `account_unavailable`
- `authentication`
- `balance_unavailable`
- `cancelled`
- `consent_expired`
- `data_validation`
- `institution_action_required`
- `institution_unavailable`
- `internal`
- `invalid_requisition`
- `provider_application_inactive`
- `provider_unavailable`
- `queue_unavailable`
- `rate_limited`
- `timeout`
- `transaction_phase_failed`
- `unknown`
- `unsupported_currency`

### bank_connection_failed-reason

Values of `reason` on `bank_connection_failed`:

- `authorization_denied`
- `invalid_callback`
- `account_setup_failed`
- `no_accounts_shared`
- `rate_limited`
- `consent_expired`
- `authentication`
- `provider_unavailable`
- `provider_application_inactive`
- `institution_action_required`
- `institution_unavailable`
- `unsupported_currency`
- `token_invalid`
- `token_already_claimed`
- `server_not_allowed`
- `unknown`

### bank_sync_completed-error_category

Values of `error_category` on `bank_sync_completed`:

- `authentication`
- `cancelled`
- `consent`
- `data_validation`
- `internal`
- `provider`
- `queue`
- `timeout`
- `unknown`

### bank_sync_completed-error_code

Values of `error_code` on `bank_sync_completed`:

- `account_in_other_household`
- `account_phase_failed`
- `account_unavailable`
- `authentication`
- `balance_unavailable`
- `cancelled`
- `consent_expired`
- `data_validation`
- `institution_action_required`
- `institution_unavailable`
- `internal`
- `invalid_requisition`
- `provider_application_inactive`
- `provider_unavailable`
- `queue_unavailable`
- `rate_limited`
- `timeout`
- `transaction_phase_failed`
- `unknown`
- `unsupported_currency`

### comms_email_sent-campaign

Values of `campaign` on `comms_email_sent`:

- `activation_bank_key_waiting`
- `activation_first_account`
- `activation_first_transactions`
- `activation_last_reminder`
- `bank_connection_alert`
- `bank_key_lapse_rescue`
- `bank_recovery`
- `budget_alert`
- `card_payment_reminder`
- `first_data`
- `goal_first_plan`
- `import_recovery`
- `import_reminder`
- `monthly_story`
- `quiet_check_in`
- `weekly_insights`
- `while_away`

### email_link_opened-campaign

Values of `campaign` on `email_link_opened`:

- `activation_bank_key_waiting`
- `activation_first_account`
- `activation_first_transactions`
- `activation_last_reminder`
- `bank_connection_alert`
- `bank_key_lapse_rescue`
- `bank_recovery`
- `budget_alert`
- `card_payment_reminder`
- `first_data`
- `goal_first_plan`
- `import_recovery`
- `import_reminder`
- `monthly_story`
- `quiet_check_in`
- `weekly_insights`
- `while_away`
- `welcome_setup`
- `welcome_home`

### feature_screen_viewed-screen

Values of `screen` on `feature_screen_viewed`:

- `welcome`
- `sign_in`
- `connect_server`
- `sign_up`
- `forgot_password`
- `reset_password`
- `access_blocked`
- `onboarding`
- `onboarding_create_account`
- `dashboard`
- `home_customize`
- `weekly_spending_review`
- `accounts`
- `goals`
- `portfolio`
- `more`
- `account_detail`
- `account_edit`
- `account_transactions`
- `account_create`
- `recurring`
- `transactions`
- `transaction_create`
- `transaction_import`
- `transaction_scan`
- `installment_plan_create`
- `installment_plan_detail`
- `budgets`
- `budget_create`
- `budget_accounts`
- `budget_edit`
- `budget_add_category`
- `budget_income`
- `budget_year`
- `budget_month`
- `loans`
- `loan_create`
- `loan_detail`
- `loan_edit`
- `expense_groups`
- `expense_group_create`
- `expense_group_detail`
- `assets`
- `asset_create`
- `crypto_wallet_create`
- `asset_detail`
- `asset_edit`
- `asset_value`
- `goal_detail`
- `goal_create`
- `debt_strategy`
- `markets`
- `market_detail`
- `market_screener`
- `market_watchlist`
- `bank_connections`
- `bank_connect`
- `bank_connect_simplefin`
- `bank_sync_history`
- `pending_changes`
- `assistant`
- `net_worth_history`
- `portfolio_create`
- `portfolio_activity`
- `portfolio_detail`
- `portfolio_detail_activity`
- `portfolio_import`
- `portfolio_settings`
- `portfolio_transaction_create`
- `portfolio_holding_detail`
- `reports`
- `report_budget_vs_actual`
- `report_cashflow`
- `report_month_comparison`
- `report_net_worth_history`
- `report_portfolio_performance`
- `report_sankey`
- `report_spending_by_category`
- `settings_categories`
- `settings_category_create`
- `settings_category_edit`
- `settings_household`
- `settings_household_join`
- `settings_notifications`
- `settings_preferences`
- `settings_privacy`
- `settings_profile`
- `settings_profile_edit`
- `settings_rules`
- `settings_security`
- `settings_tags`
- `sign_in_mfa`
- `sign_in_error`
- `oauth_consent`
- `faq`
- `transaction_review`
- `portfolio_holdings`
- `settings`

### import_cancelled-format

Values of `format` on `import_cancelled`:

- `statement`
- `ofx`
- `qif`
- `generic-csv`
- `camt053`
- `ynab`
- `actual`
- `pdf`
- `broker_csv`

### import_committed-format

Values of `format` on `import_committed`:

- `statement`
- `ofx`
- `qif`
- `generic-csv`
- `camt053`
- `ynab`
- `actual`
- `pdf`
- `broker_csv`

### import_committed-failure_class

Values of `failure_class` on `import_committed`:

- `account_access`
- `invalid_date`
- `invalid_amount`
- `invalid_currency`
- `invalid_type`
- `missing_account`
- `missing_asset`
- `exceeds_holdings`
- `missing_value`
- `invalid_value`
- `constraint`
- `database`
- `unknown`

### import_failed-format

Values of `format` on `import_failed`:

- `statement`
- `ofx`
- `qif`
- `generic-csv`
- `camt053`
- `ynab`
- `actual`
- `pdf`
- `broker_csv`

### import_failed-reason

Values of `reason` on `import_failed`:

- `verification_required`
- `size_limit`
- `allowance_exhausted`
- `rate_limited`
- `storage`
- `network`
- `unknown`
- `unsupported_file`
- `unreadable`
- `empty_file`
- `columns_not_found`
- `invalid_mapping`
- `too_many_columns`
- `too_many_rows`
- `too_many_pages`
- `mixed_number_formats`
- `extraction_failed`
- `unsupported_assets`
- `duplicates_only`
- `rows_rejected`
- `access_denied`
- `feature_disabled`
- `session_expired`
- `conflict`
- `server_error`
- `timeout`

### import_mapped-format

Values of `format` on `import_mapped`:

- `statement`
- `ofx`
- `qif`
- `generic-csv`
- `camt053`
- `ynab`
- `actual`
- `pdf`
- `broker_csv`

### import_reviewed-format

Values of `format` on `import_reviewed`:

- `statement`
- `ofx`
- `qif`
- `generic-csv`
- `camt053`
- `ynab`
- `actual`
- `pdf`
- `broker_csv`

### import_started-format

Values of `format` on `import_started`:

- `statement`
- `ofx`
- `qif`
- `generic-csv`
- `camt053`
- `ynab`
- `actual`
- `pdf`
- `broker_csv`

### in_app_nudge_interacted-nudge

Values of `nudge` on `in_app_nudge_interacted`:

- `ai_connections`
- `page_tour`
- `recurring_review`
- `recurring_change`
- `first_budget`
- `budget_overrun`
- `goal_contribution`
- `goal_reached`
- `setup_checklist`
- `mobile_companion`
- `home_insights`
- `first_spending`
- `first_answer`
- `weekly_spending_summary`
- `rule_suggestion`
- `ready_made_rules`
- `passkey_offer`
- `bank_alert_banner`
- `waiting_bank_key_card`
- `bank_setup_help`
- `bank_app_inactive_notice`
- `import_resume`
- `import_guidance`
- `empty_account_actions`
- `forecast_shortfall`
- `demo_banner`
- `calculator_review`
- `calculator_bridge`
- `household_join`
- `return_review`
- `weekly_review`
- `monthly_review`

### in_app_nudge_interacted-choice

Values of `choice` on `in_app_nudge_interacted`:

- `add`
- `import`
- `connect`
- `plan`
- `transactions`
- `retry`
- `existing_key`
- `guide`
- `settings`

### onboarding_step_skipped-step

Values of `step` on `onboarding_step_skipped`:

- `welcome`
- `budget`
- `goals`
- `privacy`
- `save`
- `account`
- `first_transaction`
- `sync_value`
- `completion`

### onboarding_step_viewed-step

Values of `step` on `onboarding_step_viewed`:

- `welcome`
- `budget`
- `goals`
- `privacy`
- `save`
- `account`
- `first_transaction`
- `sync_value`
- `completion`

## Legacy web names

The names web sent before the catalogue, and the event that carries the same step now. They
changed in one release, with no period of sending both, so an insight across the change
combines the two. An event now sent by the server counts every client, where the old web
event counted only browsers with analytics consent.

| Before | Now | Note |
|---|---|---|
| `$pageview` | `feature_screen_viewed` | The screen identifier replaces the URL. |
| `account_add_modal` | removed |  |
| `account_add_offline_modal` | removed |  |
| `account_add_sync_before_redirect` | `bank_connection_started` | Also sent when a SimpleFIN token is sent, with `provider`. |
| `account_add_sync_modal` | removed |  |
| `account_add_sync_success` | `bank_connection_completed` |  |
| `account_added_manual` | `account_created` |  |
| `account_delete` | removed |  |
| `account_edited` | removed |  |
| `account_transaction_delete` | removed |  |
| `account_transaction_ocr` | removed |  |
| `account_transaction_orc_success` | removed |  |
| `account_transaction_reject_ocr_success` | removed |  |
| `account_transaction_review_category_menu` | removed |  |
| `account_transaction_review_set_category` | removed |  |
| `account_transaction_table_add_manual_transaction` | removed |  |
| `account_transaction_table_filter` | removed |  |
| `account_transaction_table_import_transaction` | removed |  |
| `account_transactions_bulk_add_tag` | removed |  |
| `account_transactions_bulk_delete` | removed |  |
| `account_transactions_bulk_remove_tag` | removed |  |
| `account_transactions_review_approve` | removed |  |
| `account_transactions_review_set_hidden` | removed |  |
| `account_transactions_review_set_reviewed` | removed |  |
| `account-transactions-import-failure` | `import_failed` |  |
| `account-transactions-import-started` | `import_mapped` | It was sent once the file was staged for review; `import_started` is new, when the file is chosen. |
| `accounts_table_row_clicked` | removed |  |
| `bank_sync_recovery_displayed` | removed |  |
| `bank_sync_recovery_selected` | removed |  |
| `budget_category_edited` | removed |  |
| `budget_created` | `budget_created` |  |
| `budget_deleted` | removed |  |
| `budget_edited` | removed |  |
| `budgets_table_row_clicked` | removed |  |
| `dashboard_first_viewed` | removed | `feature_screen_viewed` with `screen: dashboard` counts every view. |
| `delete_account_modal` | removed |  |
| `delete_budget_modal` | removed |  |
| `edit_account_modal` | removed |  |
| `edit_budget_modal` | removed |  |
| `expense_group_archived` | removed |  |
| `expense_group_created` | removed |  |
| `expense_group_deleted` | removed |  |
| `expense_group_expense_shared` | removed |  |
| `expense_group_expense_unshared` | removed |  |
| `expense_group_settlement_recorded` | removed |  |
| `expense_group_updated` | removed |  |
| `feedback_submitted` | `feedback_submitted` | Only the category now; the message goes to support by email. |
| `financial_markets_ticker_price_timeframe_changed` | removed |  |
| `financial_markets_ticker_selected` | removed |  |
| `first_account_added` | `first_account_created` |  |
| `first_net_worth_rendered` | removed |  |
| `first_run_account_before_redirect` | `bank_connection_started` |  |
| `first_run_account_connect_clicked` | removed |  |
| `first_run_account_connect_returned` | removed | How a connection ends is `bank_connection_completed` or `bank_connection_failed`. |
| `first_run_account_requisition_created` | removed |  |
| `first_run_account_requisition_failed` | removed |  |
| `first_run_account_skip_confirmed` | `onboarding_step_skipped` | Sent with `first_run_step_skipped` for the account step: count one of the two. |
| `first_run_account_skip_warning_viewed` | removed |  |
| `first_run_goals_selected` | removed |  |
| `first_run_manual_account_clicked` | removed | The account is `account_created` with `method: manual`. |
| `first_run_onboarding_completed` | `onboarding_completed` | Sent with `onboarding_completed`: count one of the two. |
| `first_run_onboarding_started` | `onboarding_started` | Sent with `onboarding_started`: count one of the two. |
| `first_run_onboarding_step_viewed` | `onboarding_step_viewed` | Once per step and visit, as now. |
| `first_run_step_skipped` | `onboarding_step_skipped` |  |
| `goal_created` | `goal_created` |  |
| `link_existing_budget_accounts_success` | removed |  |
| `net_worth_viewed` | removed | `feature_screen_viewed` with `screen: dashboard`. |
| `onboarding_completed` | `onboarding_completed` |  |
| `onboarding_started` | `onboarding_started` |  |
| `onboarding_step_completed` | removed | The next `onboarding_step_viewed` shows the step was passed. |
| `onboarding_step_viewed` | `onboarding_step_viewed` | Repeated on every render of a step; count `first_run_onboarding_step_viewed` instead. |
| `portfolio_create_modal` | removed |  |
| `portfolio_created` | `portfolio_created` | Nothing counted it between the catalogue (#625) and the server event. |
| `portfolio_holding_details_opened` | removed |  |
| `portfolio_holdings_table_row_clicked` | removed |  |
| `portfolio_import_asset_review_saved` | removed | A failed save is `import_failed` with `step: review`. |
| `portfolio_import_confirm_clicked` | `import_reviewed` |  |
| `portfolio_import_confirm_failed` | `import_failed` |  |
| `portfolio_import_confirm_succeeded` | removed |  |
| `portfolio_import_mapping_saved` | `import_mapped` | A failed save is `import_failed`; `import_mapped` also counts imports whose columns the broker fixed. |
| `portfolio_import_mapping_suggestion_requested` | removed |  |
| `portfolio_import_parse_failed` | `import_failed` |  |
| `portfolio_import_parse_succeeded` | removed |  |
| `portfolio_import_session_started` | `import_started` |  |
| `portfolio_import_upload_failed` | `import_failed` |  |
| `portfolio_import_upload_succeeded` | removed |  |
| `portfolio_transaction_add_manual_transaction` | removed |  |
| `portfolio_transaction_added` | `portfolio_transaction_created` | Nothing counted it between the catalogue (#625) and the server event. `transaction_type` was the numeric id of the type; `type` is now its name. |
| `portfolio_transaction_table_add_manual_transaction` | removed |  |
| `portfolio_transaction_table_filter` | removed |  |
| `portfolio_transaction_table_import_transaction` | removed |  |
| `profile_completeness_item_clicked` | removed |  |
| `profile_completeness_viewed` | removed |  |
| `signup_completed` | `signup` |  |
| `signup_started` | `signup_started` |  |
| `signup_submit_clicked` | `signup_submitted` | Now sent for the email form, Google and single sign-on alike, told apart by `method`. |
| `signup_submit_failed` | `signup_failed` | `failure_category` is now `reason`. |
| `signup_submit_succeeded` | `signup` | Sent with `signup_completed`: count one of the two. |
| `transaction_added` | removed |  |
| `transaction_categorized` | removed |  |
| `transaction_edited` | removed |  |
| `transaction_possible_duplicate` | removed |  |
| `transaction_reimbursement_linked` | removed |  |
| `transaction_reimbursement_unlinked` | removed |  |
| `transaction_split_removed` | removed |  |
| `unsync account` | removed |  |

## Legacy mobile names

The events mobile sent for facts the server now records. App builds from before the change
keep sending them until they update; `$lib` tells them from the server's
(`posthog-react-native` against `posthog-node`).

| Before | Now | Note |
|---|---|---|
| `bank_connection_completed` | `bank_connection_completed` | The same name, recorded by the server since #624. |
| `bank_connection_failed` | `bank_connection_failed` | The same name, recorded by the server since #624. |
| `first_account_created` | `first_account_created` | The same name, recorded by the server since #624. |
| `sign_in_completed` | `login` | `provider` is now `method`; `login` is once per session. |
| `sign_up_completed` | `signup` | `provider` is now `method`. |
