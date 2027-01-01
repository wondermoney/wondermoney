# WonderMoney API

Express 5 + TypeScript (ESM, strict) + MikroORM 7 on PostgreSQL, with a pg-boss worker
(`src/worker.ts`) built from the same code. Auth is better-auth, embedded in-process. Free and
self-hostable: no billing, plans or paywall. `README.md` covers setup (`pnpm bootstrap`) and
the everyday commands; `package.json` is the full script list.

Node 26 LTS from the root `.nvmrc`, the same major as the api and worker images. pnpm from
the repository root: `pnpm install && pnpm build:lib` first, since the API imports
`@wondermoney/shared` and `@wondermoney/react-email` from their built `dist/`.

## Database safety: read before any DB command

**`.env` decides which database you touch.** Every `migrate:*`, `seed:*` and `demo:*` script
reads `.env` (`src/config/load-dotenv.ts`) and connects to whatever `DATABASE_URL`, or else
`DB_HOST`/`DB_PORT`/`DB_DATABASE`, resolve to (process env first, then the *last* assignment in
`.env`), regardless of the `dev`/`prd` in its name. `DATABASE_URL` beside any `DB_*` setting is
refused, by every script and by the API and the worker (`src/config/database-target.ts`). A
`.env` can hold a block for a remote database, and a port forward to one looks like `localhost`.
The local compose Postgres is on **5434**, so it is never confused with a forwarded `5432`. Run
`grep -E '^DB_|DATABASE_URL' .env` and confirm the target before anything that writes. They
need only the database settings, not the app's secrets.

