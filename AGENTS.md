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

<!-- BEGIN:app-atlas -->
## App Atlas

For UI work, read `.atlas/config.yaml`, its design guides and `.atlas/SETUP.md` if present.
Run `atlas` from the project root.

- Use `discover-journeys` to map new or changed screens, flows and parity checks in `.atlas/`.
- Use `capture-screens` for local servers, test accounts, dedicated simulators and cleanup.
  Confirm ownership before use. Run `atlas doctor --live --profile <profiles> --json`, then
  `atlas capture --changed --profile <profiles> --json`. Pass `--web-port <port>` to both for
  a temporary web port. For native capture pass `--ios <udid>` or `--android <serial>`.
  For interactive discovery use `atlas device` (agent-device). Close it before capture.
- Use `review-parity` to run `atlas compare --run <id> --json` and inspect the screenshots.
  Generate a local report with `atlas report --run <id> --json`.
- Use `sync-openpencil` for generated boards (`atlas sync --run <id>`) and `explore-design`
  for design alternatives in a copy of `exploration.fig`.

Use the returned run ID and keep evidence out of Git. If capture fails or skips, investigate
before retrying and never substitute an older run.
Tell the user what was verified, what is missing and the next step using actual project values.
<!-- END:app-atlas -->
