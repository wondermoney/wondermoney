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
node .atlas/catalog.mjs
atlas doctor --json
```

The check compares route files, source paths, navigation lines, UI symbols and flow files
with the tracked inventory. Doctor validates Trazo flows against the configured journeys.
Run both checks after merging parallel changes. Resolve conflicts in the source YAML
and inventories first, then regenerate the two derived files.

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

Git holds the definitions. Trazo stores review history and screenshots locally per
checkout under `~/.atlas/projects/wondermoney/`. OpenPencil writes `journeys.jam` and
`parity.jam` under `~/Design/wondermoney/`, with run folders for partial and grouped sets.
`atlas runs --json` lists completed captures for this checkout. Only report coverage for
the verified revision and profiles. If a capture fails or skips, explain the gap and
investigate before retrying. Stop an owned review server with `atlas review --stop --json`.