- `scripts/assert-local-db.mjs` guards the scripts, checking the host of `DATABASE_URL` as `pg`
  reads it when it is set and `DB_HOST` otherwise. A `DATABASE_URL` that doesn't parse, or whose
  query sets `host`, `hostaddr`, `port`, `user`, `password` or `options` (which `pg` would use
  instead of the URL's own), is refused everywhere. `*:fresh` refuses any non-local host;
  `migrate:dev`, `migrate:manual`, `seed:dev` and `demo:{seed,reset,refresh}:dev` need
  `ALLOW_REMOTE_DB=1` for one. All of them refuse a non-local `MIKRO_ORM_HOST` or
  `MIKRO_ORM_CLIENT_URL` and any `MIKRO_ORM_DB_NAME`, which MikroORM merges over the config.
  The rest (`migrate:prd`, `migrate:manual:prd`, `seed:prd`, `demo:*` without `:dev`, the
  read-only ones) are unguarded. A port-forward passes as local, so the guard is a seatbelt,
  not proof the target is disposable.
- **`migrate:dev:fresh` / `migrate:prd:fresh` drop the whole database.** Run them only on a
  throwaway local or CI database, and only with the human's explicit approval for that run.
  Move a real database forward with `pnpm migrate:dev` (apply pending, non-destructive); try a
  new migration on a scratch database.
- `pnpm migrate:prd:pending` lists what would run, read-only. Run it first.

### Migrations

- **Migrations are DDL only** (CREATE, ALTER, DROP). Data, including reference data, belongs
  in `src/database/seeders/`. Shipped migrations are immutable.
- **Refusals.** A message a migration raises with SQLSTATE `P0001` is printed when the API starts,
  so it says what to do and never holds a value from a row.
- **Locks.** At API start a migration waits 3 s for a lock, rolls back and tries again, 10 times in
  all (`src/database/migration-lock-limit.ts`), so requests aren't queued behind it for long. One
  that opts out of its transaction (`isTransactional()` false, for `create index concurrently`)
  gets neither the limit nor a second try. SQL in a migration never catches `others` or
  `lock_not_available`: that swallows the timeout, and the migration is recorded with a step
  missing. A setting of its own uses `set local`, not `set`, which would stay on the connection.
- **Baseline.** `Migration20261025000000` creates the whole schema; it replaced the original
  chain of 128 migrations. `src/migrate.ts` runs it on an empty database and only *records* it
  on one that ran the whole original chain (the hosted staging and production databases). A
  self-hosted 1.0.0 database ran the chain only up to `Migration20261004120000`: `migrate.ts`
  replays the two later chain migrations (`CHAIN_AFTER_1_0_0`) on it, then records the baseline.
  It refuses any other database part-way through that chain. Apply migrations through the `migrate:*`
  scripts, never a bare `mikro-orm migration:up`, which knows nothing about that rule.
- **Snapshot.** `src/database/migrations/.snapshot-wmdb.json` is what `migrate:dev:create` and
  `migrate:dev:check` diff the entities against; the apply scripts never write it. Commit it
  with every entity change: a hand-written migration still needs `migrate:dev:create` run once
  (discard the generated file) so the snapshot moves. CI applies the chain to an empty Postgres
  and fails on snapshot drift.
- The api image runs `node dist/migrate.js` before it starts; the worker image only warns
  about pending migrations. `migrate:prd` runs the compiled `dist/database/migrations`: after
  switching branches, `rm -rf dist/database/migrations && pnpm ts:migrations` so a stale
  compiled migration cannot run.
- For a constraint-changing or destructive migration on a database you care about, take a
  backup and apply it ahead of the code deploy.

## Testing philosophy

**A test must be able to fail for a reason a user would care about.** If the only way to make
it fail is to refactor (rename a symbol, reorder routes, reformat a migration, change copy, add
a queue option), it is not a test; delete it. So, never write:

1. Tests that read source, migration, config or `package.json` text off disk. Encode the
   invariant in a lint rule or a type. `no-restricted-imports` bans `fs` in `**/*.test.ts`
   (`eslint.config.ts`), with a short `FS_IN_TESTS_ALLOWLIST` for genuine fixtures.
2. Tests over applied migrations: verify once on a scratch database, then delete the test.
3. Tests over one-off backfill or ops scripts: delete the finished script with its test;
   promote a reusable one into a supported module with behavioural tests.
4. Tests that assert "X is still deleted"; the diff and the type-checker own that.
5. Tests of module structure (`router.stack`, enum values, decorator metadata, import graphs).
   For route order, mount the router with `supertest` and assert which handler answered
   (`routes/v1/__tests__/route-order.test.ts`).
6. Tests that are mostly `toHaveBeenCalledWith(<literal copied from the implementation>)`.
   Assert the outcome: a returned value, a persisted row, an HTTP response. Assert a genuine
   cross-cutting contract once, table-driven (`jobs/__tests__/enqueue-singleton-key.test.ts`).
7. Tests that pin exact customer-facing copy, prices or word counts; assert the shape.

**TDD is mandatory** for money and balance calculations, tenancy and account-privacy scoping,
auth/CSRF/rate limiting, webhook idempotency and replay, concurrency and data integrity.
Elsewhere it is optional.

**One behaviour, one layer.** Test scoping where the query is built and arithmetic where it
lives, not again at route, controller and service. **Names** say what the system does; ticket
numbers belong in commit messages. **Tests never touch the network or `.env`:**
`vitest.setup.ts` mocks `dotenv` to a no-op and makes `globalThis.fetch` throw; stub it
explicitly (`vi.stubGlobal('fetch', vi.fn())`).

Coverage thresholds in `vitest.config.ts` are enforced in CI (`pnpm test:coverage`). Locally,
run the files you touch, then `pnpm verify:changed` from the repository root before pushing (the
root `CLAUDE.md`, "Verifying a change"); CI runs the whole suite.

## Running tests

The suite is split into vitest projects (`vitest.config.ts`); `pnpm test` (`vitest run`) runs
`unit` and `db`, and a file path narrows any of them.

| Script | Project | What |
|---|---|---|
| `pnpm test:unit` | `unit` | Files that start no database; the quick inner loop |
| `pnpm test:db` | `db` | Files that import `__helpers__/pg-test-db.ts` (found by that import, no naming rule) |
| `pnpm test:perf` | `perf` | `*.perf.test.ts`: timing budgets, only meaningful on a quiet machine; needs `TEST_POSTGRES_URL`. Not in `pnpm test` |

- `pg-test-db.ts` runs most database tests on in-process PGlite. Tests of concurrent sessions
  pass `postgresUrl: process.env.TEST_POSTGRES_URL` and are skipped without it; point it at a
  throwaway server only (`postgres://user:pass@localhost:<port>/<maintenance db>`).
- On that server each file gets a copy of a template database (`wm_tpl_<schema>_<hash>`, built once
  per schema and shared by every run with the same hash) named `<WM_TEST_DB_PREFIX>_<pid>_<time>_<hex>`
  (prefix default `wm_test`; give each worktree its own). A run drops its databases when it ends
  and sweeps those of dead runs under its prefix when it starts (`__helpers__/pg-test-run.ts`).
- `VITEST_MAX_WORKERS` caps the workers (vitest reads it, overriding `--maxWorkers`).
- A pg-boss double wrapped in `withPgBossNameRules` (`__helpers__/pgboss-names.ts`) refuses the
  queue names and schedule keys pg-boss refuses; `worker.bootstrap.test.ts` boots the worker
  through it, so every queue and schedule the worker registers is checked.

## Code conventions

- **Path aliases, never cross-layer relative imports:** `@app/*` → `src/*`, `@entity/*` →
  `src/database/entity/*`, `@controller/*`, `@route/*` (`src/routes/v1/*`), `@service/*`,
  `@utils/*`, `@validators/*`, `@middleware/*`, `@config/*` (see `tsconfig.json`).
- Controllers are exported async functions, never classes; validate the request envelope with
  a Zod schema and `zParse(schema, req)`. Routers are default exports; static paths go before
  parameter paths.
- Entities extend `Base` (`createdAt`/`updatedAt`/`deletedAt`; deletes are soft) and name
  keys `entityNameKey` (`appuserKey`, `tenantKey`). Use `DI.em` inside the request context;
  every route runs in a MikroORM `RequestContext`.
- Throw the typed errors from `@utils/errors` (`BadRequestError`, `NotFoundError`,
  `FeatureDisabledError` → 501 `feature_disabled`, ...); the global handler logs them, sends
  them to Sentry and emits `Retry-After` when an error carries `retryAfter`.
- Log with Pino: `logger.info({ context }, 'message')`.
- `package.json#exports` points at the server process, not a side-effect-free library entry.
- Database and worker rules: `src/database/AGENTS.md`, `src/jobs/AGENTS.md`.

## Auth, users and tenancy

- **better-auth** is mounted at `/api/auth` (before `express.json()`), with its tables in the
  `better_auth` schema and the twoFactor/jwt/bearer/passkey plugins, plus generic OAuth for
  single sign-on when `OIDC_*` is set (`services/auth/oidc.ts`: provider `oidc`, allowed and admin
  groups, `OIDC_ONLY`; the admin claim is kept as `user.oidcAdmin` and mirrored onto
  `Appuser.accountType`). `getAuthSession()` reads the
  session cookie or `Authorization: Bearer` and sets `req.authUser`. MFA is implicit: no full
  session exists until 2FA completes; a passkey sign-in (user verification required) counts as
  both factors. better-auth tables have no MikroORM entities: change them with hand-written DDL
  migrations that leave `.snapshot-wmdb.json` alone. Middleware: `requireAuth`, `optionalAuth`,
  `requireBearerAuth` (the auth callback); `adminAuth`/`serviceAuth` are API-key auth.
- `getUser` sets **`req.user`** (the `Appuser`); `resolveTenantForRequest` sets **`req.tenant`**
  and `req.householdRole`, and arms the tenant filter. Keep the two distinct. Authed data routes
  use the `authedTenant` stack (`middleware/stacks.ts`): `requireAuth → getUser →
  resolveTenantForRequest → assertTenantResolved → blockDemoMutation → blockViewerWrite`.
- **A tenant is a household** of up to `HOUSEHOLD_MAX_MEMBERS` people (default 6; pending invites
  hold a seat), sharing accounts, transactions, budgets, categories, goals and portfolios.
  `AppuserTenant.role` is `owner` (exactly one, `Tenant.ownerAppuserKey`), `admin`, `member` or
  `viewer`. `householdCan(role, action)` (`services/household/household-permissions.ts`) is the
  one rule: a manager (owner, admin) acts on and grants only roles below their own; only the
  owner transfers ownership (`POST /v1/household/transfer-ownership`). A viewer's writes answer
  403 `household_read_only` except the personal ones in `VIEWER_PERSONAL_WRITES`
  (`middleware/household.ts`); `household-viewer-policy.test.ts` walks every mounted route.
- **Tenant filter** (`database/filters/tenant-filter.ts`): a global default-deny MikroORM
  filter. With no tenant context set (workers, invite provisioning) it is a deliberate system
  bypass. `assertTenantResolved` throws when `req.user` is set but `req.tenant` is not.
- **Privacy and sharing** (`services/account/account-access.ts` holds the rule): a shared account
  (`isPrivate = false`) is seen and changed by every member; a private one by its owner and the
  members with an `AccountShare` (`read` or `write`), and by nobody else, in any list, detail or
  aggregate (a 404, never a 403). A viewer reads only. The tenant filter applies it through
  `visibleAccountCond`; raw SQL, Kysely and QueryBuilder paths (account metrics, cashflow, budget
  spending, portfolio, exports) bypass the filter, so they carry explicit tenant predicates and
  `visibleAccountSql`. Any new raw query needs both. Writes to an account's data go through
  `assertAccountWritable` (403 `account_read_only`), or the `requireWritableAccount` /
  `requireWritableTransaction` route guards; `account-write-guard.http.test.ts` walks every write
  route and `hidden-account-aggregates.http.test.ts` every aggregate. Shares are changed by the
  account owner or the household owner (`PUT /v1/account/:accountId/shares`); a removed member's
  shares stay, and nobody else gains access to their private accounts. One other path creates a
  share: a member whose Enable Banking link shares an IBAN another active member already linked at
  the same bank (a joint account) is offered that account instead of a second copy
  (`services/enable-banking/existing-account-offer.service.ts`); choosing it gives them `read`, since
  their own bank consent shows that IBAN to them, and emails the account's owner
  (`account-share.notice`). Until then the offer names the account and its owner only. Their
  connection then stands by for the account (`AccountStandbyConnection`,
  `account-standby.service.ts`): the account syncs through one connection, and moves onto the
  member's when its own is not live (at the choice, or at the scheduled scan) until its owner
  reconnects; every move is conditional on the connection it was read on. A sync looks an account up
  on its connection first and by the connection's owner only then, and what it stores is in the
  account owner's name and currency (`services/bank-sync/account-holder.ts`), so use the account's
  holder, never the connection's member, for a row's person or currency. A member who stops seeing
  the account (shares changed, they leave) stops serving it, and it moves back to its owner's.
- **Member attribution** (`services/household/member-attribution.ts`) is who money belongs to for
  reporting, never who sees it: a transaction's own "Spent by" (`attributedAppuserKey`,
  `attributedToShared`), else its account's owner, or Shared on a joint account (`isJoint`) or
  for someone who left. The `memberKeys` filter (`TransactionScope.members`) only narrows rows
  the visibility rule already allows.
