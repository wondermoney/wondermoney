FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base
RUN apk add --no-cache nginx tini \
    && mkdir -p /tmp/nginx/client /tmp/nginx/proxy /tmp/nginx/solar \
    && mkdir -p /var/lib/nginx \
    && chown -R node:node /tmp/nginx /var/lib/nginx

FROM base AS builder
WORKDIR /repo
RUN npm install -g corepack@0.36.0 && corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY apps/landing/package.json apps/landing/
COPY packages/shared/package.json packages/shared/
COPY packages/indexnow/package.json packages/indexnow/
RUN --mount=type=cache,id=pnpm-landing,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @wondermoney/landing...
COPY apps/landing apps/landing
COPY packages/shared packages/shared
COPY packages/indexnow packages/indexnow
ARG LANDING_DAILY_SNAPSHOTS=0
# The `environment` tag on the site's analytics events: `preview` builds report as staging.
ARG PUBLIC_VERCEL_ENV=production
# App Store Connect's provider token: set, the App Store links carry a campaign tag. Public.
ARG PUBLIC_APP_STORE_PROVIDER_TOKEN=
ENV INDEXNOW_SUBMIT=0 \
    PUBLIC_VERCEL_ENV=$PUBLIC_VERCEL_ENV \
    PUBLIC_APP_STORE_PROVIDER_TOKEN=$PUBLIC_APP_STORE_PROVIDER_TOKEN \
    LANDING_EPHEMERAL_BUILD=1 \
    LANDING_DAILY_SNAPSHOTS=$LANDING_DAILY_SNAPSHOTS
RUN --mount=type=cache,id=pnpm-landing,target=/root/.local/share/pnpm/store \
    # Atomic snapshot directory swaps need an upper-layer directory on overlayfs.
    cp -a apps/landing/src/lib/calculators/data/fuelStations /tmp/landing-fuel-stations \
    && rm -rf apps/landing/src/lib/calculators/data/fuelStations \
    && mv /tmp/landing-fuel-stations apps/landing/src/lib/calculators/data/fuelStations \
    && pnpm --filter @wondermoney/landing build \
    && node apps/landing/scripts/package-server.mjs /out
RUN nginx -t -c /repo/apps/landing/dist/server/nginx.conf

FROM base AS runner
WORKDIR /app/apps/landing
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /out/ /app/
COPY --from=builder --chown=node:node /repo/apps/landing/dist ./dist
COPY --chown=node:node apps/landing/docker/supervisor.mjs /usr/local/lib/landing-supervisor.mjs
COPY --chown=node:node apps/landing/docker/verify-runtime.mjs /usr/local/lib/landing-verify-runtime.mjs
USER node
RUN nginx -e /dev/null -t -c /app/apps/landing/dist/server/nginx.conf \
    && node /usr/local/lib/landing-verify-runtime.mjs
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:8080/api/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--", "node", "--max-old-space-size=32", "/usr/local/lib/landing-supervisor.mjs"]
