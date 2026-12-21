# PostHog EU proxy

This service forwards the site's analytics traffic to PostHog EU. The Vercel deployment
uses `vercel.json`; the container deployment uses the equivalent `Caddyfile`.

| Request path | Destination |
|---|---|
| `/static/*`, `/array/*` | `https://eu-assets.i.posthog.com`, preserving the path and query |
| Other paths | `https://eu.i.posthog.com`, preserving the method, body, path and query |
| `/healthz` | Local `200` health response |
| `/robots.txt` | Local crawler exclusion |

No trailing-slash redirect is applied to event or feature-flag requests. The upstream
Host header matches the selected PostHog service, and HTTPS is used to reach it. The
container runs as UID `1000`, listens on `8080`, and leaves TLS termination to the hosting
proxy. It needs no PostHog secret or client key of its own.

Build from the repository root:

```sh
docker build -f apps/posthog-proxy/Dockerfile -t posthog-proxy:local .
docker run --rm -p 127.0.0.1:8080:8080 posthog-proxy:local
```

Configure the deployment's health check as `GET http://127.0.0.1:8080/healthz`. The root
path is forwarded to PostHog and is not the container health check. `X-Robots-Tag` excludes
the service from indexing; request access logging is not enabled.

The PostHog proxy image workflow builds pull requests and publishes a GHCR image on
`main` or manual dispatch, tagged with the full source commit SHA. Image publication
does not deploy the service; configure registry access and select the verified image
tag in the deployment platform.

Before moving an existing analytics hostname, check an SDK asset request and an invalid
feature-flag request through a separate preview hostname. The latter must reach PostHog
without an HTTP redirect. Preserve the existing hostname at cutover so web and mobile
clients continue using it, and keep the previous deployment available for rollback.