- **Ownership shares** (`services/household/account-ownership.ts`, `AccountOwnership`) split an
  account between members in basis points, for per-member net worth only (`?member=`); spending
  reports keep member attribution. No rows: attribution stands (owner, or Shared when joint).
  Rows add up to 10000 (checked by the service and a deferred trigger) and replace the joint
  switch for net worth; a former member's share counts as Shared until they rejoin. Parts are
  split by largest remainder (`Money.allocate`), so members plus Shared equal the household total.
  Changed by the account owner or the household owner (`PUT /v1/account/:accountId/ownership`),
  only for active members who can see the account.
- **Invites**: `HouseholdInvite` is a 7-day single-use token carrying the role to join with; a
  pending one holds a seat until it expires, and resending an expired one takes a seat again. The
  seat count and the write run under the tenant row lock (`lockTenant`). A new signup joins through the auth callback's `inviteToken`; an existing,
  signed-in user joins only by confirming (`POST /v1/household/invites/:token/accept`), and
  only from a household holding no accounts or transactions (nothing is merged). Signing in
  never moves anyone: `provisionHomeTenant` keeps an active membership, else restores the
  user's own household, else creates one. `GET /v1/household/invites/validate` is public.
  Leaving or removal deactivates the membership, soft-deletes the member's bank connections and
  revokes the invites they sent; a removed member's sessions and push devices end too. The owner
  cannot leave. Owner account deletion dissolves the household and revokes its pending invites,
  and a household whose owner is deleted admits nobody (`claimInviteSeat`).
