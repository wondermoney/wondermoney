# Marketing-site container

Build from the repository root with apps/landing/Dockerfile. The default build
uses committed daily snapshots and sends no IndexNow notifications. A production
build sets the LANDING_DAILY_SNAPSHOTS build argument to 1; each source still keeps
its validated committed fallback when a fetch fails.

The image uses Node 26 and the frozen pnpm lockfile. ASTRO_ADAPTER=node selects the
standalone Node adapter only in this build. Vercel builds keep their adapter and
output. nginx serves port 8080, proxies to the loopback Node server, and retains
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
Image builds do not notify search engines. For an approved production image,
run scripts/indexnow-submit.mjs with INDEXNOW_SUBMIT=1 before replacing the old
deployment, while its sitemap is still available for comparison.

## Daily refresh and deployment

The Landing container image workflow validates pull requests. Main builds refresh
daily data and publish a unique tag containing the source commit, run ID and
attempt, plus a moving main tag. Daily data can change without a new source commit,
so a source-SHA tag alone would not identify an immutable build.

The daily job runs at 05:23 UTC only when the repository variable
LANDING_DEPLOY_PROVIDER is coolify. That same setting stops the prior Vercel
deploy-hook job. Configure the production registry pull and deployment mechanism
and test a refresh before changing this variable or moving DNS. Publishing an
image alone does not update the running site.

Scheduled runs explicitly check out main, even when the repository's default
branch is develop. Their image tags identify that checked-out production commit.
Until main includes the container, LANDING_CONTAINER_FALLBACK_REF may pin an
approved full container-source commit. The schedule automatically follows main
once its Dockerfile is released. Manual runs can refresh daily data and explicitly
promote a verified candidate; ordinary candidate runs publish only their unique
build tag. Publication tags the exact smoke-tested image without rebuilding it.

Station names are retained only in disposable deployment builders: VERCEL=1, or
LANDING_EPHEMERAL_BUILD=1 set inside this Dockerfile. Local refreshes stay redacted
and the existing committed-snapshot tests remain in force.

Before moving the hostname, verify all six locales, canonical redirects and query
strings, static and social images, Markdown/LLM output, solar response/error/cache
behavior, calculator hydration and navigation. Keep the prior image and Vercel
deployment available for rollback.
