# WonderMoney API

The backend of [WonderMoney](https://wonder.money), a free, open-source personal finance
app: accounts and transactions, bank sync, budgets, goals, loans, households and
investment portfolios. Express 5, TypeScript and MikroORM on PostgreSQL, with a pg-boss
background worker running from the same codebase.

**Running your own instance?** See [`deploy/selfhost`](deploy/selfhost/README.md): one
Docker Compose file with Postgres, the API, the worker and the web app.

This README is for working on the code.

## Requirements

- Node 26 (the repository's `.nvmrc`; the images run Node 26 too) and pnpm
- Docker, for the local Postgres

## Quick start

From the repository root, `pnpm install` and `pnpm build:lib` first (the API imports the two
workspace packages). Then, in `apps/api`:

```bash
pnpm bootstrap     # writes a local .env, starts Postgres, migrates, seeds
pnpm dev          # API on http://localhost:3001
pnpm worker:dev   # background worker (optional for most work)
```

`pnpm bootstrap` (`scripts/bootstrap.mjs`) is idempotent and never overwrites an existing
`.env`. It copies `.env.sample`, whose `DB_*` block matches the `postgres` service in
`docker-compose.yml` (published on port 5434), then runs `docker compose up -d postgres`,
`pnpm migrate:dev` and `pnpm seed:dev`.

Everything else in `.env` is optional. AI, market data, file storage, email and Sentry
are each switched off when not configured, and the features that need them are hidden
(`GET /v1/instance` reports which are on).

The development seeders (`pnpm seed:dev`) create three accounts you can sign in with: an admin, a demo account with
generated data and an empty one. Their passwords come from `SEED_ADMIN_PASSWORD`,
`SEED_DEMO_PASSWORD` and `SEED_EMPTY_PASSWORD`, falling back to a fixed default in local
development and test only (missing passwords are refused outside local dev/test).
`pnpm seed:prd` seeds reference data only and creates no accounts.
Set `DEMO_SIGN_IN_ENABLED=true` to try the one-click "Try the demo" sign-in against that demo
account. `pnpm demo:seed:dev` creates the demo account and household on a database that has
the reference data but not the development seed; `pnpm demo:seed` does the same from the built
`dist` for a demo server (see "Public demo" in the self-hosting configuration docs).

Both seed paths include categorized spending, budget income, an emergency-fund goal linked to
savings with funding activity, home and car valuations, recurring bills linked to payments, mortgage
repayment splits, rules and tags, a shared dinner with a partial settlement, a non-login example
household member, a credit card with matched installments, and a market watchlist. Income and
spending cover four complete months; investment history covers a longer holding period. The daily demo refresh maintains
these examples and their transaction dates. Rerun `demo:seed` after deploying seed changes to
rebaseline the demo's account balances as well; it leaves other households alone.

App-store and AI-directory reviewers get an account of their own, not the demo:
`pnpm review:seed -- --email <address>` (or `REVIEW_ACCOUNT_EMAIL`) creates a regular account that
signs in with email and password, with two-factor off, in a household filled with the same sample
data. It needs market data for the demo's stocks and refuses without it, since it never writes
made-up prices where real users read them. The first run prints a generated password once; keep it in the password manager. Rerun it to
date the sample data up to today; the password and two-factor setting stay as they are. Before
handing the account to a new reviewer, pass `--reset-password`: a new password, and the previous
reviewer's sessions, OAuth grants, passkeys, social logins and two-factor removed.
`--disable-2fa` only turns two-factor off. `review:seed:dev` does the same from source on a local
database; give it a test address, `test+<uuid>@example.invalid`.

## `.env` decides which database you touch

Every `migrate:*` and `seed:*` script connects to whatever `DATABASE_URL`, or else `DB_HOST` /
`DB_PORT` / `DB_DATABASE`, resolve to, **regardless of the `dev` or `prd` in the script name**.
Give the database one way: `DATABASE_URL` beside `DB_*` is refused.

1. **Keep `.env` local, with exactly one `DB_*` block.** dotenv keeps the _last_
   assignment, so a second block pasted at the bottom silently wins.
2. **`migrate:dev:fresh` / `migrate:prd:fresh` DROP the whole database.** They refuse to
   run unless the host (of `DATABASE_URL`, or `DB_HOST`) is local (`scripts/assert-local-db.mjs`). To move a real
   database forward, use the non-destructive `pnpm migrate:dev`.

## Commands

```bash
pnpm dev / pnpm worker:dev   # watch mode
pnpm debug                   # API with --inspect
pnpm build && pnpm start     # production build; `pnpm worker` for the worker

pnpm test                    # vitest
pnpm test:coverage           # thresholds are enforced
pnpm type-check              # typecheck
pnpm lint / pnpm lint:fix    # eslint
pnpm knip                    # unused files, exports and dependencies (a root script: run it from the repository root)

pnpm migrate:dev:create      # scaffold a migration
pnpm migrate:dev             # apply pending migrations (non-destructive)
pnpm migrate:prd:pending     # list pending migrations (read-only)
pnpm seed:dev
```

Docker Compose runs the same stack in watch mode: `docker compose up --build`.

A husky `pre-commit` hook runs `eslint --fix` on staged files.

## LLM evals

Unit tests mock the model, so they cannot tell whether a prompt or model change made
categorization or CSV column mapping worse. `pnpm eval` scores the real thing against synthetic
golden sets in `evals/data/` (about 300 transactions in English, Portuguese and Spanish, about 40
statement and broker exports), through the same prompt, model call and parser as production. The
local Bayes categorizer is scored on the same transactions for comparison.

It reads the model from the environment as the API does (`AI_BASE_URL` and `AI_MODEL`, or
`AI_PROVIDER=anthropic`, or Azure). To run it locally with [Ollama](https://ollama.com):

```bash
ollama pull qwen3:8b             # any model that follows a JSON schema
AI_BASE_URL=http://localhost:11434/v1 AI_MODEL=qwen3:8b pnpm eval --limit 20
AI_BASE_URL=http://localhost:11434/v1 AI_MODEL=qwen3:8b pnpm eval --dataset csv-mapping
```

`--dataset` is `categorization`, `csv-mapping` or `all` (the default); `--limit` takes that many
items spread over each set; `--concurrency` (default 4) caps calls in flight. The summary prints
to the terminal and `evals/reports/` gets `llm-evals.json` (every item's answer) and
`llm-evals.md`. The run exits 1 when accuracy, abstain or wrong-on-uncategorisable rates, or the
CSV exact-match rate fall outside `evals/thresholds.json`; a small local model may miss those
bars.

`.github/workflows/llm-evals.yml` runs the same command by hand and on release tags, never on
pull requests, and skips with a notice when no model is configured for the repository.

## Conventions

- **Migrations are schema only.** Never insert, update or delete data in a migration;
  data belongs in `src/database/seeders/`. Shipped migrations are immutable. The API
  applies pending migrations on start, and on an empty database it also loads the
  reference data.
- **Tenancy.** A tenant is a household (an owner plus admins, members and viewers, up to
  `HOUSEHOLD_MAX_MEMBERS`, 6 by default). A global MikroORM filter scopes reads to the
  request's tenant, and private accounts are hidden from members they are not shared with. Raw SQL paths carry explicit tenant and privacy predicates.
- **Optional integrations** fail closed: a missing provider makes its feature report as
  disabled (HTTP 501, `feature_disabled`), never a crash at boot.
- **Tests** must be able to fail for a reason a user would care about: assert outcomes,
  not call traces or source text. Tests never touch the network or your `.env`.
- Controllers are plain async functions, routers export default, imports use the path
  aliases in `tsconfig.json` (`@service/*`, `@entity/*`, …).

See [CONTRIBUTING.md](../../CONTRIBUTING.md) for the workflow.

## Layout

```
src/
├── app.ts, server.ts, worker.ts, migrate.ts
├── config/          # env parsing and validation (zod)
├── controller/      # request handlers
├── routes/v1/       # Express routers
├── middleware/      # auth, tenancy, rate limits
├── services/        # domain modules: account, ai, auth, bank-sync, budget, email, …
├── jobs/            # pg-boss workers and schedules
└── database/        # entities, repositories, migrations, seeders, filters
```

## License

[AGPL-3.0](LICENSE). If you run a modified version as a service for others, you must
offer them its source.