- Verify scripts in `database/scripts/`: `verify-tenant-filter.ts`, `verify-household-invite.ts`,
  `e2e-household-flow.sh`.
- `blockDemoMutation` keeps the demo account read-only; demo is recognised by
  `Appuser.accountType` / `tenantType === DEMO`. `blockDemoAuthAccountChanges` does the same on
  better-auth's own `/api/auth` routes. `rejectNonCanonicalAuthPath` (`middleware/auth-path.ts`),
  mounted first under `/api/auth`, answers 400 to a path better-auth would route differently from
  the one Express matched (dot segments, backslashes, encoded separators), so the checks after it
  may decide on `req.path`. `POST /v1/auth/demo` (`DEMO_SIGN_IN_ENABLED`, off by
  default) signs in the one demo account without a password after the checks in
  `services/auth/demo-sign-in.service.ts`; every demo session ends two hours after it starts
  (`services/auth/demo-session.ts`). `pnpm demo:seed` creates the account on a real database.
- `/v1/example` is that demo household read by a person who has no account yet, through their own
  session (`middleware/example-household.ts`). The path is the only way to ask for it, it serves
  only the GET routes listed in `routes/v1/example.ts`, and it names no real bank: a bank added to
  the demo seed also needs an invented name in `services/demo-data/example-names.ts`.
