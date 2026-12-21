# PostHog proxy

A reverse proxy to PostHog's EU cloud, served at `https://e.wonder.money` by its own Vercel
project (root directory `apps/posthog-proxy`). The website, the docs, the hosted web app and the
mobile app send their analytics here instead of to `eu.posthog.com`, so blockers that match
posthog.com do not drop them. It follows PostHog's proxy guide
(https://posthog.com/docs/advanced/proxy/vercel).

- The subdomain must point at our hosting provider, never at PostHog: blockers
  that follow CNAME chains (uBlock Origin on Firefox, AdGuard DNS, NextDNS) catch a CNAME to
  `*.posthog.com`, which is why PostHog's managed proxy is not used.
- `vercel.json` supplies the Vercel routes. `Caddyfile` and `Dockerfile` supply the equivalent
  container deployment on port `8080`: assets (`/static`, `/array`) to
  `eu-assets.i.posthog.com`, everything else to `eu.i.posthog.com`, in that order.
  `/healthz` is a local container health check; `robots.txt` disallows crawling.
  `public/` holds the Vercel deployment's `robots.txt`.
- PostHog's SDKs post to `/e/`, `/flags/` and `/batch/`. The sources are regexes (`/(.*)`) because
  Vercel's `/:path*` does not match a path ending in `/` (it answered 404), and there is no
  trailing-slash setting because a redirect would break those posts.
- Preview deployments are off in the Vercel project: it deploys only `main` to production, so
  pull requests get no check from it. A change to `vercel.json` is tested with `curl` against
  `e.wonder.money` after the release.
- Self-hosted instances never use it: the web app picks it only when served from wonder.money
  (`apps/web/lib/analytics/posthog-host.ts`).
- The host is repeated in `apps/landing/src/lib/posthog.ts`, `apps/docs/lib/analytics.ts`,
  `apps/web/lib/analytics/posthog-host.ts` and `apps/mobile/src/lib/telemetry/analytics.ts`;
  change them together.
