# WonderMoney monorepo

Free, open-source, self-hostable personal finance. One pnpm workspace with Turborepo:

| Path | What | Notes |
|---|---|---|
| `apps/api` | Express/MikroORM API and pg-boss worker | Its `CLAUDE.md` holds the database safety rules: read it before any DB command |
| `apps/web` | Next.js 16 web app | Builds with webpack (`next build --webpack`) |
| `apps/mobile` | Expo SDK 58 app | React Native 0.88 needs React exactly 19.3.0 |
| `apps/docs` | Fumadocs site (docs.wonder.money) | en, pt and es pages must stay in step; it, de and fr pages are optional, but one that exists must match the English one |
| `apps/landing` | Astro marketing site (wonder.money) | pt, en, es, fr, de and it route trees must stay in step |
| `apps/posthog-proxy` | Reverse proxy to PostHog EU (e.wonder.money) | Not a workspace package: Caddy container proxy (`Caddyfile` + `Dockerfile`) |
| `packages/shared` | EODHD client, CSV/broker parsers | Private workspace package, `build:lib` |
| `packages/react-email` | Email templates the API renders | Private workspace package, `build:lib` |
| `packages/indexnow` | IndexNow key route and build-time submit step | Private workspace package, TypeScript source with no build; landing and docs use it |
| `integrations/chatgpt-plugin` | The ChatGPT plugin package (OpenAI's plugin directory) | Not a workspace package; `pnpm --filter @wondermoney/api chatgpt-plugin:check` checks it |

Each app and package has its own agent guide (`CLAUDE.md` in `apps/api`, `AGENTS.md`
elsewhere, with the other file pointing to it); it applies inside that directory. Visual and
interaction rules for the clients are in `apps/web/DESIGN.md` and `apps/mobile/DESIGN.md` (the
marketing site's, which follows web's, in `apps/landing/DESIGN.md`);
issues and pull requests are on GitHub (`CONTRIBUTING.md`).

## Commands

Run from the repository root with Node 26 LTS (`.nvmrc`; Expo tooling in `apps/mobile` stays on
Node 24, `apps/mobile/.nvmrc`) and pnpm. Node 25+ no longer bundles corepack, so install it once:
`npm install -g corepack && corepack enable`.

```bash
pnpm install
pnpm build:lib                       # the two packages the API imports
pnpm type-check && pnpm lint && pnpm test
pnpm --filter @wondermoney/api <script>   # anything app-specific
```

Turborepo runs a task only in packages that define it. `build` depends on `build:lib`.

## Verifying a change

Before pushing, run `pnpm verify:changed` once, after rebasing onto develop: it runs the related
tests, type-check, lint and the CI-only checks (leak check, gitleaks, docs build, OpenAPI,
migrations) for the packages the branch touches and, when the lockfile changed, the type-check
and the tests a changed dependency can break for the packages it affects. CI runs the suites of
the affected packages. The `verify-changed` skill (`.claude/skills/verify-changed/SKILL.md`) has the loop, the test-worker
budget for parallel worktrees, and the conventions that otherwise fail late: migration order,
the export format version, pt-PT copy, MDX placeholders, IP addresses and pg-boss names.

## Workspace rules

- **One React for everything: 19.3.0**, pinned by a `pnpm-workspace.yaml` override. The
  install is hoisted (`nodeLinker: hoisted`) because Expo's circular peer dependencies split
  the isolated layout, and a hoisted install can't give shared libraries two Reacts. Move
  React (and `react-native-reanimated`, `react-native-worklets`) only together with the Expo
  SDK.
- New dependencies with install scripts must be listed under `allowBuilds` in
  `pnpm-workspace.yaml`.
- `.pnpmfile.cjs` drops better-auth's optional next/expo peers so they stay out of the API's
  production closure and image. Every Dockerfile that runs `pnpm install` copies it.
- Never import another app's source; `packages/*` are the shared code.
- **Every test account uses the address `test-<uuid>@wonder.money`**, with a new UUID each time, on
  any server and in any script or fixture that signs up. Any other address is counted as a real
  person in analytics. Read the `test-accounts` skill before creating one.
- Commit messages through a file (`git commit -F`) or a quoted heredoc: backticks inside a
  double-quoted `-m` are executed by the shell.

## Branches

- `develop` is the default branch: open pull requests against it. They merge through a merge
  queue (`gh pr merge <n> --auto`, without `--delete-branch`), which runs CI again
  first, with the API's database tests (`.github/QA-CI.md`). `main` is the release branch and
  changes only through the release pull request from `develop`, which `.github/workflows/release-pr.yml` keeps open and current. Merge it with a
  merge commit (squash and rebase are blocked); merging deploys production. Never push to
  `main` directly.
- The API applies pending migrations when it starts. Take a database backup before
  releasing a constraint-changing or destructive migration.
- Maintainers deploy the hosted instance separately; its hostnames, resource names and
  runbooks are not part of this repository. Keep internal hostnames, IPs, credentials and
  resource names out of code, docs and fixtures, and use neutral names in test data.

For WonderMoney UI work, start with the [screen and journey catalog](.atlas/COVERAGE.md)
and [module workflow](.atlas/README.md). After changing the catalog, run
`node .atlas/catalog.mjs --write`, check the diff and run `node .atlas/catalog.mjs --base origin/develop`.
Review the suggested journeys and unmapped client paths. CI checks the definitions and
indexes. Verify the affected screens on the supported profiles and report any gaps.
For local QA, check `pnpm wm env status` and `pnpm wm env fixtures --journey ID`.
Follow the [workspace guide](scripts/qa/README.md) to warm a new checkout and
start the matching fixture. Use `--device ios` or `--device android` for native
QA. Confirm the build, server and on-device state before capturing.
Only reset or stop environments your session started. Finish with `pnpm wm env down`.

<!-- BEGIN:app-atlas -->
## App Atlas

For UI work, read `.atlas/config.yaml`, its design guides and `.atlas/SETUP.md` if present.
Run `atlas` from the project root.
Use `atlas catalog --json` to find journey IDs, screens, supported profiles and flow paths.
Check `.atlas/COVERAGE.md` if present. For modular projects use `atlas catalog --module <name> --json`.

- For features and fixes, use `discover-journeys` to trace affected tasks and states on each client.
  In the same PR, update the owning module’s `journeys.yaml`, `flows/` and `parity.yaml` as needed,
  including source mappings, fixtures and any project indexes. Keep stable IDs for equivalent states.
  Check `sourceProfiles` for client-specific paths. Keep cross-client dependencies unscoped.
  For flat projects update the root journeys, flows and parity rules. Validate with `atlas doctor --json`.
- For design exploration, use `explore-design` in a working copy of `exploration.fig`.
  Keep proposals separate from implemented journeys and generated boards.
- Use `capture-screens` for local servers, test accounts, dedicated simulators and cleanup.
  Confirm ownership before use. Run `atlas doctor --live --profile <profiles> --json`, then
  `atlas capture --journey <ids> --profile <profiles> --json` for one fixture at a time.
  Preview scope with `atlas catalog --changed --base <ref> --json`. For a temporary web port,
  pass `--web-port <port>` to both. Pass the same `--ios <udid>` or `--android <serial>` to both.
  For interactive discovery use `atlas device` (agent-device). Close it before capture.
- Use `review-parity` to run `atlas compare --run <id> --json` and inspect the screenshots.
  For QA, run `atlas review --run <id> --json` and link to the verified Trazo view.
- Use `sync-openpencil` for design review. Run `atlas sync --run <id> --json` and link to
  the verified OpenPencil boards. Check both with `openpencil tree FILE`.
- A new worktree has no runs. Use `atlas baseline --json` and `atlas compare --shared --json` for the
  latest merged captures. After merging, share a clean run with `atlas baseline --run <id> --json`
  and refresh the project boards with `atlas sync --shared --json`.

For multiple captures, pass comma-separated verified IDs to review and sync.
Distinguish configured screens from verified captures. Include the revision, profiles and gaps.
Do not create custom HTML reports, dashboards or viewers unless explicitly requested.
If Trazo or OpenPencil lacks a capability, report the gap before building an alternative.

Use the returned run ID and keep evidence out of Git. If capture fails or skips, investigate
before retrying and never substitute an older run.
Tell the user what was verified, what is missing and the next step using actual project values.
<!-- END:app-atlas -->