- **Rate limits** are named families in `middleware/rate-limit.ts`. An auth or credential family
  is never `relaxable` and is keyed on IP, or on the verified person when the session already
  names them, with an IP family beside it (`sensitiveTotpFailure`). `TRUST_PROXY` sets Express `trust proxy`;
  `configureClientIp` copies the resolved `req.ip` into `x-wondermoney-client-ip`, the header
  better-auth's limiter reads, so both limiters key on the same address. Behind one proxy, set
  `TRUST_PROXY=1`.

## Integrations

Every integration is optional and fails closed: unconfigured, its feature reports as disabled
(`GET /v1/instance`, HTTP 501 `feature_disabled`) instead of failing at boot.

- **Bank sync: Enable Banking, bring-your-own-key.** Each user supplies their own Enable
  Banking application credential, unless the operator sets an instance-wide one
  (`ENABLE_BANKING_APP_ID`, `ENABLE_BANKING_PRIVATE_KEY_FILE`; the rule is in
  `services/enable-banking/instance-credential-policy.ts`). A user's own credential always wins;
  without `ENABLE_BANKING_PRODUCTION_CONTRACT` the instance one serves a single household
  (Restricted Production mode). A connection keeps the credential it was made with
  (`EnableBankingConnection.enableBankingCredentialKey`, null for the instance one). A user pastes
  a key from Enable Banking, or lets the server generate one: `POST
  /v1/user/enable-banking-credential/certificate` stores a `pending` credential (RSA 2048, private
  key encrypted, never returned) and answers its certificate, and `.../activate` checks it under
  the application ID (`enable-banking-application-check.ts`) and makes it active. `.../setup-link`
  emails the person a link to the web's setup at a step (`bank-key-setup-link-email.service.ts`): only
  to the account's own address, with no token in it, and asking counts as a setup step. A pending
  credential signs nothing else and lapses after 7 days. There is no
  sandbox bank; testing the connect flow needs a real credential. Legacy `nordigen*` names (`NordigenRequisition`,
  `Account.nordigenRequisitionKey`, `Transaction.nordigenInternalTransactionId`, the
  `DELETE /v1/banking/requisition/:requisitionId` route) are from the removed GoCardless
  integration. They stay: the unique constraint on `nordigenInternalTransactionId` deduplicates
  every transaction ingested before Enable Banking, and web and mobile use the route and DTO
  field.
