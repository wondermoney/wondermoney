# Self-hosting WonderMoney

Run your own WonderMoney with Docker Compose: Postgres, the API, its background worker and the
web app. Nothing else is required. AI, market data, file storage and outgoing email are
optional and switched on in `.env`; features whose integration is not configured are hidden.

## Install

Requirements: Docker with the Compose plugin, `openssl`, and about 2 GB of RAM. The installer
checks for them and stops with instructions if one is missing; it never installs Docker itself.

```sh
curl -fsSLO https://github.com/wondermoney/wondermoney/releases/latest/download/install.sh
curl -fsSLO https://github.com/wondermoney/wondermoney/releases/latest/download/install.sh.sha256
sha256sum -c install.sh.sha256
sh install.sh
```

It downloads `docker-compose.yml`, `.env.example`, `generate-env.sh` and `backup/backup.sh` from
the release tag (not from `main`), writes `.env` with fresh secrets, pins `WM_VERSION` to that release, starts the
stack and waits up to three minutes for the API. It asks for the web app and the API address;
`--yes` takes the defaults, `http://localhost:3000` and `http://localhost:3001`.

| Flag | What it does |
|---|---|
| `--version 1.46.0` | Install a specific release instead of the latest |
| `--dir /srv/wondermoney` | Where to install (default `./wondermoney`) |
| `--yes` | No questions: default addresses, and upgrade an existing install |
| `--app-url`, `--api-url` | The addresses the web app and the API are served at |

Re-running it on an existing install never rewrites `.env`: it offers to upgrade to the latest
release, and only the `WM_VERSION` line changes when it does. With `--yes` it upgrades without
asking.

On macOS, `shasum -a 256 -c install.sh.sha256` checks the download instead of `sha256sum`.

### Read it first

The installer is a short POSIX `sh` script. Download it, read it, then run it:

```sh
curl -fsSLO https://github.com/wondermoney/wondermoney/releases/latest/download/install.sh
less install.sh
sh install.sh
```

Or do the same steps by hand, from the release tag:

```sh
# v1.46.0 here: the release you want
git clone --depth 1 --branch v1.46.0 https://github.com/wondermoney/wondermoney.git
cd wondermoney/apps/api/deploy/selfhost
./generate-env.sh        # writes .env with fresh secrets (refuses to overwrite an existing one)
docker compose up -d
```

Open http://localhost:3000 and finish setup: a new server opens on its setup page, and the first
account you create there is the instance admin (it owns the server, invites others and opens the
admin pages). With `OIDC_ADMIN_GROUPS` set, the identity provider's groups decide admin instead.
Afterwards `SIGNUP_MODE` in `.env` decides who else can sign up (`open`, `invite` or `closed`).

**Finish setup before the server is reachable from the internet.** Until the first account exists,
whoever opens the app first becomes its admin.

On first start the API creates the database schema and loads the reference data (currencies,
categories, the asset catalog). This takes a minute or two; `docker compose logs -f api` shows
progress.

### Without an email provider

Until you configure SMTP or Resend, emails are not sent: they are written to the API log,
links included. To reset a password or accept an invite:

```sh
docker compose logs api | grep "Email not sent"
```

## Configure

Everything lives in `.env`; it is commented section by section. After editing it, run
`docker compose up -d` again (this recreates whatever changed).

