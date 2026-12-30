# CI for QA tooling

`Affected apps` compares the pull request merge commit with its first parent.
When every changed path is under `scripts/qa/` or `.atlas/`, CI starts five jobs
for an ordinary same-repository PR.

1. **Affected apps** records the decision in the run summary.
2. **Leak check** scans the commits and repository as usual.
3. **Screen and journey catalog** runs the scope tests, catalog tests, all
   `scripts/qa/*.test.mjs` files and the catalog check against the base.
4. **Update Atlas PR comment** publishes from a separate job with no checkout.
   Forks and Dependabot keep the summary only.
5. **Type-check, lint, test and build** remains the required check. It waits for
   every job and rejects failures and cancellations.

Renames count on both sides. A change outside these directories takes the
normal workspace path. That includes app QA servers, workflow changes and
dependency updates. A missing base or empty diff uses the full workspace.
Pushes and manual runs keep their existing rules. The merge queue checks
everything, whatever changed.

The catalog job uses a frozen root-only install in its own runner. It needs
Node, the root YAML parser, Git, Bash and jq. Keep QA tests independent of app
installs. App jobs still use the full hoisted workspace.

## Reproduce the checks

From a normal checkout with dependencies installed and the root Node version,
run the same tests and compare the catalog with the target branch.

```sh
node --test .atlas/catalog.test.mjs .github/scripts/ci-scope.test.mjs scripts/qa/*.test.mjs
node .atlas/catalog.mjs --base origin/develop
shellcheck .github/scripts/ci-scope.sh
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

On a ready, same-repository PR to `develop`, **PR visual review** compares the
exact base SHA with GitHub's candidate merge commit. It runs separately from
the required check. The existing App Atlas comment still covers structural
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
both 1440 × 960 and 390 × 844 CSS pixels in Chromium. This covers phone web
only. Native capture stays in the local Atlas workflow. Trazo runs the exact
base flows with the Atlas loopback controls. Each checkout gets freshly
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
checkout. Set `BASE` to the full PR base SHA available in the clone. The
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
