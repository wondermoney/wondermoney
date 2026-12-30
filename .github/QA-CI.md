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
Pushes and manual runs keep their existing rules.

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
