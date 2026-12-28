#!/usr/bin/env bash
# Prints the release version a commit on main carries (1.2.0, without the "v"), for the
# production deploy to stamp into the API. The deploy starts when the release pull request
# merges, before the release is tagged, so the tag alone cannot supply it. In order:
#   1. a release tag on the commit (a deploy run again after the release);
#   2. the "## Prepared release vX.Y.Z" heading the prepare-deploy skill writes into the release
#      pull request, read from the pull request this commit merged;
#   3. the last release plus the number of commits since, such as 1.2.0+7: a deploy that is not
#      a release of its own.
# It never fails a deploy over a label: with nothing to go by it prints an empty line, and the
# build reports "dev".
#
#   GH_TOKEN=<token> .github/scripts/release-version.sh [<commit sha>]
#
# Needs the full history with tags (fetch-depth: 0) and a token that can read pull requests.
set -euo pipefail

commit="${1:-${GITHUB_SHA:?GITHUB_SHA is not set}}"
repo="${GITHUB_REPOSITORY:-wondermoney/wondermoney}"
semver='[0-9]+\.[0-9]+\.[0-9]+'

tag="$(git tag --points-at "$commit" | grep -E "^v${semver}$" | sort -V | tail -n 1 || true)"
if [ -n "$tag" ]; then
  echo "${tag#v}"
  exit 0
fi

commit="$(git rev-parse "$commit")"
if body="$(gh api "repos/$repo/commits/$commit/pulls" \
  --jq ".[] | select(.base.ref == \"main\" and .merge_commit_sha == \"$commit\") | .body // \"\"")"; then
  prepared="$(tr -d '\r' <<<"$body" | sed -nE "s/^## Prepared release v(${semver})[[:space:]]*$/\1/p" | sed -n 1p)"
  if [ -n "$prepared" ]; then
    echo "$prepared"
    exit 0
  fi
else
  echo "::warning::Could not read the release pull request of ${commit:0:9}." >&2
fi

last="$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$commit" 2>/dev/null || true)"
if [[ "$last" =~ ^v${semver}$ ]]; then
  echo "${last#v}+$(git rev-list --count "$last..$commit")"
else
  echo "::warning::No release version found for ${commit:0:9}; the build will report \"dev\"." >&2
  echo
fi
