# API CLIENT KNOWLEDGE BASE

## OVERVIEW

Domain-organized HTTP and React Query boundary. Functions encode API contracts; hooks encode caching, query keys, mutation side effects, and consumer state.

## STRUCTURE

```text
api.ts, api-server.ts  # Browser/server HTTP clients
errors.ts, rate-limit* # Shared error normalization and 429 handling
{domain}/use*.ts       # Query/mutation functions and hooks
{domain}/types.ts      # Request/response contracts
**/__tests__/          # Vitest coverage for selected hooks/helpers
```

## CONVENTIONS

- Export a plain request function and a `useX` hook. Accept an injectable client where tests/server use require it.
- Query keys are domain-first arrays (`["account", accountId]`) and include every input that changes the result. Reuse the key the domain's existing hooks use.
- Mutations invalidate or update the narrow affected keys after success; preserve rollback/error behavior where optimistic state exists.
- A mutation that moves rows or money goes through the helpers in `lib/utils/queryInvalidation.ts` (`invalidateAccounts` for new rows, `invalidateMovedTransactions` for a changed amount or date or a delete, `invalidateRetypedTransactions` for a category or transfer flag, `invalidateSplitTransactions`, `invalidateHiddenTransactions`, `invalidateRuleRun`, `invalidateSpendingTotals`, `invalidateTransactions`, `invalidateBudgets`, `invalidateNetWorth`, …), preferably in the hook's own `onSuccess`. Call one helper, not two that overlap: a key invalidated twice is fetched twice. Loan mutations refresh through `invalidateAfterLoanChange` (`lib/api/loan/loanInvalidation.ts`, keys from `loanKeys` with the numeric id). A portfolio's transactions, prices, import, deletion or history rebuild refresh through `invalidateAfterPortfolioTransaction`; creating a portfolio has `invalidateAfterPortfolioCreate`, and editing one names its own list (both in `lib/api/portfolio/`). These name prefixes, which already cover each loan's or portfolio's own keys. A form that saves several things in a row collects what went through and refreshes once, in `finally` (`lib/account/account-edit-refresh.ts`, `transaction-edit-refresh.ts`). Net-worth history lives under `["reports", "net-worth-history", …]`. Test with `screensRefetchedBy` (`lib/query/refetch-test-utils.ts`), which counts the refetches per screen; `lib/account/figures-after-change.test.tsx` opens the real hooks again after each kind of change.
- A request that adds something each time it is sent, with nothing in the API to refuse the second one, uses `useAdditiveMutation` (`lib/query/`) with the keys that show the new thing, a line in `lib/query/additive-mutations.test.tsx`, and its form in `components/request-key-forms.test.tsx`. Its `mutationFn` passes `keyed` on to `api.post`: the `Idempotency-Key` with which the API makes a repeated save once (an API route with `savedOnce`). The body must be the same for the same form, so nothing in it may come from the time of the press. The key ends with the dialog it was sent from, which the roots in `components/ui` record (`useOpening`), so a form opens through those. When its answer is lost it rejects with `SaveUnconfirmedError`: `SaveUnconfirmedNotifier` tells the person to look for it first, so the form returns early on `isSaveUnconfirmedError` and stays open. Where the figures themselves show whether the request arrived, compare them instead: `useMoveBudgetAmount` reads the month after a lost answer, and again before it sends another move, which has a key as well. An edit sheet that sends only what changed watches its saves with `useUnansweredFields` (`lib/query/`): what was in a save without an answer is sent with every save until one is answered, and the sheet says that saving again is fine (`saveUnconfirmed.repeatable`).
- Use React Query for remote state; do not mirror query results into Zustand or component-local caches.
- Normalize API errors through the shared client/error helpers so forced-logout and retry policy remain centralized.
- Keep browser and server clients separate. Never leak server credentials, cookies, or request-only objects to client modules.
- Contract changes must be checked against the `apps/api` handlers/validators and all consuming hooks/components.

## ANTI-PATTERNS

- Never build query keys in feature components; they belong to the hook.
- Never invalidate the entire cache when a domain key is sufficient.
- Never force logout or suppress all retries from one hook; auth policy is centralized.
- Never swallow an API error into `undefined` when loading/empty/error states differ.

## VERIFICATION

```bash
pnpm type-check
pnpm lint
pnpm test
```

`pnpm test` runs the whole suite, the import/background-operation hook tests included. Inspect key invalidation at each mutation call site.
