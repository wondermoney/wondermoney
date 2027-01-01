# What CI runs, and when

`.github/scripts/ci-scope.mjs` decides what each run of `ci.yml` needs. The `Affected apps`
job runs it, and every other job is gated on its outputs.

| Run | Checks |
|---|---|
| Pull request | Type-check, lint, unit tests, [oracles](#oracles) and builds of the packages the change affects |
| Merge queue | The same on top of `develop`, plus the API database tests |
| Push to `develop` or `main` | Nothing again if CI already passed this code, otherwise everything |
| Nightly, on `develop` | Everything, with coverage, the perf tier, the self-hosting install, the Helm chart and the advisory reports |
| Run workflow | Everything, with coverage and the perf tier. The install and chart jobs are optional |

- A change is `HEAD^1..HEAD`: both a pull request and the merge queue check out a merge
  commit whose first parent is the base. Renames count on both sides.
- Pull requests from forks and pull requests that need a full run also run the database tests.
  For any other pull request, run them early with **Run workflow** on its branch.
- A change to the apps' list of screen names (`packages/shared/lib/analytics/feature-screens.ts`)
  runs no database tests by itself: every new screen adds a name, and the API stores none. The
  API's type-check and unit tests still run.
- The lockfile, root configuration, `ci.yml` and any path the script has no rule for are a full
  run. When a test starts to read a file outside its own package, add a rule for that file.
- `develop`'s head is the commit the merge queue tested, and a release's merge commit has the
  tree of `develop`'s head. That is why their pushes have nothing left to check. The queue must
  stay on the "all green" strategy, as each entry's run checks only that entry.
- The nightly run is the net under all of this. When it fails, `develop`'s head has a failed
  required check, so the release pull request is blocked until a later run passes.

## Oracles

The oracles (`*.oracle.ts`, in the API and `packages/shared`) check the money arithmetic against
thousands of generated cases. The normal test runs do not load them. The `API extras` job runs
both sets, on pull requests and in the merge queue, when the change affects the API. Every change
to `packages/shared` or the lockfile does. The job fails on a broken rule, on an oracle file that does not
load and on a run that finds no oracle file, and the required check fails with it.

The seed is fixed in each `vitest.oracle.config.ts`, so these commands repeat a red run. The
report's `Replay` line runs the one failing case.

```sh
pnpm --filter @wondermoney/shared test:oracles
pnpm --filter @wondermoney/api test:oracles
```

A fixed seed tries the same cases every time. Set `ORACLE_SEED` to another whole number to try new
ones. When you write or change an oracle, or the code one owns, run the gap check
(`pnpm --filter @wondermoney/api oracles`) as well: it also finds code that no oracle covers. CI
does not run it because it takes much longer.

## QA tooling

When every changed path is under `scripts/qa/` or `.atlas/`, only the catalog job, the leak
check, the Atlas comment (pull requests from this repository) and the two bookkeeping jobs run.

The catalog job uses a frozen root-only install in its own runner. It needs
Node, the root YAML parser, Git, Bash and jq. Keep QA tests independent of app
installs. App jobs still use the full hoisted workspace.

## Reproduce the checks

From a normal checkout with dependencies installed and the root Node version,
run the same tests and compare the catalog with the target branch.

```sh
node --test .atlas/catalog.test.mjs .github/scripts/ci-scope.test.mjs scripts/qa/*.test.mjs
node .atlas/catalog.mjs --base origin/develop
actionlint .github/workflows/ci.yml
```

## Find runner delays

Set `RUN_ID` to the number after `/actions/runs/` in a CI run URL. From this
checkout, use the GitHub CLI to list completed jobs by longest wait.

```sh
gh api "repos/{owner}/{repo}/actions/runs/$RUN_ID/jobs?per_page=100" --paginate --slurp |
  jq -r '
    ["Wait (s)", "Run (s)", "Job"],
    ([.[].jobs[] | select(.conclusion != "skipped" and .started_at and .completed_at)
      | [((.started_at | fromdateiso8601) - (.created_at | fromdateiso8601)),
         ((.completed_at | fromdateiso8601) - (.started_at | fromdateiso8601)), .name]]
     | sort_by(-.[0])[]) | @tsv'
```

Wait measures time from job creation to start, including scheduling delays.
Run measures time from start to completion. Both can overlap across jobs.
Use the Actions timeline to follow dependencies through the required check.

## Advisory web visual review

On a ready, same-repository PR to `develop`, **PR visual review** compares
GitHub's candidate merge commit with its first parent, the `develop` commit it
was merged with. That stays the base when `develop` moves while the job waits.
A checkout that merges another PR commit is skipped with a notice. It runs
separately from the required check. The existing App Atlas comment still covers structural
errors and the full source impact, including native screens. Forks, Dependabot
and drafts skip visual capture.

For affected web code, shared packages, API sources, QA scripts or Atlas
changes, the planner uses the catalog's source matches. It prefers specific
sources to broad shared UI changes and checks both versions' fixtures, profiles,
ordered states and flow files. Only reviewed journey and fixture combinations
in `scripts/qa/visual/plan.mjs` qualify. Review new entries for private data,
external services and side effects before adding them. New or edited flows
need a separate manual review first. A tooling change without affected journeys
exercises sign-in and the first spending answer as a smoke test.

A single standard Linux runner captures up to two journeys and six states at
both 1440 × 960 and 390 × 844 CSS pixels in Chromium. The smaller viewport
covers phone web. Trazo runs the exact base flows with the Atlas loopback
controls. Each checkout gets freshly
installed dependencies and disposable QA fixtures. No provider credentials,
real accounts, statement files or remote app targets are needed.

Read **Web visual review** on the PR for missing pairs, capture failures and
pixel counts. Pixelmatch compares the original 2× frames with threshold 0.1
and ignores anti-aliasing. A difference needs human review. Timing, layout
shifts and generated data can all change pixels. In the signed-in GitHub
artifact, match `journey--profile--screen--before.png` with its `after` and
`diff` files. Gray blocks cover email addresses and sensitive fields. The
artifact contains only re-encoded PNGs, up to 32 MiB for three days. Anyone
with repository read access may be able to download it. Raw browser state,
trees and logs stay out of artifacts. The comment writer has no checkout and
receives only a bounded summary and artifact ID.

The capture budget is 14 minutes plus cleanup, within a 21-minute job. A new
head cancels its predecessor. Inspect the linked run for the last completed
stage if a pair is missing.

### Reproduce a trusted PR locally

Use Node 26, pnpm, a local Docker daemon and a clean, trusted candidate
checkout. Set `BASE` to the full SHA of the `develop` commit the candidate
contains, which must be available in the clone. The
planner reads committed changes. If no journeys qualify, stop after planning.

```sh
node scripts/qa/visual/plan.mjs "$BASE"
work=$(mktemp -d)
npm install --prefix "$work/tools" --ignore-scripts --legacy-peer-deps --no-audit --no-fund --no-package-lock \
  @sivefunc/trazo@0.3.3 playwright@1.65.2 sharp@0.35.5 pixelmatch@8.0.0 yaml@2.9.1
"$work/tools/node_modules/.bin/playwright" install chromium
WM_VISUAL_TOOLS="$work/tools" node --test scripts/qa/visual.test.mjs
node scripts/qa/visual/run.mjs "$BASE" "$work/tools" "$work/pairs"
```

Open the matching PNGs under `$work/pairs`. Remove this private temporary
directory when the review is complete. Keep evidence out of Git.

## Advisory native smoke tests

The [native Atlas workflow](workflows/native-atlas.yml) collects relevant merges
to `develop` for one minute. [The planner](../scripts/qa/native-plan.mjs)
uses the Atlas source mappings to select signed-out journeys since the last
successful batch. An empty plan skips the device jobs. At 03:41 UTC daily, on
manual dispatch and in same-repository PRs changing this pipeline, it checks all
nine signed-out screens on each platform.

Read **Select native journeys** for scope and each job summary for build reuse,
verified counts or the failed stage. **Native QA reliability** in the run
summary tracks up to 20 device batches and separates unassigned Macs from
test failures. See [runner recovery](../scripts/qa/DEVICES.md#runner-availability-and-reliability)
for the conditions for one additional attempt. The advisory checks use a disposable API
and database. Test evidence is discarded. An issue opens when a journey fails twice in
a row, as for the web captures ([the failure issue](../scripts/qa/README.md#the-failure-issue)).
For the private build cache, local reproduction and coverage limits, see [Disposable native devices](../scripts/qa/DEVICES.md#native-ci).
