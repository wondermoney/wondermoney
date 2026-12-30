# Disposable WonderMoney workspaces

Run from the root of a trusted local checkout on macOS or Linux. Use the root
Node version, pnpm, Docker with a local Unix socket and the project's installed
dependencies. Run `pnpm install --frozen-lockfile` and `pnpm build:lib` first.
The first launch needs the `postgres:18-alpine` image. Web startup requires
a clean `apps/web` without Next environment overrides. Use a separate worktree
if you already run Next there.

```sh
pnpm wm env up
pnpm wm env status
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

## What runs

- `up` starts private Postgres, the real Express application and a Next
  development server. All sockets bind to loopback. `--api-only` skips Next.
  Add `--worker` to run the background worker against this database.
  `--minutes 30` changes the lifetime (1–1440 minutes).
- `--fixture owner` is the default. The development seed and a unique
  synthetic reviewer create a writable household. The supervisor signs in
  through Better Auth, checks the identity and saves a private Playwright state.
  `--fixture anon` starts signed out. Neither option prepares every journey
  precondition. Consult the [matrix](../../.atlas/inventory/matrix.tsv).
- `status` returns the API and web addresses, database port, expected request
  origin, fixture and, for the owner, the path to the browser state. Use
  a dedicated browser context with that state. An ordinary browser starts
  signed out. Cookies are shared across ports on the same host, so never
  mix workspaces in one browser context. API clients using the session
  cookie should send the returned `origin` on writes.
- `capture` requires the module-aware Atlas CLI and an installed browser.
  It checks the selected web profiles and fixture, runs live doctor and
  calls Atlas using this stack's origins. Follow the [review workflow](../../.atlas/README.md)
  with the returned run ID. Keep captures and credentials private.
- `reset` discards all database changes in **this environment**, stops the API
  and worker, clones the original seed and signs in again. Service origins
  stay stable. Reopen browser contexts with the new state. Reset leaves the
  web server running. Use `down` and a new `up` after changing migrations,
  seeds, dependencies or branches. Reset is sufficient to reload API source.
- `down` stops owned services and removes the verified disposable container,
  logs and browser state. Calling it again is safe. If the controller was
  killed, run `down` in the same checkout to recover its lease. It never
  signals a PID from disk. If Docker was unavailable, retry when it is back.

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

Run `node --test scripts/qa/environment.test.mjs` for the offline tests.
For a live isolation check, start two independent checkouts, open the same
budget in both, edit only one and reset it. Verify the other still has its
original budget and session. Then bring down either stack and verify the
other still answers. Use synthetic data throughout.
