---
name: test-accounts
description: How to create, name and clean up a WonderMoney test account, whose address is always test-<uuid>@wonder.money so product analytics leaves it out. Use before signing up or seeding any account for a test, a screen capture, QA, a bug reproduction or a check after a release, on a local or a hosted server, and when writing a script or fixture that generates an address.
---

# Test accounts

Every account made for a test, on every server, uses this address:

```text
test-<uuid>@wonder.money
```

For example `test-0b8f7c1e-6f0e-4d0e-9a58-2f1f6f2f9a11@wonder.money`. Generate it with
`echo "test-$(uuidgen | tr A-Z a-z)@wonder.money"`.

The API marks it as `internal` in product analytics, so the test is never counted as a real
sign-up. Don't put a word, a date or an issue number in place of the UUID: keep that in your notes.
The rule is `TEST_ACCOUNT_EMAIL_PATTERN` in `apps/api/src/config/internal-account.ts`.

- **Use a new UUID for each account.** Accounts are never shared between agents or runs.
- **Nobody reads mail sent to it.** When the test needs an inbox, ask the maintainer for one.
- **Sign up with email and a password.** Google and Apple bring their own address, which won't
  match. Tell the maintainer which account you used.
- **Generate a random password.** Keep it in the environment or a file outside the repository,
  never in code, flows, screenshots, reports or chat.

## On a local server

First choose the starting state in `.atlas/SETUP.md`, "Pick the starting state".

| Need | How |
|---|---|
| Isolated web, API or device fixture | Look up `pnpm wm env fixtures --journey ID` and use the [managed workspace](../../../scripts/qa/README.md) with `pnpm wm env up --fixture NAME`. Use `--device ios` or `--device android` for a dedicated native test. Keep browser and native sign-in files private. Stop only your own stack with `pnpm wm env down`. |
| A fresh sign-up | Sign up in the app, or `POST /api/auth/sign-up/email` as in `apps/web/cypress/support/better-auth.ts` |
| An account with data in every feature | `pnpm --filter @wondermoney/api setup:test`, which generates the address |
| The sample household, writable | `pnpm --filter @wondermoney/api review:seed:dev -- --email "test-<uuid>@wonder.money"` |

Read "Database safety" in `apps/api/CLAUDE.md` before a command that writes to a
database. The development seed's fixed accounts are for local use only.

## On the hosted instance

Create an account there only when the maintainer asks for one, always with the pattern. Don't
reuse the store review account, the public demo or a team member's account.

The web sign-up there has a reCAPTCHA that refuses automated browsers. Don't look for a way around
it: give the maintainer the address and ask them to sign up.

## Clean up

- **Local:** drop the scratch database, or leave the account in a database that is thrown away.
- **Hosted:** delete the account when the test ends, in the app under Settings, never with SQL.
  Wait five minutes after signing up first: the mark goes out with the account's first server
  event, sent by a job every minute, and a deleted account can no longer get it. If it has to
  stay, tell the maintainer why.
- **Only delete an account you created.** Older test accounts and every real one have other
  addresses, so an address that doesn't match the pattern says nothing about whose it is.