- **Synced transaction types.** A credit syncs as `DEPOSIT`, a debit as `PAYMENT`.
  `services/transaction/transfer-matching.service.ts` then pairs opposite rows on two accounts
  of one tenant (same amount and currency, at most 3 days apart, unique closest match) as
  `TRANSFER_OUT`/`TRANSFER_IN`. Across currencies it converts the outgoing amount at the stored
  rate for its day (no rate, no pair) and accepts it within `TRANSFER_MATCH_FX_TOLERANCE`
  (default 0.02), only between accounts the same members can see. A user-set type is never
  overwritten, and a synced row in the Income tree (its category or a split line) is never
  re-typed, unless a categorizer only guessed Income and the other side is a transfer a person
  typed without naming as where it went a portfolio or a goal not linked to the deposit's account
  (`heldAsIncome`); a stored pair with such a side dissolves, and naming such a destination
  re-matches the row at once. A pair dissolves once its dates are more than 3 days apart when matching
  made it on its own (both sides synced, no type user-set) or a person just edited one row's date
  (`dateEditedKeys`); a person-typed side keeps its type. Every category write (the
  single and bulk edits, splits, once at the end of a rule run), a transaction entered by hand
  or from a receipt, and an amount or date edit (after its transaction commits) call
  `rematchTransfersAfterEdit`, bounded to the edited days plus the matching window (rows a
  window further out are read but frozen, and read a window further when a row's closest match
  is frozen), best-effort (a failure is logged; the edit stands). A run that writes holds
  `pg_advisory_xact_lock(TRANSFER_MATCHING, tenantKey)` from its first read to its commit; a
  caller that writes rows and then matches in the same transaction takes it first
  (`lockTransferMatching`). A change of who sees an account (its shares, its private/shared
  switch, a member who owns or has a share in it leaving, being removed, deleting their account
  or rejoining, a member taking up a joint account another member linked, a data restore)
  records a whole-history entry in the transfer-matching outbox inside its own transaction
  (`recordTransferMatchingAfterAudienceChange`, `transfer-audience.service.ts`); the
  `transfer.match` cron runs it within a minute, one run per household however many entries
  are queued. An account no active member sees pairs with nothing. Any new path that changes who
  sees an account calls `recordTransferMatchingAfterAudienceChange` in its transaction. The
  `transfer.audience-change` worker only moves the jobs 1.31 queued into that outbox, each as a
  whole-history entry committed before pg-boss acknowledges the job.
  The file header has the full rule.
