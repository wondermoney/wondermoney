# Disposable WonderMoney workspaces

Run from the root of a trusted local checkout on macOS or Linux. Use the root
Node version, pnpm and the project's installed dependencies. The default database
provider needs Docker with a local Unix socket. A native PostgreSQL 18 provider is
available for hosts such as macOS runners without Docker. On a clean checkout,
`pnpm wm env warm --install` runs a frozen install using the local package cache
when possible, builds shared libraries and prepares the database template.
Skip `--install` if dependencies are ready.
The first Docker launch needs the `postgres:18-alpine` image. Web startup requires
a clean `apps/web` without Next environment overrides. Use a separate worktree
if you already run Next there.

```sh
pnpm wm env status
pnpm wm env fixtures --journey budget-change
pnpm wm env up
pnpm wm env capture --journey budget-change --profile desktop,phone
pnpm wm env reset
pnpm wm env down
```

Each worktree owns one stack. Concurrent agents use different checkouts. Run
`down` when finished, including after failed tests. For a shell script, set
a trap **after** its own successful `up`. Never bring down a stack you found
already running. Inspect the returned phase, generation, origins and expiration
time. The supervisor closes its own services after two hours by default.
Reset and capture renew that timeout. Status and browser activity do not.

## Choosing a database

Docker remains the default. For native PostgreSQL, put the PostgreSQL 18 server,
client and contrib tools on PATH. On macOS, use `brew install postgresql@18`
and `export PATH="$(brew --prefix postgresql@18)/bin:$PATH"`. If the installation
skipped its versioned file links, run `brew postinstall postgresql@18`. Use the same PATH
for recovery after an interrupted run. No system service needs to be started.

```sh
pnpm wm env up --api-only --fixture anon --postgres native
pnpm wm env reset
pnpm wm env down
```

Choose `--postgres native` or `--postgres docker` on `up` and `warm`. The
supervisor records the selection for the lease. Both providers use a new
loopback server with a random password, run the same migrations and synthetic
fixtures and clone `wm_seed` into `wm_work`. Native administration uses a Unix
socket inside the private lease directory. Only that directory contains the
data files. The API connects over password-authenticated TCP. The provider
verifies the live cluster identity before resets and shutdown. A missing tool,
busy port or mismatched identity fails the command. Neither provider reads
a configured database URL or uses staging.

Leave ports dynamic for concurrent worktrees. For a test build with a compiled
loopback origin, `up --api-port 3001` reserves that port or fails before
creating the database. A `--built` web server already specifies its ports.

## What runs

- `up` starts private Postgres, the real Express application and a Next
  development server. All sockets bind to loopback. `--api-only` skips Next.
  Add `--worker` to run the background worker against this database.
  `--minutes 30` changes the lifetime (1–1440 minutes).
- `--fixture owner` is the default. The development seed and a unique
  synthetic reviewer create a writable household. The supervisor signs in
  through Better Auth, checks the identity and saves a private Playwright state.
  `--fixture anon` starts signed out. `--fixture mfa` prepares a native
  authenticator challenge without browser state. Use `pnpm wm env fixtures` to see which
  states require manual setup. Read the [fixture guide](FIXTURES.md) and
  [matrix](../../.atlas/inventory/matrix.tsv) before choosing a profile.
