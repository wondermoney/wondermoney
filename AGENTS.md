# WonderMoney monorepo

The agent guide for this repository is `CLAUDE.md` in this directory: workspace layout,
commands and workspace rules. Each app and package has its own guide as well. The block
below is maintained by Turborepo.

**Every test account uses the address `test-<uuid>@wonder.money`**, with a new UUID each time, so
analytics leaves it out. Read `.claude/skills/test-accounts/SKILL.md` before creating one.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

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
