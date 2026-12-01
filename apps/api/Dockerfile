# Base image pinned by digest for reproducible builds. Dependabot's `docker`
# ecosystem (.github/dependabot.yml) opens a monthly PR to bump it.
# node:26.13.0-alpine (Node 26 LTS) as of 2026-10-31.
#
# Build context is the monorepo root: `docker build -f apps/api/Dockerfile .`
#
# Stages, laid out so that a commit that changes only source rebuilds only the compile and
# the small layers after it:
#   manifests     the lockfile and the three package.json files
#   prod-deps     the API's production node_modules, from the manifests alone
#   pruner        node-prune over prod-deps
#   builder       dev dependencies, source and the compile
#   dist          the compiled API alone, for the Sentry source map upload
#   runtime-base  the image: pruned node_modules, then the builds; `api` and `worker` set CMD
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS manifests
WORKDIR /repo
# Node 25+ no longer bundles corepack, so install it (pinned) before enabling it; it then
# provides the pnpm version in the root package.json's packageManager field.
RUN npm install -g corepack@0.36.0 && corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .pnpmfile.cjs .npmrc* ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/react-email/package.json packages/react-email/

# Production dependencies only: `pnpm deploy` installs just the API's own production closure
# into a standalone directory, with the workspace packages copied in as regular packages. A
# filtered `pnpm install` can't do this under `nodeLinker: hoisted`: it installs every
# workspace project's dependencies, which put next, expo, react-native, fumadocs and the rest
# of web/docs/mobile into this image. .pnpmfile.cjs keeps the optional next/expo peers of
# better-auth out of that closure.
#
# It runs from the manifests alone, so this layer and the pruned copy below are reused until
# the lockfile or a manifest changes. The workspace packages arrive as their package.json
# only; the runtime stage adds their built `dist` from the builder.
#
# The pnpm store is a cache mount, so a local rebuild after a lockfile change downloads only
# what changed (CI runners start with it empty). `sharing=locked`: this stage and the builder
# can run at the same time, and one install at a time keeps the store consistent.
FROM manifests AS prod-deps
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store,sharing=locked \
  pnpm --filter @wondermoney/api deploy --prod --ignore-scripts /out

# The compile. Its output is plain JavaScript, so it runs on the build machine's platform: a
# multi-platform build from one machine compiles once, natively, instead of once per platform
# under emulation. publish-images.yml and the deploy workflows build each platform on a runner of
# its own anyway.
#
# Under `nodeLinker: hoisted` this filtered install still installs every workspace project's
# dependencies, several gigabytes. The deploy workflows keep it out of their layer cache
# (`mode=min`): reinstalling takes about 50 seconds on a runner, less than saving and
# restoring that layer through the GitHub Actions cache took.
#
# NOTE: no native build toolchain is installed here on purpose.
# This stage used to `apk add build-base g++ cairo-dev jpeg-dev pango-dev
# giflib-dev` "for canvas". There is no `canvas` package in the tree: `pdf-to-img`
# depends on `pdfjs-dist@6`, which uses `@napi-rs/canvas` — a *prebuilt* native
# binary that needs no cairo/pango headers and no compiler. The toolchain was a
# multi-minute apk install on every cache miss for nothing. If a dependency ever
# genuinely needs to compile against cairo, add it back with a comment naming it.
FROM --platform=$BUILDPLATFORM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS builder
WORKDIR /repo
RUN npm install -g corepack@0.36.0 && corepack enable
COPY --from=manifests /repo ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store,sharing=locked \
  pnpm install --frozen-lockfile --filter @wondermoney/api...

COPY apps/api apps/api
COPY packages/shared packages/shared
COPY packages/react-email packages/react-email

# Stamped into GITHUB_SHA (src/utils/constants.ts); it also marks the build as deployed
# for Sentry. Self-hosted builds can leave it unset.
ARG GIT_COMMIT_SHA=
RUN if [ -n "$GIT_COMMIT_SHA" ]; then \
      sed -i "s/##REPLACE_GITHUB_COMMIT_SHA_HERE##/${GIT_COMMIT_SHA}/" apps/api/src/utils/constants.ts; \
    fi
# Stamped into RELEASE_VERSION, reported by /v1/instance and /v1/health/ready. The release
# workflow passes the tag's version (1.2.0 for v1.2.0); unset, the build reports "dev".
ARG WM_VERSION=
RUN if [ -n "$WM_VERSION" ]; then \
      sed -i "s|##REPLACE_WM_VERSION_HERE##|${WM_VERSION}|" apps/api/src/utils/constants.ts; \
    fi

RUN pnpm --filter @wondermoney/shared --filter @wondermoney/react-email run build:lib \
  && pnpm --filter @wondermoney/api run build

