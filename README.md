# WonderMoney

Free, open-source personal finance you can run yourself. Accounts and transactions, bank
sync, budgets, goals, loans, households and investment portfolios, on the web and on iOS
and Android.

- **Use it:** the hosted instance at [wonder.money](https://wonder.money) is free.
- **Try the demo:** look around a sample household without an account. Open the
  [hosted sign-in page](https://app.wonder.money/auth/login) and choose **Try the demo**; the
  demo is shared, read-only and resets every day.
- **Run your own:** choose an [installation option](#install-your-own-instance) below.
  The mobile app connects to any server from its sign-in screen.
- **See what's coming:** the public [roadmap](https://github.com/orgs/wondermoney/projects/1)
  shows what we're working on now, next and later.
- **Hack on it:** read on, then [CONTRIBUTING.md](CONTRIBUTING.md).
- **Help keep it running:** the hosted instance's servers, AI and market data cost money.
  [Sponsor the project on GitHub](https://github.com/sponsors/wondermoney) if you'd like to chip in.

## Install your own instance

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/wondermoney/wondermoney)
[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/Kd9DQ7?referralCode=mg3O-_&utm_medium=integration&utm_source=template&utm_campaign=generic)

| Where | Install | What you need |
|---|---|---|
| Render | **Deploy to Render** above | A Render account and paid resources; [setup, cost and backups](https://docs.wonder.money/en/docs/self-hosting/managed-hosting#render) |
| Railway | **Deploy on Railway** above; [experimental setup guide](deploy/railway/README.md) | A paid Railway plan, one service and a persistent volume; cloud deployment remains unverified |
| Your server or NAS | [Docker Compose installer](apps/api/deploy/selfhost/README.md) or [one Docker container](deploy/aio/README.md#run-a-released-image) | Docker and about 2 GB of free memory |
| Unraid | [Container template](https://docs.wonder.money/en/docs/self-hosting/unraid) | An Unraid server; the guide includes manual template installation |
| Kubernetes | [Helm chart](https://docs.wonder.money/en/docs/self-hosting/kubernetes) | Your own cluster |

WonderMoney is free; hosting providers charge for their resources. The buttons open the
provider's setup form before creating anything. The Railway template is **experimental**;
review its settings and the setup guide before deploying. PikaPods needs to add WonderMoney
to its catalogue first; [listing details](deploy/pikapods/README.md).

## What's in here

| Path | What | Stack |
|---|---|---|
| [`apps/api`](apps/api) | REST API and background worker | Express 5, MikroORM 7, PostgreSQL, pg-boss, better-auth |
| [`apps/web`](apps/web) | Web app | Next.js 16, React 19, Tailwind 4 |
| [`apps/mobile`](apps/mobile) | iOS and Android app | Expo SDK 58, React Native 0.88 |
| [`apps/docs`](apps/docs) | User documentation ([docs.wonder.money](https://docs.wonder.money)) | Next.js 16, Fumadocs |
| [`apps/landing`](apps/landing) | Marketing site ([wonder.money](https://wonder.money)) | Astro 7, React 19, Tailwind 4 |
| [`packages/shared`](packages/shared) | Market-data client and statement parsers used by the API; small dependency-free helpers shared with web and mobile | TypeScript |
| [`packages/react-email`](packages/react-email) | Email templates used by the API | React Email |

Optional integrations (AI, market data, file storage, email, error tracking) switch on
when configured and are hidden when not; the core app needs only Postgres.

## Develop

Requirements: Node 26 LTS (`.nvmrc`; the Expo tooling in `apps/mobile` stays on Node 24, see
its `.nvmrc`), pnpm via [corepack](https://github.com/nodejs/corepack)
(`npm install -g corepack && corepack enable`; Node 25+ no longer bundles it), and Docker for
the local database.

```bash
pnpm install
pnpm build:lib                                 # the two workspace packages the API uses
pnpm --filter @wondermoney/api bootstrap         # local .env, Postgres in Docker, migrations, seed data
pnpm dev:api                                   # http://localhost:3001
pnpm dev:web                                   # http://localhost:3000
```

`pnpm dev:worker`, `pnpm dev:mobile`, `pnpm dev:docs` and `pnpm dev:landing` start the rest. Each app's README
has the details.

Checks, across every package (Turborepo runs only what changed):

```bash
pnpm type-check
pnpm lint
pnpm test
pnpm build
```

## License

[AGPL-3.0](LICENSE) for the apps; MIT for `packages/*`; CC BY 4.0 for the documentation
text in `apps/docs/content` ([NOTICE](NOTICE) has the copyright and which directory is which). Running a modified version as a service for others means
offering them its source.
