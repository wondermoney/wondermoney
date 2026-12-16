#!/usr/bin/env bash
# Vercel's "Ignored Build Step" (`ignoreCommand` in vercel.json) for the projects deployed by
# Vercel's Git integration: apps/docs, apps/landing and packages/react-email. Exit 0 skips the
# build; any other exit builds.
#
# Skips only when nothing under the given paths changed since the commit of the branch's last
# deployment ($VERCEL_GIT_PREVIOUS_SHA), so a release that brings several commits to main at once
# still builds for a change in any of them (HEAD^..HEAD saw only the last one). A branch with no
# deployment yet builds in production; a preview branch's first push compares with its parent
# commit, as before, rather than building every project for every new branch. Builds whenever the
# commits can't be fetched or compared.
#   bash ../../scripts/vercel-ignore-build.sh [--always-build-production] <path>...
#   (paths relative to the project's root)
#
# --always-build-production builds every production deployment. apps/landing passes it: its
# production site is rebuilt daily by a deploy hook (.github/workflows/landing-daily-deploy.yml) to
# fetch that day's data, and a hook rebuilds the commit main already has, which the comparison
# below would skip.
#
# The same three vercel.json files keep the rest of the build cheap, since Vercel bills every build
# minute at 4 vCPU, including the minutes spent saving the build cache:
# - `git.deploymentEnabled.develop: false`: nobody uses develop's previews; pull requests still
#   get one and main still deploys.
# - The install command installs only the project and its workspace dependencies, in pnpm's
#   isolated layout (the workspace's hoisted layout ignores --filter and installs the mobile app's
#   Expo and Skia binaries too). That cut node_modules, and so the saved build cache, from about
#   3.9 GB to 0.6-1.2 GB. The build command sets pnpm_config_verify_deps_before_run=false, or the
#   first `pnpm run` sees node_modules differ from the workspace's settings and reinstalls the
#   whole workspace hoisted. Docs runs `pnpm build` directly instead of Vercel's default
#   `turbo run build`: its one workspace dependency, packages/indexnow, is TypeScript source with
#   no build step (docs passes that path here too, so a change to it rebuilds the docs).
set -uo pipefail

if [ "${1:-}" = "--always-build-production" ]; then
  shift
  if [ "${VERCEL_ENV:-}" = production ]; then
    echo "Production deployment of a project that rebuilds daily: building."
    exit 1
  fi
fi
if [ "$#" -eq 0 ]; then
  echo "No paths given: building."
  exit 1
fi
previous="${VERCEL_GIT_PREVIOUS_SHA:-}"
if [ -z "$previous" ]; then
  if [ "${VERCEL_ENV:-}" = production ]; then
    echo "No previous production deployment: building."
    exit 1
  fi
  echo "No previous deployment on this branch: comparing with the parent commit."
  previous="HEAD^"
fi
# Vercel clones shallowly, so an older commit may be missing from the clone. Fetching it from the
# clone's `origin` failed in about half of the landing builds (each then built for nothing), so the
# public repository's URL is tried next; one commit is enough for the diff below.
fetch_previous() {
  local public_url=""
  if [ -n "${VERCEL_GIT_REPO_OWNER:-}" ] && [ -n "${VERCEL_GIT_REPO_SLUG:-}" ]; then
    public_url="https://github.com/${VERCEL_GIT_REPO_OWNER}/${VERCEL_GIT_REPO_SLUG}.git"
  fi
  local remote error
  for remote in origin $public_url; do
    if error=$(git fetch --quiet --depth=1 "$remote" "$previous" 2>&1); then
      return 0
    fi
    echo "Fetching ${previous} from ${remote} failed: ${error:0:300}"
  done
  return 1
}
if ! git cat-file -e "${previous}^{commit}" 2>/dev/null && ! fetch_previous; then
  echo "Can't fetch ${previous}, the last deployed commit: building."
  exit 1
fi
if git diff --quiet "$previous" HEAD -- "$@"; then
  echo "Nothing under $* changed since ${previous}: skipping the build."
  exit 0
fi
echo "Changes under $* since ${previous} (or they can't be compared): building."
exit 1
