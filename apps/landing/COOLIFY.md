# Marketing-site container

Build from the repository root with apps/landing/Dockerfile. The default build
uses committed daily snapshots and sends no IndexNow notifications. A production
build sets the LANDING_DAILY_SNAPSHOTS build argument to 1; each source still keeps
its validated committed fallback when a fetch fails. `PUBLIC_VERCEL_ENV` sets the
`environment` tag on analytics events: `production` by default, and the workflow passes
`preview` (reported as `staging`) for any build that is neither from main nor promoted.
`PUBLIC_APP_STORE_PROVIDER_TOKEN` turns on the App Store campaign links (`src/lib/storeLinks.ts`):
the workflow passes the repository variable `APP_STORE_PROVIDER_TOKEN`, the digits after `pt=` in a
campaign link generated in App Store Connect. Without it the App Store links are plain.

The image uses Node 26 and the frozen pnpm lockfile. ASTRO_ADAPTER=node selects the
standalone Node adapter only in this build. nginx serves port 8080, proxies to the loopback Node server, and retains
the existing host-scoped redirects, legacy slugs, Markdown content type and
canonical headers. Redirects preserve the original query string.

The runtime is packaged with file tracing against the actual hoisted build. Image
construction starts that packaged server and checks its health as the unprivileged
user. The container workflow then tests all redirects, Markdown headers, cached
responses, delayed concurrent misses, no-store responses, method isolation and
process failure before publishing.

Use a Coolify Docker Image application, port 8080, with GET /api/healthz on host
127.0.0.1 expecting 200. Both processes run as node under tini. If either exits,
the entrypoint terminates its sibling so Coolify can restart the container.

The solar endpoint keeps its existing cache-control contract. nginx caches only
cacheable responses, respects no-store errors, coalesces concurrent misses, and
bounds its local cache to 128 MB. Neither access nor upstream-error logs record
location queries. A deployment starts with an empty cache.

Set INDEXNOW_KEY at runtime to preserve the existing public verification route.
Image builds do not notify search engines. The workflow's deploy job submits the
pages a deployment changed, once it is live (packages/indexnow/deploy.ts).

## Daily refresh and deployment

The Landing container image workflow validates pull requests. Main builds refresh
daily data and publish a unique tag containing the source commit, run ID and
attempt, plus a moving main tag. Daily data can change without a new source commit,
so a source-SHA tag alone would not identify an immutable build.

On `main`, the workflow's deploy job then points the Coolify application at that build's
unique tag and waits for the deployment to finish (`.github/scripts/coolify-deploy.sh`, as
the API does). It uses the production environment's `DEPLOY_API_BASE` and `COOLIFY_TOKEN`,
and is skipped until the repository variable `COOLIFY_PRD_LANDING_UUID` holds the application's UUID.

The daily schedule (05:23 UTC) runs on the default branch, develop, which the production
environment does not accept, so it only starts this workflow again on main. That run
refreshes the daily data and deploys like any other main build.

Manual runs can refresh daily data and explicitly promote a verified candidate to the
moving main tag; ordinary candidate runs publish only their unique build tag, and only runs
on main deploy. Publication tags the exact smoke-tested image without rebuilding it.

Station names are retained only in disposable deployment builders:
LANDING_EPHEMERAL_BUILD=1, set inside this Dockerfile. Local refreshes stay redacted
and the existing committed-snapshot tests remain in force.

Before moving the hostname, verify all six locales, canonical redirects and query
strings, static and social images, Markdown/LLM output, solar response/error/cache
behavior, calculator hydration and navigation. Keep the prior image
available for rollback.