# The compiled API alone (with its source maps and Sentry debug IDs), exported by the deploy
# workflows with `--target dist --output type=local,dest=apps/api/dist` to upload the source
# maps of exactly the files the image runs. Not part of any image.
FROM scratch AS dist
COPY --from=builder /repo/apps/api/dist /

# node-prune strips docs/tests/typings out of node_modules.
#
# This is a third-party Docker Hub image that is handed the entire production
# `node_modules` tree with read and write access, so it was pulled at `:latest`
# — meaning whoever controls that repo could silently alter what ships. It is now
# pinned by digest (softonic/node-prune:latest as of 2026-09-15); Dependabot's
# `docker` ecosystem will propose digest bumps that a human can review.
#
# Measured on 2026-09-15 with @sentry/cli, swagger-autogen and cross-env already
# out of the production closure: node_modules 497 MB -> 365 MB. That 132 MB is why
# the stage survives rather than being deleted outright. Note the image is
# amd64-only, which is fine on CI but warns on an arm64 laptop.
FROM softonic/node-prune:latest@sha256:468f604c94b81f07fc79e15fa7fdd22f0ac826b7f412708ac6c5b148f71f1df8 AS pruner

COPY --from=prod-deps /out/node_modules /home/node/app/node_modules

RUN node-prune /home/node/app/node_modules

