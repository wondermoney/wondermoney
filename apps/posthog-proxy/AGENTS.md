# PostHog proxy

A reverse proxy to PostHog's EU cloud, served at `https://e.wonder.money` as a Caddy container
(`apps/posthog-proxy`). The website, the docs, the hosted web app and the mobile app send their
analytics here instead of to `eu.posthog.com`, so blockers that match posthog.com do not drop
them.

- The subdomain must point at our hosting provider, never at PostHog: blockers
  that follow CNAME chains (uBlock Origin on Firefox, AdGuard DNS, NextDNS) catch a CNAME to
  `*.posthog.com`, which is why PostHog's managed proxy is not used.
- `Caddyfile` and `Dockerfile` supply the container deployment on port `8080`: assets
  (`/static`, `/array`) to `eu-assets.i.posthog.com`, everything else to `eu.i.posthog.com`,
  in that order. `/healthz` is a local container health check; `/robots.txt` disallows crawling.
- PostHog's SDKs post to `/e/`, `/flags/` and `/batch/`. No trailing-slash redirect is applied
  because a redirect would break those posts.
- The PostHog proxy image workflow builds pull requests and publishes a GHCR image on `main`.
- Self-hosted instances never use it: the web app picks it only when served from wonder.money
  (`apps/web/lib/analytics/posthog-host.ts`).
- The host is repeated in `apps/landing/src/lib/posthog.ts`, `apps/docs/lib/analytics.ts`,
  `apps/web/lib/analytics/posthog-host.ts` and `apps/mobile/src/lib/telemetry/analytics.ts`;
  change them together.
