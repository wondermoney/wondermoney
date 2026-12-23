# Docs container deployment

Build from the repository root:

```sh
docker build --platform linux/amd64 -f apps/docs/Dockerfile -t wondermoney-docs:local .
docker run --rm -p 127.0.0.1:3000:3000 wondermoney-docs:local
```

The image uses the committed pnpm lockfile and Node 26, includes the standalone
Next.js server, static assets and public files, and runs as `node` on port `3000`.
Configure a Coolify Docker Image application with a health check at
`http://127.0.0.1:3000/en`, expecting `200`.

`NEXT_OUTPUT=standalone` is scoped to the container build; Vercel keeps its default
output. The API, database and other sites are outside this image's build context.

Build arguments `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_VERCEL_ENV` and
`BING_SITE_VERIFICATION` configure the public canonical origin, analytics environment
and optional public Bing verification tag. Defaults target the production docs site;
set `NEXT_PUBLIC_VERCEL_ENV=preview` for a dedicated preview image. These values
are compiled into the image and require rebuilding when changed.

Provide `INDEXNOW_KEY` through the application's runtime environment to retain
`/indexnow-key.txt`. Image builds never submit IndexNow notifications: the image may
only be under review. Run `scripts/indexnow-submit.mjs` from a matching built source
checkout with `INDEXNOW_SUBMIT=1` after a production deployment serves that key.

On `main`, the Docs container image workflow's deploy job points the Coolify application at that build's
unique tag and waits for the deployment to finish (`.github/scripts/coolify-deploy.sh`, as
the API does). It uses the production environment's `DEPLOY_API_BASE` and `COOLIFY_TOKEN`,
and is skipped until the repository variable `COOLIFY_PRD_DOCS_UUID` holds the application's UUID.

Before a hostname cutover, check all three locales, search, Markdown suffix and
Accept-header negotiation, LLM output, legal redirects, social images, sitemap,
static assets and image optimization. Keep the prior image and Vercel deployment
available for rollback.
