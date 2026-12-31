# WonderMoney journeys

**[Browse every configured journey and screen](COVERAGE.md)** or find an entry point in
the [route map](inventory/routes.tsv). Each journey links to its executable Trazo flows.
The [fixture matrix](inventory/matrix.tsv) gives each profile's starting state.

## Find a feature

From the repository root with a module-aware App Atlas installation, run

```sh
atlas catalog --module accounts --json
atlas catalog --journey account-change --profile phone --json
atlas catalog --changed --base origin/develop --json
```

[config.yaml](config.yaml) lists shared settings, profiles and the module order. Inside
each [module](modules), `journeys.yaml` describes tasks, source paths, fixtures, clients and
ordered screen IDs. `flows/*.flow.yaml` contains the steps and observable landmarks.
`parity.yaml` describes expected actions, labels and intentional platform differences.
A profile-specific flow takes priority over a platform override and then the journey ID.
Desktop and phone are web profiles. iOS and Android run the native app.

Use the [pinned App Atlas revision](../.github/actions/setup-atlas/action.yml) or a newer
release with `sourceProfiles` support. If the CLI reports an unknown `sourceProfiles`
key, update your App Atlas checkout before running the catalog or refreshing boards.

`sourceProfiles` limits mapped files under `apps/web` to desktop and phone, and
`apps/mobile` to iOS and Android. This applies to journey sources and shared UI.
Keep common packages and API dependencies outside those limits. Inspect the profiles in
the PR comment and split captures by matching profiles and fixtures. Unmapped client
files still produce warnings. A stale or uncommitted capture still needs review.

## Change a feature

1. Use `discover-journeys` to locate the owning module, follow navigation to the feature
   and check roles, data, empty states and errors. For work in several modules, follow
   each affected task. Put a cross-module journey under its primary user goal.
2. Update the journey, sources, supported profiles, fixture, steps and parity checks in
   the **same PR** as the UI change. Keep stable IDs for equivalent states. Register new
   modules in the root config. Use synthetic fixture names and keep secrets outside Git.
3. Maintain the [routes](inventory/routes.tsv), [navigation](inventory/navigation.tsv),
   [UI candidates](inventory/surfaces.tsv), [gallery tasks](inventory/reference.tsv)
   and [smoke mappings](inventory/smoke.tsv) when their entries change. The route map counts
   page and route files, including redirects. Navigation and UI candidates are source
   references for discovery. A conditional branch still needs a matching runtime fixture.
4. Regenerate the catalog and matrix from the module definitions, then check the diff.

```sh
node .atlas/catalog.mjs --write
node .atlas/catalog.mjs --base origin/develop
node .atlas/catalog.mjs --atlas
atlas doctor --json
```

`node .atlas/catalog.mjs --summary` prints the number of journeys, screen states, flows and
targets for each module and in total. It checks nothing. The generated files hold no counts,
so that two branches changing different modules merge without a conflict and the merged files
are still current. In the matrix, a row of dashes opens each module for the same reason.

## What CI checks

After `pnpm install --frozen-lockfile`, run `node .atlas/catalog.mjs` for the same static
check as CI. It runs in `pnpm verify:changed` for affected paths. The required CI gate
blocks broken module, profile, fixture, screen, flow and parity references, stale route or
source references, and a stale `COVERAGE.md` or `inventory/matrix.tsv`.

Two branches still conflict when they change the same place in one module, such as adding a
journey after the same one, or when both register a new module. Resolve conflicts in the YAML
and source inventories first, then regenerate those two files with `--write`.

On same-repository PRs, GitHub Actions updates a single **App Atlas** comment with
catalog totals, changed files, added and removed journeys, errors and warnings.
Expand **Journeys to review** for a preview. **Full report** opens the run summary with
all affected journeys and profiles. Fork and Dependabot PRs use the run summary only.
Posting the comment is best effort and has no bearing on the catalog check.

Use `--base origin/develop` locally to see the list. Review shared components,
new branches, labels and interactions manually. Source matches alone never fail the check.
Explain any unchanged definitions when the UI changes.

The static check needs no device, credentials or Atlas installation. With App Atlas
installed, `--atlas` cross-checks the resolved catalog against the CLI and
`atlas doctor --json` validates the executable Trazo flows. Run both after merging
parallel changes. Only a live run provides evidence of the rendered states.

## Explore, capture and review

- **Exploration** uses `explore-design` in a named working copy of the project's
  `exploration.fig`. Base alternatives on the relevant screens and fixtures. Keep proposed
  screens separate until implemented. Leave generated boards alone.
- **Capture** uses `capture-screens` and [the setup guide](SETUP.md). Inspect the selected
  flows before running them. Split by fixture, role and supported profiles. Some flows
  save data. A successful capture returns an ID in this checkout.
- **QA** uses `review-parity`. Compare each ID, then open the returned Trazo link.
  Check the actual states, screenshots, trees, revision and role. Inspect interactions
  separately where a still image cannot establish behavior.
- **Design review** uses `sync-openpencil`. Verify both generated boards with
  `openpencil tree FILE`. Link to the actual Trazo view and board paths. For several
  verified runs, pass the same comma-separated IDs to review and sync. Report tool gaps
  before creating alternatives. Custom viewers and HTML reports require an explicit request.

```sh
atlas compare --run "$RUN_ID" --json
atlas review --run "$RUN_ID" --json
atlas sync --run "$RUN_ID" --json
```

CI keeps [shared web captures](../scripts/qa/README.md#published-web-captures) current, so a
new worktree can run `atlas compare --shared --module accounts --json` without capturing first.

Git holds the definitions. Trazo stores review history and screenshots locally per
checkout under `~/.atlas/projects/wondermoney/`. OpenPencil writes `journeys.jam` and
`parity.jam` under `~/Design/wondermoney/`, with run folders for partial and grouped sets.
`atlas runs --json` lists completed captures for this checkout. Only report coverage for
the verified revision and profiles. If a capture fails or skips, explain the gap and
investigate before retrying. Stop an owned review server with `atlas review --stop --json`.