| You want | Set |
|---|---|
| Email | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` (or `RESEND_API_KEY`) |
| CSV imports and receipt copies | an S3-compatible bucket, or the bundled store: `COMPOSE_PROFILES=storage` plus the values in `.env`'s file storage section |
| Receipt scanning, smart categorisation, CSV column mapping, the assistant | `AI_BASE_URL`, `AI_MODEL` (any OpenAI-compatible endpoint, including Ollama), or `AI_PROVIDER=anthropic` with `ANTHROPIC_API_KEY` and `AI_MODEL`, or Azure OpenAI with the `AZURE_OPENAI_*` settings (see `.env`) |
| Ticker search and live prices | `EODHD_API_KEY`, or the free Stooq and CoinGecko providers for prices through `MARKET_DATA_PROVIDERS` |
| Company financials and earnings | Yahoo Finance by default. Set `MARKET_DATA_PROVIDERS=eodhd` to disable it. Yahoo requires permission for automated access and restricts redistribution. |
| Crypto wallets valued from public addresses | `CRYPTO_BTC_EXPLORER_URL` (a mempool or Esplora API), `CRYPTO_ETH_EXPLORER_URL` (a Blockscout instance), and crypto prices through `MARKET_DATA_PROVIDERS` |
| A contact form and a support address in the app | `SUPPORT_EMAIL` (and optionally reCAPTCHA keys) |
| The in-app "Share Feedback" form, emailed to you | `SUPPORT_EMAIL` plus email (SMTP or Resend) |
| "Continue with Google" | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_NATIVE_AUDIENCE` for the iOS and Android app |
| Sign in with Apple in the iOS app | `APPLE_NATIVE_AUDIENCE`: the app's bundle ID (`money.wonder.app` for the published app). The web app has no Apple button |
| "Sign in with <name>" through your own identity provider (OIDC) | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` (see the single sign-on guide) |
| Bank sync | nothing on the server: each user adds their own Enable Banking key in Settings. Or your own Enable Banking application for your household: `ENABLE_BANKING_APP_ID` and `ENABLE_BANKING_PRIVATE_KEY_FILE` (see `.env`) |
| Bank sync with US and Canadian banks (SimpleFIN, off by default) | `BANK_PROVIDERS=enable_banking,simplefin` (see the SimpleFIN guide) |
| Analytics for your own instance (off by default) | `NEXT_PUBLIC_GTM_ID`, `NEXT_PUBLIC_POSTHOG_KEY`, or `ANALYTICS_OUTBOX_MODE=live` with `POSTHOG_API_KEY` |

To read outgoing mail without a real provider, add `mail` to `COMPOSE_PROFILES` and set
`SMTP_HOST=mailpit`, `SMTP_PORT=1025`; mail appears at http://localhost:8025.

`COMPOSE_PROFILES` (e.g. `proxy,storage,mail`) switches on the optional services for every
`docker compose` command, so `up`, `pull` and `down` all include them.

### What your instance sends

Nothing leaves your server for the WonderMoney project. Without configuration, the only
outside calls are the worker's daily download of euro exchange rates from the European Central
Bank and, for the people who turn a push category on in the mobile app, push notifications
through the Expo push service. Everything else is switched on by its setting: email (SMTP or Resend), AI (`AI_BASE_URL` or
`ANTHROPIC_API_KEY`), market data (EODHD, or Stooq and CoinGecko once listed in `MARKET_DATA_PROVIDERS`), crypto wallet explorers (`CRYPTO_BTC_EXPLORER_URL`,
`CRYPTO_ETH_EXPLORER_URL`), merchant logos (`MERCHANT_LOGO_URL_TEMPLATE`), file storage (S3), off-site backups
(`BACKUP_DESTINATION`), error tracking (`SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`), analytics
(above), Google sign-in, single sign-on (`OIDC_ISSUER`), reCAPTCHA, and bank sync (Enable Banking, once a user adds their key or
you set `ENABLE_BANKING_APP_ID`; SimpleFIN, once you list it in `BANK_PROVIDERS` and a user
connects with a setup token). The docs site's self-hosting guide lists each one.

### The mobile app

The WonderMoney app for iOS and Android works with your server: on the sign-in screen, tap
**Use a different server** and enter your server's address, the `API_URL` from your `.env`. With
one hostname that is the same address as the web app, e.g. `money.example.com`. It must be
reachable from the phone, over HTTPS in practice.

## HTTPS

One hostname is enough. The bundled proxy (the `proxy` profile) serves the web app and the API
on the same address: `/v1/*`, `/api/auth/*`, `/.well-known/oauth-*` (the MCP server's OAuth
discovery documents) and `/.well-known/openai-apps-challenge` (OpenAI's domain check, see
`OPENAI_APPS_CHALLENGE`) go to the API, everything else to the web app. It
is [Caddy](https://caddyserver.com), so it fetches and renews the certificate itself.

In `.env`:

```
APP_URL=https://money.example.com
API_URL=https://money.example.com
COMPOSE_PROFILES=proxy
TRUST_PROXY=1
BIND_ADDRESS=127.0.0.1
```

Then `docker compose up -d`, point the hostname's DNS at this machine, and open
https://money.example.com. Ports 80 and 443 must be reachable from the internet: Caddy answers
the certificate challenge on 80. `PROXY_HTTP_PORT` and `PROXY_HTTPS_PORT` change the published
ports.

`BIND_ADDRESS=127.0.0.1` keeps the plain-HTTP ports (the web app, the API, and the optional
storage and Mailpit) on this machine, so only the proxy is reachable from outside.

No cookie domain is needed: the session cookie belongs to the one hostname, so
`AUTH_COOKIE_DOMAIN` and `NEXT_PUBLIC_AUTH_COOKIE_DOMAIN` stay empty. If they are set, the API
ignores them.

To try the proxy locally, set `APP_URL=http://localhost` and `API_URL=http://localhost`. It then
serves plain HTTP on port 80, with no certificate.

### Another reverse proxy

Any other reverse proxy works: give it one hostname and route the same path prefixes to the
API. With Caddy on the host:

```
money.example.com {
  handle /v1/* {
    reverse_proxy localhost:3001
  }
  handle /api/auth/* {
    reverse_proxy localhost:3001
  }
  handle /.well-known/oauth-* {
    reverse_proxy localhost:3001
  }
  handle /.well-known/openai-apps-challenge {
    reverse_proxy localhost:3001
  }
  handle {
    reverse_proxy localhost:3000
  }
}
```

### Two hostnames

A hostname for each still works. Give the web app and the API their own name:

```
money.example.com {
  reverse_proxy localhost:3000
}

api.money.example.com {
  reverse_proxy localhost:3001
}
```

Then in `.env`:

```
APP_URL=https://money.example.com
API_URL=https://api.money.example.com
AUTH_COOKIE_DOMAIN=.example.com
NEXT_PUBLIC_AUTH_COOKIE_DOMAIN=.example.com
TRUST_PROXY=1
```

The cookie domain lets the web app read the sign-in session the API sets, because they are on
different subdomains. The bundled `proxy` profile serves one hostname only; leave it off.

`TRUST_PROXY` is how many proxies sit in front of the API: `1` for one reverse proxy (the
bundled `proxy` profile, Caddy, nginx, Traefik, a Cloudflare Tunnel), `2` with Cloudflare's proxy
in front of yours, or a comma-separated list of the proxies' addresses. The API uses it to tell
visitors apart for its sign-in limits. Leave it empty when browsers reach the API port directly;
set to anything else there, it would let a visitor fake their address in `X-Forwarded-For`.

## Upgrade

```sh
docker compose pull
docker compose up -d
```

`./install.sh --dir .` does the same for the latest release and pins `WM_VERSION` to it; the
installer leaves that release's `install.sh` in the directory. The API applies any new database migrations
when it starts. To stay on a release, set `WM_VERSION` (e.g. `WM_VERSION=1.4`) instead of
`latest`. To pull the images from a mirror or a registry holding your own builds, set
`WM_IMAGE_REGISTRY` (`ghcr.io/wondermoney` when empty).

### Postgres 16 and 18

Existing installs keep Postgres 16, which is supported until November 2028. Moving to Postgres 18
is optional. `docker-compose.yml` runs 16 unless `.env` selects 18 with these two lines:

```sh
POSTGRES_IMAGE_TAG=18-alpine
POSTGRES_DATA_PATH=/var/lib/postgresql
```

New installs get both lines from `.env.example`, so they start on 18. An update never adds them to
an existing `.env`, because Postgres 18 can't open a database that 16 created: set them only when
you move the data, as below. An install that already runs 18 from the development branch needs
both lines too. The installer checks that `.env` and the database agree, and stops before it
changes anything when they don't.

### Move to Postgres 18

Update first, as usual (it stays on 16), then:

```sh
# 1. Stop the app (the database keeps running), dump the database, and check the dump
docker compose stop web worker api
docker compose exec -T postgres pg_dump -U wondermoney -Fc wondermoney > wondermoney-pg16.dump
docker compose exec -T postgres pg_restore -f /dev/null < wondermoney-pg16.dump && echo "dump ok" || echo "DUMP FAILED: stop here"
```

Go on only if it printed `dump ok`:

```sh
# 2. Stop everything and remove the old database volume: its name ends in _postgres-data
docker compose down
docker volume ls --filter name=postgres-data
docker volume rm <name>_postgres-data

# 3. Select Postgres 18 in .env
printf '\nPOSTGRES_IMAGE_TAG=18-alpine\nPOSTGRES_DATA_PATH=/var/lib/postgresql\n' >> .env

# 4. Start the new database, load the dump, then start the rest
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U wondermoney -d wondermoney --no-owner --exit-on-error < wondermoney-pg16.dump
docker compose up -d
```

Use your own `POSTGRES_USER` and `POSTGRES_DB` if you changed them in `.env`. Stopping the app
first keeps anything from being written after the dump, and the check reads the whole dump back.
Step 2 deletes the old volume for good, so keep the dump until the app shows your data. With the
`backup` profile, `docker compose run --rm backup now` in place of the dump and check lines (it
checks its own dump, and doesn't start the app again) and `docker compose run --rm backup restore
latest --yes` in place of the `pg_restore` line do the same, files included.

### The database doesn't start after changing versions

If the postgres container stops with an error about data from another version (`docker compose
logs postgres`), `.env` and the database volume disagree. The data is untouched. Running the
installer again says which case it is:

- `.env` has the two lines, and the volume still holds the Postgres 16 database: remove them, run
  `docker compose up -d`, and the install is back on 16. Then move the data as above.
- The volume holds a Postgres 18 database, and `.env` doesn't have the lines: add them, and run
  `docker compose up -d`.

## Monitor

`GET /v1/health` answers 200 while the API process runs; the container health check uses it.
`GET /v1/health/ready` is for uptime monitors: it answers 200 when Postgres responds, no job has
waited too long to start (`HEALTH_MAX_JOB_AGE_MINUTES`, 60 by default) and the worker finished
its 5-minute heartbeat job in the last 15 minutes, and 503 with the failing check otherwise. It
also reports the server's `version` and `commit`.

With [Uptime Kuma](https://github.com/louislam/uptime-kuma), add an "HTTP(s) - Keyword"
monitor for `https://money.example.com/v1/health/ready` (your `APP_URL` followed by
`/v1/health/ready`) with the keyword `"status":"ok"` and a 60-second interval.
`docker compose ps` also shows the `worker` container as unhealthy when its job runner stops or
it loses Postgres.

## Back up

Everything that matters is the Postgres database, plus the `storage-data` volume if you use the
bundled store. Keep `.env` somewhere other than the server as well (a password manager is a good
place): `CREDENTIAL_ENCRYPTION_KEY_V1` is needed to read users' stored bank credentials, a restored
database is of little use without it, and the backups below never include it.

### Scheduled backups

Add `backup` to `COMPOSE_PROFILES` in `.env` (e.g. `COMPOSE_PROFILES=proxy,backup`) and run
`docker compose up -d`. Every day at 02:00 the `backup` service writes a folder to `./backups`:

```
backups/2026-11-12T020000Z/
  wondermoney.dump    pg_dump -Fc of the database
  storage.tar.gz      the storage-data volume (empty unless you use the bundled store)
  SHA256SUMS
```

Folders older than seven days are deleted after each successful backup. A backup is written to a
hidden `.tmp-` folder and renamed only once it is complete, so an interrupted run never leaves a
folder that looks finished; the next run removes what it left. The folders and files are readable
by root only.

| Setting | Default | |
|---|---|---|
| `BACKUP_DIR` | `./backups` | Where the folders go on this machine |
| `BACKUP_SCHEDULE` | `0 2 * * *` | A cron expression: minute, hour, day, month, weekday |
| `BACKUP_KEEP_DAYS` | `7` | Days to keep; `0` keeps every backup |
| `BACKUP_TZ` | `UTC` | Time zone of the schedules, e.g. `Europe/Lisbon` (folder names stay UTC) |

The same service runs one-off commands, with or without the profile:

```sh
docker compose run --rm backup now     # take a backup now
docker compose run --rm backup list    # the backups in BACKUP_DIR
docker compose logs backup             # what the scheduled runs did
```

A file stored in an outside S3 service (R2, B2, AWS) is not in these backups: use the provider's
own versioning or replication for the bucket.

### Off-site copies

A backup on the same disk does not survive the disk. The `backup-offsite` service copies the
finished backup folders to any [rclone](https://rclone.org/overview/) remote (S3, Backblaze B2,
SFTP, Google Drive and many more) every day at 02:30:

```sh
docker compose run --rm backup-offsite config    # set up a remote; saved in ./rclone/rclone.conf
```

Then in `.env`:

```
COMPOSE_PROFILES=backup,backup-offsite
BACKUP_DESTINATION=b2:my-bucket/wondermoney
```

and `docker compose up -d`. `docker compose run --rm backup-offsite now` copies at once, and
`list` shows what is at the destination. It copies (it never mirrors deletions), so a backup
deleted locally stays off-site until it is older than `BACKUP_OFFSITE_KEEP_DAYS` (30 by default,
`0` keeps everything); `BACKUP_OFFSITE_SCHEDULE` (`30 2 * * *`) sets when it runs. Only the
timestamped folders are copied: nothing else in `BACKUP_DIR`, and never `.env`, which the service
cannot see.

### Restore

Restore stops if the API, the worker or the bundled store is running, so stop them first:

```sh
docker compose stop proxy web worker api storage
docker compose run --rm backup restore 2026-11-12T020000Z    # or: restore latest
docker compose up -d
```

It checks the files against `SHA256SUMS`, asks to confirm (`--yes` skips the question), loads the
dump into a new database and swaps it in only once it loaded completely, then replaces the
contents of `storage-data` with `storage.tar.gz`. Restore with the same release or a newer one:
the API applies newer migrations on start, but cannot undo them.

To restore from the off-site copy, on a new server for example, fetch the folder into
`BACKUP_DIR` first (with `.env` and `./rclone/rclone.conf` back in place):

```sh
docker compose run --rm backup-offsite fetch latest    # or a folder name from `list`
```

Restoring replaces everything that is in the database now. If you might want it back, run
`docker compose run --rm backup now` first, and then restore the folder by name, not `latest`.

### By hand

Without the profile, `pg_dump` and `pg_restore` in the postgres container do the same for the
database:

```sh
# Back up
docker compose exec -T postgres pg_dump -U wondermoney -Fc wondermoney > wondermoney-$(date +%F).dump

# Restore: stop the app, recreate the database, load the dump, start again
docker compose stop proxy api worker web
docker compose exec -T postgres dropdb -U wondermoney wondermoney
docker compose exec -T postgres createdb -U wondermoney wondermoney
docker compose exec -T postgres pg_restore -U wondermoney -d wondermoney < wondermoney-2026-10-04.dump
docker compose up -d
```

Use your own `POSTGRES_USER`/`POSTGRES_DB` if you changed them.
