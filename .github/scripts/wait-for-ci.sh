#!/usr/bin/env bash
# Waits for ci.yml to succeed on a given commit (default: GITHUB_SHA) before a deploy workflow
# pushes release tags or calls Coolify. Exits 0 once any ci.yml run on the commit succeeds, and
# exits 1 when runs exist and all of them have completed without succeeding.
#
#   GH_TOKEN=<token> .github/scripts/wait-for-ci.sh [<commit sha>]
set -euo pipefail

commit="${1:-${GITHUB_SHA:?GITHUB_SHA is not set}}"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"
poll_seconds="${CI_WAIT_POLL_SECONDS:-20}"

while true; do
  if ! runs=$(gh run list -R "$repo" --workflow ci.yml --commit "$commit" --json status,conclusion,url); then
    echo "Could not query CI runs for ${commit:0:9}; retrying in ${poll_seconds}s..."
    sleep "$poll_seconds"
    continue
  fi
  if jq -e 'any(.[]; .conclusion == "success")' <<<"$runs" >/dev/null; then
    echo "CI passed on ${commit}: $(jq -r 'map(select(.conclusion == "success"))[0].url' <<<"$runs")"
    exit 0
  fi
  if jq -e 'length > 0 and all(.[]; .status == "completed")' <<<"$runs" >/dev/null; then
    echo "::error::CI did not pass on ${commit}; refusing to publish or deploy."
    jq -r '.[] | "\(.conclusion) \(.url)"' <<<"$runs"
    exit 1
  fi
  echo "waiting for CI on ${commit:0:9}: $(jq -r 'if length == 0 then "not started" else map(.status) | join(", ") end' <<<"$runs")"
  sleep "$poll_seconds"
done