# DB-IP's "IP to Country Lite" database (CC BY 4.0, https://db-ip.com; attribution in NOTICE, in
# the privacy policy and in DB-IP-ATTRIBUTION.txt beside the file), read offline at sign-up for
# the account's country (`src/services/analytics/signup-country.ts`). DB-IP publishes it monthly
# at https://download.db-ip.com/free/dbip-country-lite-YYYY-MM.mmdb.gz and keeps the current and
# the previous month.
#
# - Unset, DBIP_COUNTRY_LITE_MONTH is the build's current UTC month, falling back to the previous
#   one early in a month; set it, and DBIP_COUNTRY_LITE_SHA256 (the .gz file's digest), to pin one.
# - DBIP_CACHE_MONTH only invalidates this layer's cache: the deploy and release workflows pass
#   the current month (`date -u +%Y-%m`), so a cached build still takes a new file each month.
# - A failed download, a digest that differs or a file that is not a DB-IP country database is a
#   loud warning, and the image is built without it: sign-ups then record no country, and the API
#   says so when it starts. DBIP_REQUIRED=1 makes any of them fail the build instead.
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS geoip
ARG DBIP_COUNTRY_LITE_MONTH=
ARG DBIP_COUNTRY_LITE_SHA256=
ARG DBIP_CACHE_MONTH=
ARG DBIP_REQUIRED=
WORKDIR /work
RUN set -u; mkdir -p /geoip; \
    fail() { \
      echo "WARNING: $1. The image is built without the DB-IP country database: sign-ups record no country." >&2; \
      rm -f /geoip/*; \
      if [ "$DBIP_REQUIRED" = "1" ]; then echo "ERROR: DBIP_REQUIRED=1" >&2; exit 1; fi; \
      exit 0; \
    }; \
    fetch() { wget -q -T 60 -O dbip.mmdb.gz "https://download.db-ip.com/free/dbip-country-lite-$1.mmdb.gz"; }; \
    echo "DB-IP country database (cache month: ${DBIP_CACHE_MONTH:-none})"; \
    if [ -n "$DBIP_COUNTRY_LITE_MONTH" ]; then \
      month="$DBIP_COUNTRY_LITE_MONTH"; fetch "$month" || fail "the DB-IP country database for $month could not be downloaded"; \
    else \
      month="$(date -u +%Y-%m)"; \
      if ! fetch "$month"; then \
        y="$(date -u +%Y)"; m="$(date -u +%m | sed 's/^0//')"; \
        if [ "$m" -eq 1 ]; then y=$((y - 1)); m=12; else m=$((m - 1)); fi; \
        month="$(printf '%04d-%02d' "$y" "$m")"; \
        fetch "$month" || fail "the DB-IP country database for this month and for $month could not be downloaded"; \
      fi; \
    fi; \
    if [ -n "$DBIP_COUNTRY_LITE_SHA256" ]; then \
      echo "$DBIP_COUNTRY_LITE_SHA256  dbip.mmdb.gz" | sha256sum -c - || fail "the DB-IP country database for $month does not match DBIP_COUNTRY_LITE_SHA256"; \
    fi; \
    gunzip -c dbip.mmdb.gz > /geoip/dbip-country-lite.mmdb || fail "the DB-IP country database for $month is not a gzip file"; \
    size="$(wc -c < /geoip/dbip-country-lite.mmdb)"; \
    [ "$size" -gt 1000000 ] || fail "the DB-IP country database for $month is only $size bytes"; \
    node -e "const t = require('fs').readFileSync('/geoip/dbip-country-lite.mmdb').subarray(-4096).toString('latin1'); process.exit(t.includes('MaxMind.com') && t.includes('DBIP-Country-Lite') ? 0 : 1)" \
      || fail "the file downloaded for $month is not a DB-IP country database"; \
    printf '%s\n' \
      "dbip-country-lite.mmdb: DB-IP IP to Country Lite, $month." \
      "IP Geolocation by DB-IP (https://db-ip.com), licensed under the Creative Commons" \
      "Attribution 4.0 International License (https://creativecommons.org/licenses/by/4.0/)." \
      > /geoip/DB-IP-ATTRIBUTION.txt; \
    echo "DB-IP country database $month: $size bytes"

# Start production image build
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS runtime-base

# `curl` is for the container health check, not the app — and it is a cosmetic
# fix, not a correctness one. Coolify generates a `curl ... || wget ...` check on
# all four apps (prod/staging x api/worker, all `custom_healthcheck_found:
# false`). curl was absent from this image, so every attempt printed
# `/bin/sh: curl: not found` before falling through to busybox wget, which alpine
# does ship. The check worked: deploy logs show it correctly returning 1 while
# the app was still booting and 0 once it served.
#
# The error line was pure noise, but noise that reads exactly like a broken
# health check — it cost real time to rule out. Installing curl lets the first
# branch succeed and keeps deploy logs honest. If the ~1.5MB is ever worth
# reclaiming, dropping this and relying on wget is perfectly safe.
#
# Endpoints, for reference: the API serves /v1/health and the worker serves
# /health and /v1/health from `worker-health.ts`, both on the exposed port 3001.
#
# The cairo/jpeg/pango/giflib runtime libraries that used to be installed here
# were removed with the builder toolchain above — nothing in the tree links
# against them (see the builder-stage note).
RUN apk add --no-cache curl

WORKDIR /home/node/app

RUN mkdir -p /home/node/app \
  && chown -R node:node /home/node/app

USER node

# The deployed API: its package.json (ESM `type`, MikroORM CLI config), the pruned production
# node_modules, the workspace packages' builds and the API build. The path stays apps/api so
# the working directory is unchanged. What changes with source comes last.
COPY --from=prod-deps --chown=node:node /out/package.json ./apps/api/package.json
COPY --from=pruner --chown=node:node /home/node/app/node_modules ./apps/api/node_modules
# Monthly, so before the layers that change with every commit.
COPY --from=geoip --chown=node:node /geoip/ ./apps/api/geoip/
COPY --from=builder --chown=node:node /repo/packages/shared/dist ./apps/api/node_modules/@wondermoney/shared/dist
COPY --from=builder --chown=node:node /repo/packages/react-email/dist ./apps/api/node_modules/@wondermoney/react-email/dist
COPY --from=builder --chown=node:node /repo/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=node:node /repo/apps/api/src/generated ./apps/api/dist/generated
COPY --from=builder --chown=node:node /repo/apps/api/src/database/entity ./apps/api/dist/database/entity

WORKDIR /home/node/app/apps/api

# After the layers, so that staging, production and self-hosted images share all of them.
ARG APP_ENV=production
ARG DEPLOY_ENV=${APP_ENV}
ENV APP_ENV=${APP_ENV}
ENV DEPLOY_ENV=${DEPLOY_ENV}
# The country database from the `geoip` stage (`src/services/analytics/signup-country.ts`); when the
# build could not download it the path names nothing, and the API says so when it starts.
ENV GEOIP_COUNTRY_DB_PATH=/home/node/app/apps/api/geoip/dbip-country-lite.mmdb
# The app refuses to start without NODE_ENV and PORT; deployments may still override them.
ENV NODE_ENV=production
ENV PORT=3001
# libuv's thread pool runs DNS lookups beside file access, compression and password hashing
# (scrypt), four threads by default. The MCP OAuth metadata-document fetch keeps up to 16
# lookups of client-supplied host names outstanding, and a lookup a name server never answers
# holds its thread even after the request gives up, so the pool is sized to leave room for the
# rest. Deployments may still override it.
ENV UV_THREADPOOL_SIZE=24

EXPOSE 3001

# Coolify generates its own health check externally, so this is mostly for
# `docker run` / `docker compose` parity and to keep the health contract in the
# repo. `start-period` is generous because the api target runs migrations before
# it starts listening (see the api CMD below).
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS "http://localhost:${PORT:-3001}/v1/health" || exit 1

FROM runtime-base AS worker

CMD ["node", "dist/worker.js"]

FROM runtime-base AS api

CMD ["sh", "-c", "node dist/migrate.js && exec node dist/server.js"]
