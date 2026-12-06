# Railway

WonderMoney can run as one Railway service using the released [all-in-one image](../aio/README.md).
It includes Postgres 16, file storage, the API, worker and web app. A persistent volume holds
the database, files and generated secrets. No separate database or bucket is needed.

**There is no public WonderMoney Railway template yet.** The configuration below prepares
one; it is also enough to set up an instance manually. Do not add a README deploy button until
a template exists and a fresh deployment from its share URL has been checked.

## Create an instance

In a Railway project, add a service from this public Docker image:

```text
ghcr.io/wondermoney/wondermoney-aio:1.26.8
```

Configure the service before deploying:

| Setting | Value |
|---|---|
| Persistent volume mount path | `/config` |
| Public HTTP networking | Generate a Railway domain, target port `3000` |
| Replicas | `1`, in the same region as the volume |
| Healthcheck path | `/v1/health` |
| Healthcheck timeout | `900` seconds, to allow first-run migrations and reference data |
| Restart policy | Always |
| Serverless / sleeping | Off: the worker runs scheduled jobs even without web requests |
| Start command | Leave empty; use the image's entrypoint |

Add these service variables (the `${{...}}` value is Railway's variable reference syntax):

```dotenv
APP_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}
WM_PORT=3000
PORT=3000
SIGNUP_MODE=invite
RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30
RAILWAY_HEALTHCHECK_TIMEOUT_SEC=900
```

The image starts as root to initialise the mounted volume, then runs the apps as an
unprivileged user. Leave the image's user unchanged. Do not add a pre-deploy migration command:
Railway mounts volumes at runtime, and the entrypoint runs migrations before starting the API.

Allow about 2 GB of memory to start. Railway bills for compute, storage and network usage;
check [current pricing](https://railway.com/pricing) before deploying. Choose the region where
you want the database and uploaded files to live.

Once the service is healthy, open its generated HTTPS address immediately and create your
account: the first account becomes the instance admin. `SIGNUP_MODE=invite` lets that first
account sign up, then restricts further accounts to household invitations. The mobile app
connects to the same HTTPS address.

For a custom domain, add it to the service, complete Railway's DNS setup and replace `APP_URL`
with that exact HTTPS address. Choose it before creating passkeys, which belong to a hostname.

Optional email, AI, market data and bank integrations use the settings documented in
[Configure your instance](https://docs.wonder.money/en/docs/self-hosting/configure). Without
email settings, outgoing messages are written to the container logs. By default, the image
does not trust an external proxy's forwarded client addresses, so sign-in limits share the
proxy's address. Set `TRUSTED_PROXIES` only if you can identify and restrict the trusted proxy
addresses for your deployment.

## Create the reusable deploy template

1. In your Railway workspace's **Templates** page, choose **New Template**. Add the Docker
   image and the settings above. Alternatively, drag [`docker-compose.yml`](docker-compose.yml)
   into the template editor to import the service and volume, then review every setting above.
   Replace the imported `APP_URL` with `https://${{RAILWAY_PUBLIC_DOMAIN}}`; enable public HTTP
   networking and set its target port explicitly to `3000`.
2. Ensure the template includes the `/config` volume. Never deploy this image with ephemeral
   storage: recreating the container would lose its database and encryption keys.
3. Create the template and copy its share URL. Railway allows sharing without marketplace
   publication. A normal `railway.toml` file cannot create the service, volume or deploy link.
4. Deploy a **fresh** instance using the share URL. Check first-account setup, sign-in, a CSV
   import with file storage, a scheduled job and a redeploy that preserves the account and files.
   Check shutdown logs to confirm Postgres gets time to stop cleanly.
5. Add the actual share URL to the root README and the managed-hosting docs in en, pt and es,
   using [Railway's official button](https://docs.railway.com/templates/publish-and-share).
   Publish to the marketplace only after the deployment checks pass.

## Updates and backups

Pin the service and template to a released image tag. After the image has been published,
update `docker-compose.yml` and the template to the new version. Existing image-based installs
need their image tag updated and redeployed separately; publishing a template update does not
upgrade them. Read release notes and take a backup before updating.

Keep the `/config` volume attached to the same service when replacing the image. Never delete
or recreate it as an upgrade step. Back up the database, `/config/storage` and
`/config/secrets.env`; the database needs its original encryption key to read bank credentials.
Use a logical Postgres dump for a live database backup, or stop the container before copying
the entire volume. See [Railway's backup documentation](https://docs.railway.com/volumes/backups)
for the platform's snapshot options and retention.

References: [template creation](https://docs.railway.com/templates/create),
[Compose import](https://railway.com/changelog/2024-04-19-drag-and-drop-docker),
[volumes](https://docs.railway.com/volumes),
[provided variables](https://docs.railway.com/variables/reference).
