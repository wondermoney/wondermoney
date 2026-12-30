---
name: test-accounts
description: How to create, name and clean up a WonderMoney test account, with the address pattern that keeps it out of product analytics. Use before signing up or seeding any account for a test, a screen capture, QA, a bug reproduction or a check after a release, on a local or a hosted server, and when writing a script or fixture that generates an address.
---

# Test accounts

Every account made for a test uses this address:

```text
test+<uuid>@example.invalid
```

The API marks a matching account as `internal` in product analytics, so a test is never counted as
a real sign-up. An address of any other shape is counted as a real person. The rule is
`TEST_ACCOUNT_EMAIL_PATTERN` in `apps/api/src/config/internal-account.ts`:
`^test\+[a-z0-9][a-z0-9-]*@…`.

- **Use a new UUID for each run.** Accounts are never shared between agents or runs. A short word
  is fine for a fixture that is kept (`test+docs@example.test`).
- **`example.invalid` receives no mail.** When the test needs a real inbox, ask the maintainer for
  a mailbox and keep the prefix: `test+<uuid>@<their domain>`.
- **Sign up with email and a password.** Google and Apple bring their own address, which won't
  match. Tell the maintainer which account you used.
- **Generate a random password.** Keep it in the environment or a file outside the repository,
  never in code, flows, screenshots, reports or chat.

## On a local server

First choose the starting state in `.atlas/SETUP.md`, "Pick the starting state".

| Need | How |
|---|---|
| A fresh sign-up | Sign up in the app, or `POST /api/auth/sign-up/email` as in `apps/web/cypress/support/better-auth.ts` |
| An account with data in every feature | `pnpm --filter @wondermoney/api setup:test`, which generates the address |
| The sample household, writable | `pnpm --filter @wondermoney/api review:seed:dev -- --email "test+<uuid>@example.invalid"` |

Read "Database safety" in `apps/api/CLAUDE.md` before a command that writes to a
database. The development seed's fixed accounts are for local use only.

## On the hosted instance

Create an account there only when the maintainer asks for one, always with the pattern. Don't
reuse the store review account, the public demo or a team member's account.

## Clean up

- **Local:** drop the scratch database, or leave the account in a database that is thrown away.
- **Hosted:** delete the account when the test ends, in the app under Settings, never with SQL.
  Wait five minutes after signing up first: the mark goes out with the account's first server
  event, sent by a job every minute, and a deleted account can no longer get it. If it has to
  stay, tell the maintainer why.
- **Only delete an account you created.** Older test accounts and every real one have other
  addresses, so an address that doesn't match the pattern says nothing about whose it is.
