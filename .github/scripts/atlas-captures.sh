#!/usr/bin/env bash
# The published App Atlas captures: one file on the "atlas-captures" pre-release. It is replaced
# on every update, so screenshots never enter the Git history. Needs gh and atlas.
#
#   .github/scripts/atlas-captures.sh pull          # add the published captures to this computer
#   .github/scripts/atlas-captures.sh push <name>   # publish this computer's web captures (CI only)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
TAG=atlas-captures
REPO="${GITHUB_REPOSITORY:-wondermoney/wondermoney}"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# "<id> <name>" of each published file, newest first. Empty before the first publish. A failed
# request stops the script: treating it as empty would publish over captures it never read.
assets() {
  gh api --paginate "repos/$REPO/releases?per_page=100" \
    --jq ".[] | select(.tag_name == \"$TAG\") | .assets | sort_by(.created_at) | reverse[]
          | select(.state == \"uploaded\") | \"\(.id) \(.name)\""
}

case "${1:-}" in
  pull)
    list="$(assets)"
    if [ -z "$list" ]; then echo "No published captures yet." >&2; exit 0; fi
    read -r id _ <<<"$list"
    gh api -H 'Accept: application/octet-stream' "repos/$REPO/releases/assets/$id" > "$tmp/captures.tgz"
    atlas baseline --from "$tmp/captures.tgz" --json
    ;;
  push)
    [ "${GITHUB_ACTIONS:-}" = true ] || { echo "Only CI publishes: a local baseline can hold private captures." >&2; exit 1; }
    name="${2:?Name the file, for example web-123}"
    old="$(assets)"
    atlas baseline --export "$tmp/$name.tgz" --profile desktop,phone --json
    if ! gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
      gh release create "$TAG" -R "$REPO" --prerelease --latest=false --target develop \
        --title 'App Atlas captures' \
        --notes 'Latest screenshots of the web app, made by CI with synthetic data. Not a WonderMoney release. Updated by the Atlas captures workflow.'
    fi
    gh release upload "$TAG" "$tmp/$name.tgz" -R "$REPO"
    # Remove the previous files last, so there is always one to download.
    while read -r id _; do
      if [ -n "$id" ]; then gh api -X DELETE "repos/$REPO/releases/assets/$id"; fi
    done <<<"$old"
    ;;
  *)
    echo "Usage: $0 pull | push <name>" >&2
    exit 1
    ;;
esac