- **Market data** goes through one registry (`services/market-data/registry.ts`) over the ordered
  `MARKET_DATA_PROVIDERS` (default `eodhd,yahoo`; `stooq` and `coingecko` are opt-in for operators). It
  falls through per capability and per symbol, and stored prices record their `source`.
  **Yahoo Finance** provides a ticker's statements, earnings, key figures and profile in one
  request. `company_report` stores the combined answer per symbol in PostgreSQL.
  `services/market-data/company-reports.ts` reuses it for 12 hours, keeps the saved parts a new
  reply lacks (with their own date, `keptSince`) and serves the last good answer on failure.
  The worker schedules traded and watchlisted
  symbols at 04:15 UTC daily and checks for pending work every five minutes. It retries after
  15 minutes, one hour and four hours, respecting longer provider delays. Other symbols load
  on demand. Omit `yahoo` from an explicit list on both processes to disable reports.
  Only a quote provider enables scheduled pricing.
  **EODHD** (`EODHD_API_KEY`, read by the API and the worker's price jobs):
  `services/market-data/eodhd.service.ts` builds the client lazily and maps every failure
  through `handleEodhdError`: 404 → 404, `rate_limit` → 429 with the provider's `retryAfter`
  (default 60 s), `auth_error` → 500 (our credential; it should alert), or 502 when the status is
  403 (plan entitlement), `timeout` → 504, network/server/parse → 502, `client_error` → 400.
  The upstream message never reaches the client. Routes (`routes/v1/financial-markets.ts`) are
  wrapped by the per-identity `marketData` limiter and an in-memory, per-process response cache
  (`middleware/response-cache.ts`) that stores only 2xx responses; watchlist routes are
  uncached. Only the company report routes serve stale data on failure. Every
  cache there is capped in entries and bytes and keyed on the validated values the handler
  reads (`keyFromSchema`), or on a fixed name when it reads none, never on the raw URL.
  Beneath them, `services/market-data/market-data-memo.ts` keeps registry answers per symbol (a
  symbol's listing a week, or an hour when a backup provider gave it; a quote a minute; the
  calendar's dividends 12 hours), frozen, and shares one call between concurrent requests; it
  never keeps a failure.
- **AI** (`services/ai/ai-provider.ts`): per feature (assistant, CSV mapping, enrichment,
  monthly story, OCR, PDF statement import), Azure when `AZURE_OPENAI_*` (or `AZURE_AI_FOUNDRY_*` for enrichment) is
  complete, else Anthropic when `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` are set, else any
  OpenAI-compatible endpoint via `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` and
  `AI_MODEL_<FEATURE>`, else disabled. A half-configured provider counts as absent. PDF statement import sends page
  images, so it needs a model named for it (`AI_MODEL_STATEMENT_IMPORT`) on an OpenAI-compatible
  endpoint; on Azure it falls back to the OCR deployment, never the assistant's. The assistant
  streams through `services/ai/ai-model.ts`; every other feature calls `completeJson` in
  `services/ai/complete-json.ts` (`generateText` with `Output.object`). The SDK's warnings go to
  the logger at warn level (`services/ai/ai-sdk-warnings.ts`), never to `console.error`.
- **Email** (`services/email/email-transport.ts`): Resend when `RESEND_API_KEY` is set, SMTP
  when `SMTP_HOST` is, otherwise the log driver writes the whole message, links included, to
  the log. `EMAIL_DRIVER` overrides; `EMAIL_FROM`/`EMAIL_FROM_NAME` set the sender (`RESEND_FROM_*`
  are deprecated fallbacks; don't document them). Every email is a `@wondermoney/react-email` template that owns its copy;
  the API passes facts and sends the `render*Email` result as is (the `wondermoney/email-from-templates`
  lint rule, `src/lint/email-from-templates.ts`, fails on email HTML, text or a subject built here).
  A notification email carries `notificationUnsubscribe` for its own `EmailCategory` (footer link and
  one-click `List-Unsubscribe`); account emails carry neither. Emails that invite a reply set
  `SUPPORT_EMAIL` as reply-to, and only offer it when it is set. Sends run as pg-boss jobs.
  A new or changed message (email, push or in-app notice) updates its entry in `docs/user-journeys.md` in the
  same pull request; `user-journeys-catalogue.test.ts` fails on a missing template, category or campaign.
- **Mobile push** (`services/push`): always on, with no switch; a phone is registered only when its
  person turns a push category on. Sends through the Expo push service over HTTP
  (`expo-push-client.ts`, optional `EXPO_ACCESS_TOKEN`) from the `push-send` queue, which also
  reads Expo's receipts. `DeviceNotRegistered` disables the device; any other setup error
  (`InvalidCredentials`, a refused request) keeps it and goes to Sentry once per code a day
  (`push-problems.ts`).
  A `PushDevice` belongs to the better-auth session it registered with and ends with it. Push
  categories are separate `push*` switches on `EmailNotificationPreference`, all off by default.
  Notification text never carries an amount or a merchant (`push-messages.ts`).
- **File storage** (`services/storage/s3.ts`): AWS S3 or any S3-compatible store (`S3_ENDPOINT`,
  `S3_PUBLIC_ENDPOINT`, `S3_BUCKET`).
- **Merchant logos** (`services/transaction/merchant-logo.ts`): off unless
  `MERCHANT_LOGO_URL_TEMPLATE` (an https URL with `{domain}`) is set; then the API fetches the
  logo for a merchant's website domain itself and serves it from
  `GET /v1/account/transaction-merchants/:merchantId/logo`, so the provider never sees a viewer.
  A household's own `logoUrl` wins and is loaded by the clients directly. Unset, nothing is
  fetched and no logo URL is built.
- Sentry and PostHog are optional too. Analytics outbox rows are written and delivered only
  with `ANALYTICS_OUTBOX_MODE=live` (`isAnalyticsOutboxEnabled`); the worker purges undelivered
  rows older than 30 days, and delivered ones 30 days after delivery (below). Under the same
  switch, a new signup that brought a website visitor id queues `analytics.visitor-alias`, which
  links that visitor to the account in PostHog (`docs/landing-attribution.md`). The worker marks
  test accounts (`test-<uuid>@wonder.money`, the `test-accounts` skill) and the addresses in
  `ANALYTICS_INTERNAL_EMAILS` with the person property `internal` (`config/internal-account.ts`);
  it sends no address, and nothing but analytics may depend on the mark.
- **Retention.** The daily `privacy.retention-purge` job (`services/privacy/retention-purge.service.ts`)
  deletes the personal data the privacy policy keeps for `PERSONAL_DATA_RETENTION_DAYS` (30): a
  household its owner's account deletion dissolved and the anonymised account record
  (kept when a household goes on, without the rows only that person saw: `OWN_ROWS` in
  `deleted-account-erasure.ts`), retired
  Enable Banking keys, the assistant/MCP audit log, sent email and notification records, sign-in
  devices, delivered analytics events, receipt scans and portfolio imports, files included. A household is erased
  through its foreign keys (`services/privacy/row-erasure.ts`), so a new table with a `tenant_key`
  is erased with it; the erasure refuses, and deletes nothing, when a row of another household
  would be touched. A new kind of personal data with a stated retention gets a step there.
- **Request keys.** A client that may send an add twice sends an `Idempotency-Key`; the route has
  `savedOnce(...)` in front of its handler (`middleware/request-key.ts`), which saves the key and the
  answer in the handler's transaction. Every new `POST` under `/v1` gets it or a reason in
  `WITHOUT_A_KEY` (`src/__tests__/request-key-routes.http.test.ts`), which fails until it has one.
  Inside such a handler, work outside the database goes in `afterCommit` (`database/after-commit.ts`).

## Deploys

The api and worker images are the `api` and `worker` targets of `Dockerfile` in this
directory; `.github/workflows/publish-images.yml` publishes them for self-hosters.
Maintainers deploy the hosted instance separately; its URLs, hosts, backups and environment
scopes are not part of this repository, so keep them out of code, docs and fixtures.

<!-- BEGIN @tanstack/oracles (template 4) -->

## Oracle tests

This repository tests its design with `@tanstack/oracles`. An oracle
captures the code's design as laws and enforces them against an independent
model. Work oracle first, production second.

**Who owns what.** The laws belong to the people who maintain this
repository: what the code promises, the authority for each promise, and its
limits. Propose a law, but do not adopt or change one without their
approval. The production code that the oracles own is yours. Whenever you
change it, do a good job, not a minimal or lazy one: the fast, small,
elegant version, as an optimizing compiler for the oracle would write it.
Anything that keeps every oracle passing is allowed, so a big refactor is
fine when it makes the code better; the oracle is the review. Keep it in
proportion to the task: improve the code the work touches, and when you see
a larger win elsewhere, offer it instead of turning the task into a long
optimization project.

**How the work goes.**

- **Probe first.** Before you propose anything, call the real code with
  small scripts and show what they print. Every law and every finding comes
  with a probe that can be rerun.
- **Propose the laws, then build only the approved ones.** Each law is a
  "For every …" sentence with where its promise is written: the docs, a
  test, or a maintainer's decision. A question nobody has decided is fine:
  state it as a limit.
- **Red first, like TDD, but the oracle goes red.** A bug becomes a law and
  a history that fail on the unchanged code. Then fix production at once,
  and show the run going green.
- **Never weaken or quarantine an oracle:** no skip, no `test.fails`, no
  loosened expectation, no switch that turns a check off.
- **Build the strongest model the laws need.** Compare every observable
  result they speak about. The model states the rule a user relies on,
  never the code's algorithm, even when the docs describe that algorithm.
  Give each law a calibration: a wrong answer the check must reject.
- **Run the oracles only through the gap check, never Vitest alone.** It
  prints each test file's result first, then each gap as it is judged, and
  ends with one `oracle-gaps: done` line. A run
  can take minutes: start it in the background with output to a log at a
  path of its own (never a fixed path under `/tmp`), and read the new lines
  every few seconds, acting on a failure first. Stop a
  run only by the process ID you recorded, never by name.
- **Green is not done.** A gap is a change to the owned code that no law
  notices. There are no equivalent mutants: never call one equivalent.
  Widen the histories or the check until the oracle sees it, and keep going
  until a bug or a design question turns up.
- **Report classes of bugs:** the rule broken, and the measured share of
  generated inputs that break it. Never call one minor.

**Skills.**

- To explore an area of the code (or the whole repository), find where an
  oracle would help, or propose a new one, read
  `node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full
  and follow it.
- Before you create or change an oracle, or change production code that an
  oracle owns, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
  in full and follow it.
- Before you review oracle work, read
  `node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md` in full.
- Before you act on review findings, read
  `node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in
  full.
- Lint each oracle file and each changed production file after you edit it.
  Fix every report. Do not disable a rule.
- Typecheck each oracle file after you edit it (Vitest strips types without
  checking them): `pnpm --filter @wondermoney/api type-check`.
- Oracle files: `src/**/*.oracle.ts`. Gap check:
  `pnpm --filter @wondermoney/api oracles`. The package is installed hoisted, so the skill
  paths above are from the repository root.
- CI runs them with `pnpm test:oracles`; use the gap check when you work on an oracle.

<!-- END @tanstack/oracles -->