- `--device ios` or `--device android` boots one disposable device. Supply
  `--app PATH` to install a local test build. Follow the [device guide](DEVICES.md)
  to verify its revision, API origin and signed-in state before capturing.
  For Home, Accounts and Transactions use [local owner sign-in](DEVICES.md#local-owner-sign-in)
  on a disposable build with `pnpm wm env sign-in`.
- `status` returns the API and web addresses, database port, expected request
  origin, fixture and, for a signed-in user, the path to the browser state. Use
  a dedicated browser context with that state. An ordinary browser starts
  signed out. Cookies are shared across ports on the same host, so never
  mix workspaces in one browser context. API clients using the session
  cookie should send the returned `origin` on writes.
- `capture` requires the module-aware Atlas CLI and the selected browser or app.
  It checks the selected profiles and fixture, runs live doctor and
  calls Atlas using this stack's web origin and device ID. Managed web captures
  run in UTC like the server and seed. Exercise other time zones separately
  for date-sensitive changes. Follow the [review workflow](../../.atlas/README.md)
  with the returned run ID. Keep captures and credentials private.
- `reset` discards all database changes in **this environment**, stops the API
  and worker, clones the original seed and signs in again. Service origins
  stay stable. Reopen browser contexts with the new state. Reset leaves the
  web server running. Use `down` and a new `up` after changing migrations,
  seeds, dependencies or branches. Reset is sufficient to reload API source.
- `down` stops owned services and removes the verified disposable database,
  device, logs and login state. Calling it again is safe. If the controller was
  killed, run `down` in the same checkout to recover its lease. It never
  signals a PID from disk. If Docker was unavailable, retry when it is back.

## Published web captures

To try a refresh in isolation, set `ATLAS_HOME` to an absolute directory outside
the checkout for the entire session, including import, planning and capture.
Only the Atlas tools receive this setting. The app and database use the same
disposable environments as usual.

The [Atlas captures workflow](../../.github/workflows/atlas-captures.yml) recaptures outdated
web journeys after each merge to `develop` and all of them every night. It also
recaptures profiles with missing required controls in the previous publication.
If a new run misses a required control, the job retries the task on a fresh stack.
The previous capture stays in place if the retry fails. Ordinary visual differences
remain available for review. The workflow publishes one file
on the `atlas-captures` pre-release. Add the latest ones to this computer from a checkout with
current history, then compare or refresh the boards.

```sh
git fetch origin develop
.github/scripts/atlas-captures.sh pull
atlas compare --shared --module budgets --json
atlas sync --shared --json
```

The published file is public. Only CI publishes, from managed web fixtures.
[Native CI](DEVICES.md#native-ci) discards its evidence. Native captures made locally
stay on the computer that made them. Share a clean, merged one there with `atlas baseline --run ID`.

To reproduce a failed job, copy its journey, fixture and profiles and run this in a free,
committed checkout. It starts and removes its own stack for each fixture.

```sh
node scripts/qa/refresh.mjs capture --tasks '[{"fixture":"owner","journeys":["debt"],"profiles":["phone"]}]'
```

### The failure issue

Nothing waits for these captures, so the workflow reports a lasting failure in a GitHub issue.
It opens one when a journey fails on the same profile in two `develop` runs in a row that
captured it, edits the text after each run, comments only when the list changes and closes it
once everything passes. A failure counts only if the retry failed too. Atlas stops at the first
profile that fails, so the other one may be broken as well. A canceled run and a journey that
was not captured change nothing.

`setup` in the list means a run failed before or outside a journey, for example when a stack did
not start or the build failed. The [native smoke tests](DEVICES.md#native-ci) have an issue of
their own. If someone closes an issue while a journey still fails, the next run opens a new one.

`scripts/qa/failure-issue.mjs` keeps the count in an artifact named `atlas-failures-web` or
`atlas-failures-native`. To see what it would do for a run, without changing anything on GitHub:

```sh
gh run download RUN_ID --pattern 'atlas-results-*' --dir /tmp/results
GITHUB_REPOSITORY=wondermoney/wondermoney GITHUB_RUN_ID=RUN_ID \
  node scripts/qa/failure-issue.mjs web --results /tmp/results --state /tmp/state.json --dry-run
```

CI builds the web app once and every runner serves that build, so pages open without compiling.
To do the same here, build first. `refresh.mjs` then uses the build by itself, and `up` needs
`--built`. The build does not follow source changes: run it again after an edit, or delete
`apps/web/.next/wm-qa.json` to go back to the development server. It uses fixed ports, so only
one worktree at a time can serve one.

```sh
node scripts/qa/build-web.mjs
pnpm wm env up --fixture owner --built
```

## Startup time and templates

`warm` finishes with no running services. `up` builds the same baseline on a
cache miss. Compare `timings.startupMs`, `templateMs`, `fixtureMs` and optional
`deviceMs` in the output. A hit restores a private Postgres dump from
`~/.wondermoney/qa-templates/` into a fresh container. Only the standard
development seed is cached, including its synthetic users' password hashes.
Each workspace creates its own reviewer and sessions after restoring.

The cache key includes the UTC date, database image, Node version, dependency
lockfile and source inputs including local edits. Failed builds cannot replace
a complete template. Old templates are collected on subsequent starts after
24 hours. Use `up --cold` or `warm --cold` to force a rebuild. Treat the cache
as private executable input, never import dumps from other machines or CI.

## Isolation and verification

The API receives generated secrets, an explicit database target and
`DOTENV_CONFIG_PATH=/dev/null`. The web process has a separate environment.
Docker assigns the database port. Before writes the supervisor checks the
container ID, owner label and loopback mapping. The seed database and working
copy stay in the same disposable container. Only the working copy is used by
the running app. This is isolation for development data on a trusted host.
It does not sandbox untrusted application code or block all outbound traffic.

The private lease, log and session state live below `~/.wondermoney/qa/`.
Never paste their contents into an issue, a capture or a commit. If Docker
finishes a creation after its client times out, a subsequent `up` or `down`
checks for that specific owner label. A late creation cannot start itself.

Run `node --test scripts/qa/*.test.mjs` for the offline tests. See
[CI for QA tooling](../../.github/QA-CI.md) for merge checks and queue times.
For live API checks in a free checkout run `node scripts/qa/smoke.mjs viewer member`
or omit the fixture names to check every managed fixture in sequence.
For a live isolation check, start two independent checkouts, open the same
budget in both, edit only one and reset it. Verify the other still has its
original budget and session. Then bring down either stack and verify the
other still answers. Use synthetic data throughout.
