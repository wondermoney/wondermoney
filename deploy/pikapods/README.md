# PikaPods listing preparation

WonderMoney does not currently have a PikaPods catalogue entry or a deploy link. PikaPods runs
apps from its catalogue; adding a button to this repository cannot create that entry.

PikaPods' [new-app guidance](https://help.pikapods.com/faq/apps) asks for suggestions through its
[feedback site](https://feedback.pikapods.com). A maintainer needs to submit the app and work
with PikaPods on packaging and testing. This file prepares the technical information for that
submission; it does not mean a submission has been sent or accepted.

## Application details

| Field | Value |
|---|---|
| Name | WonderMoney |
| Website | https://wonder.money |
| Source | https://github.com/wondermoney/wondermoney |
| License | AGPL-3.0; free, open source and self-hostable |
| Official image | `ghcr.io/wondermoney/wondermoney-aio:1.26.11` (amd64 and arm64) |
| HTTP port | `3000`; one hostname serves web, API, authentication and uploads |
| Persistent mount | `/config`: Postgres data, file storage and generated secrets |
| Required environment | `APP_URL`, the instance's exact external HTTPS address |
| Suggested environment | `SIGNUP_MODE=invite` |
| Healthcheck | `GET /v1/health` on port `3000` |
| First start | Allow up to 15 minutes for database creation, migrations and reference data |
| Memory to start with | About 2 GB; measure on the provider before publishing requirements |
| Shutdown grace period | At least 30 seconds; let the bundled Postgres shut down cleanly |

The image includes Postgres 16, SeaweedFS file storage, the API, background worker, web app
and Caddy. It needs no external database, storage bucket or paid integration for its core
features. Its entrypoint starts as root to initialise storage and permissions, then runs the
apps as an unprivileged user. See [`deploy/aio`](../aio/README.md) for runtime details.

## Validate with PikaPods before adding a button

- Confirm the image's initialisation, process supervision and volume ownership work in its
  runtime. Map the assigned HTTPS hostname into `APP_URL` before the first start.
- Keep scheduled jobs running when nobody is browsing; use one replica and persistent storage.
- Check first-account setup promptly: whoever creates the first account becomes the instance
  admin. `invite` allows that account and then restricts further sign-ups to invitations.
- Check sign-in, CSV imports, uploads, scheduled jobs and restarts, including preservation of
  generated secrets and uploaded files.
- Agree backup and restore handling for all of `/config`, including `secrets.env`; a database
  backup alone cannot restore encrypted bank credentials. Check consistent Postgres backups.
- Confirm upgrade handling for pinned image tags, migrations and security fixes.
- Once PikaPods has accepted and tested the app, add its actual catalogue deploy URL to the
  root README and the managed-hosting docs in en, pt and es.

The old [issue #128](https://github.com/wondermoney/wondermoney/issues/128) closed after shipping
Render support; it does not track an active PikaPods submission.
