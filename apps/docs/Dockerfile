# Build context: repository root. The matching Dockerfile.dockerignore scopes it.
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder
WORKDIR /repo
RUN npm install -g corepack@0.36.0 && corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY apps/docs/package.json apps/docs/
COPY packages/indexnow/package.json packages/indexnow/
# Install from manifests alone so content edits reuse the dependency layer; docs' postinstall
# (fumadocs-mdx) needs the MDX sources, so it runs after copying them below.
RUN --mount=type=cache,id=pnpm-docs,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @wondermoney/docs... \
    && pnpm rebuild --pending
COPY packages/indexnow packages/indexnow
COPY apps/docs apps/docs
RUN pnpm --filter @wondermoney/docs run postinstall
ARG NEXT_PUBLIC_SITE_URL=https://docs.wonder.money
ARG NEXT_PUBLIC_VERCEL_ENV=production
ARG BING_SITE_VERIFICATION=""
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT=standalone \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_VERCEL_ENV=$NEXT_PUBLIC_VERCEL_ENV \
    BING_SITE_VERIFICATION=$BING_SITE_VERIFICATION \
    INDEXNOW_SUBMIT=0
RUN pnpm --filter @wondermoney/docs build

FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /repo/apps/docs/.next/standalone ./
COPY --from=builder --chown=node:node /repo/apps/docs/.next/static ./apps/docs/.next/static
COPY --from=builder --chown=node:node /repo/apps/docs/public ./apps/docs/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/en').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "apps/docs/server.js"]
