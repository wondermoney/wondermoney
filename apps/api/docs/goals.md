# Goals API

## Overview

Goals are budget-backed reserves. They track what money is for, not where money is held. Account balances remain the source of truth for where money lives; goal activity records are the source of truth for goal progress.

V1 supports save-up goals and spending from goals. It intentionally does not support account-balance-only goals, debt payoff strategies, investment projections, or funding a transaction that has no amount in the goal's currency.

## How money is linked to goals

Goals use a budget-reserve model. A goal is an app-level envelope that answers “what is this money for?” It does not answer “which bank account physically holds this money?”

The source of truth for a goal's available balance and progress is the append-only `GoalActivity` ledger. Bank account balances, account transfers, and contextual account links remain separate from goal progress.

### Assigning money to a goal

`POST /v1/goals/:goalKey/assign` creates an `assigned` activity. `amount` is in the goal's currency, whatever the person's own is. A request may name it in `currency`; any other than the goal's is refused (400). The mobile app sends it only where `GET /v1/instance` reports `features.goalAmountCurrency`, because older servers refuse a body with it.

`note` is optional, here and on `move-out`: what the money is for, in one line of at most 200 characters. Line breaks and tabs become spaces, and spaces around it and marks that change the direction of text are dropped; a note that is empty, null or has no visible character is stored as none. It is stored on the activity, which every member of the household reads (`GET /v1/goals/:goalKey/activity`, and the export), and cannot be changed afterwards. It is kept out of the log and error reports. The mobile app offers it only where `GET /v1/instance` reports `features.goalMoneyNotes`, as older servers refuse a body with it too.

The amount cannot exceed the pool: every open account the person can see, less what every goal holds, each converted into the goal's currency at the latest rate (`loadAssignablePool`). More than that answers 400 `goal_amount_not_available`, or `goal_exchange_rate_missing` when a missing rate left some money out of the pool (`exchangeRateMissing`; `isComplete` is also false for an account that has no balance yet). With no rate from the goal's currency back into the person's, nothing can be assigned: their own pool could not count it. `GET /v1/goals/available-to-assign?currency=EUR` answers the pool in the goal's currency; without `currency` it is in the reader's.

Beside the pool, that answer has `heldInBudget`: what categories of the budget that counts goals (`loadGoalCounting`) kept from earlier months, adjustments included, and have not spent in the current budget month (`services/budget/budget-held.ts`). It is information only: nothing is taken off `availableToAssign`, and the check on an assignment never reads it. In the budget's own currency it is the budget month's figure; in another it is rounded down. It can be more than `availableToAssign`, when other goals or a lower balance took the money, and the clients then say so. It is null when no budget counts goals, nothing is held, no rate converts it, or the budget cannot be read (logged, never an error), and `isComplete` is false when some of the spending could not be converted. Like the budget screens, reading it starts a year the budget has no rows for yet.

In V1, assigning money means manually reserving budgeted money for the goal. It does not:

- debit a bank account,
- create a transaction,
- transfer real funds,
- reduce a budget category balance, or
- read from a linked account balance.

The assigned amount increases the goal's derived available balance and funded progress because `assigned` is a positive balance activity.

### Moving money out of a goal

`POST /v1/goals/:goalKey/move-out` creates a `moved_out` activity. `amount` is in the goal's currency and no rate is needed, so a goal can always be emptied and archived.

Moving money out releases reserved money from the goal. It reduces the goal's derived available balance, but it does not transfer funds between accounts or create a bank transaction.

### Funding an expense transaction from a goal

`POST /v1/goals/:goalKey/fund-transaction` links an existing expense transaction to a goal-funded amount through `GoalTransactionFunding` and creates a `spent_from_goal` activity.

This means:

- the original transaction remains a normal expense transaction,
- the transaction category is not changed,
- the funded amount cannot exceed the transaction remaining amount,
- the funded amount cannot exceed the goal available balance, and
- the goal balance is reduced separately through the ledger.

#### Currencies

A funding is in the goal's currency. A transaction stores two amounts: the settled one, in its account's currency, and `appuserSettlementAmount`, in its owner's main currency. A goal can pay when its currency is that of either (`payableIn` in `services/goal/goal-payment.ts`); any other answers 400 `goal_currency_not_payable`. So does:

- the owner's currency while the converted amount is missing. The account's currency can pay.
- a row's own currency while it still waits to be converted into its account's.

Fundings in both currencies can pay for one transaction. Their amounts are never added up. Each is a share of the transaction's amount in its own currency, and the shares together are at most 1. What is left for a goal is the amount in its currency less the other fundings' shares of it, rounded down to the currency's smallest amount for display. More answers 400 `goal_funding_exceeds_transaction`, with the most the goal can pay in `details.max` and `details.currency`. No other exchange rate is used.

`GET /v1/goals/left-to-pay?transactionKey=` answers that most for each of the transaction's currencies before anything is paid (`getLeftToPay`), so that a form can show it. It takes the same access to the account as paying: someone who only reads the account is not told what goals paid. Its `isComplete` is false in the case above where a funding's share isn't known: the most is 0 then, though goals may not pay for all of it.

An estimated converted amount can be paid. When either stored amount changes, what left the goals stays and only the shares move; if they then cover more than the transaction, nothing more can be added. Nothing more can be added either while a funding is in a currency the transaction no longer has an amount in, which happens when its owner changed main currency and the bank sent it again: that share isn't known.

Undoing transaction funding sets `GoalTransactionFunding.reversedAt` and creates a `transaction_funding_reversed` activity. Do not delete ledger history to undo goal funding.

Undoing takes the same access to the transaction's account as paying, except that it also works once that account is deleted. A `spent_from_goal` activity entry carries `goalTransactionFundingKey` while its funding stands, to a member who can undo it, which is how clients find what to undo. Nothing stores that link: `getStandingFundingKeys` pairs the entries and fundings of one transaction and amount in the order they were made.

### Account links are contextual only

`GoalAccountLink` can record that a goal is usually associated with an account, such as “Emergency fund lives in savings.” This is display/context metadata only.

Do not use `GoalAccountLink` to:

- calculate goal progress,
- infer available goal balance,
- auto-assign money,
- lock part of an account balance, or
- reconcile a bank transfer to a goal.

### Developer invariants

- Derive goal progress from `GoalActivity`, never from bank account balances.
- Treat assigned money as manual budget-reserve allocation in V1.
- Treat account links as optional context, not accounting state.
- Keep goal funding and transaction categorization separate.
- Preserve append-only/reversal activity history.
- Do not auto-fund goals from account transfers in V1.
- Design automatic funding, available-to-assign, reciprocal envelope moves, or account-balance-backed goals as explicit future features rather than implicit extensions of V1.

## Domain model

### Goal

`Goal` is the user-facing object. It stores target metadata and ownership:

- `goalKey`
- `appuserKey`
- `tenantKey`
- `currencyKey`
- `name`
- `description`
- `targetAmount`
- `targetDate`
- `monthlyContributionTarget`
- `status`
- `priority`
- `archivedAt`
- `completedAt`

Goals are scoped by both app user and tenant.

### GoalActivity

`GoalActivity` is the append-only ledger for balance-affecting and audit events. Goal balances are derived from these records.

Positive balance activity types:

- `assigned`
- `moved_in`
- `manual_adjustment`
- `transaction_funding_reversed`

Negative balance activity types:

- `moved_out`
- `spent_from_goal`

Non-money/audit types:

- `goal_created`
- `goal_updated`
- `paused`
- `resumed`
- `completed`
- `archived`

### GoalTransactionFunding

`GoalTransactionFunding` links an expense transaction to a goal-funded amount. A transaction can be partially funded by a goal. Reversals are represented by setting `reversedAt` and creating a `transaction_funding_reversed` activity.

### GoalAccountLink

`GoalAccountLink` is contextual only. It shows where money is usually held, but it does not define progress. The unique active goal/account partial index prevents duplicate active links.

## Accounting rules

- Goal progress is derived from goal activity, not account balances.
- Goal activities use the goal currency, whoever makes them.
- A goal is created in the currency of the app user and keeps it: when theirs changes, or for a member with another one, amounts still go in and out in the goal's.
- No converted amount is stored. What a goal holds is valued at the latest rate each time the pool is read, like an account in another currency, so emptying it leaves the pool as if the money had never been assigned.
- Transfers between bank accounts do not automatically fund goals.
- Funding a transaction from a goal does not change the transaction category.
- A transaction funding amount cannot exceed either:
  - the transaction remaining amount, or
  - the goal available balance.
- Archived and completed goals cannot be mutated.
- Archiving requires a zero available balance.
- Source/destination/budget metadata for goal moves is not accepted in V1, because reciprocal envelope accounting is not implemented yet.

### What a debt goal still owes

`remainingGoalDebt` (`goal-summary.service.ts`) is the one rule, read by the summary, the payoff projection and the strategy comparison: the entered `currentBalance`, less the goal's spending that it does not include, less the money still reserved, never below zero.

- `currentBalanceEnteredAt` is when the balance was entered. A funding made by then is in the balance for good, whatever date the bank gives the payment later. This is decided per funding, since one payment can be funded before and after. A funding made afterwards goes by the payment's date when it is linked. If the balance includes it then, `inBalanceWhenSpent` keeps it included, in later balances too; otherwise its present date keeps deciding:
- `currentBalanceIncludesUntil` is the end of the last day whose payments the balance already includes, with the UTC offset of whoever entered it. It is written with every `currentBalance`; a payment of that day or before is in the balance, whenever it was imported or linked. A bank row with only a date is compared by its date, a row with a time by its instant.
- The first balance of a goal that has paid nothing includes nothing of the day it is entered, so the day before is stored. Every later one stores the day itself.
- The day is the one in the request's `timezone`, else UTC.
- Without these two (goals from before it was recorded), the larger of the lowered balance and all spending counts as paid. Without a balance, the target amount and all spending are used.
- Unlinked fundings do not count. A payment counts for no more than its present amount less its refunds, shared among the goals that funded it by the share each paid, and is compared in the goal's currency (see [Currencies](#currencies)). One that is deleted or expired counts nothing; a hidden one counts.

- It is worked out for the whole household (`loadGoalSpending`), payments on accounts the member asking cannot see included, so every member reads one figure. Only totals of it leave the API.
- An export leaves some payments out (deleted, or on an account the member cannot see). For those the goal's activity carries `countedAmount`, what still counts, and `inBalanceWhenSpent`, and a restore reads the figures from them.

### What a deadline needs each month

`requiredMonthlyContribution` for a goal with a target date and no monthly target is what was missing when the month began, over the months left, rounded up to the smallest amount of the goal's currency (a third of 1000 is 334 JPY, 333.34 EUR or 333.334 KWD), so assigning it is always enough. `monthlyShortfall`, rounded up the same way, compares it with this month's contributions less what was moved out. On a debt goal, this month's spending is put back when it lowered the debt, or when a balance entered since includes it. It is not when it changed nothing: the payment was deleted or refunded, or the balance already included it (`inBalanceWhenSpent`). Such spending is taken off this month's contributions too, so in the deadline's own month the shortfall is exactly what is still owed.

## Concurrency and locking

Balance-affecting operations run inside `EntityManager.transactional(...)` and use `LockMode.PESSIMISTIC_WRITE` on relevant rows:

- Goal row for all ledger mutations.
- Transaction row for transaction funding.
- Funding row for undoing transaction funding.

This prevents concurrent overdrafts, overfunding, double undo, and archive/funding races.

## API endpoints

All routes are mounted under `/v1/goals` and require authentication/user middleware.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/v1/goals` | List goals with summary DTOs. |
| `POST` | `/v1/goals` | Create a goal. Currency defaults to the user's currency when omitted. |
| `GET` | `/v1/goals/:goalKey` | Get goal detail with summary and account-link context. |
| `PATCH` | `/v1/goals/:goalKey` | Update editable goal metadata. |
| `DELETE` | `/v1/goals/:goalKey` | Archive a zero-balance goal. |
| `GET` | `/v1/goals/:goalKey/activity` | Paginated activity history. |
| `POST` | `/v1/goals/:goalKey/assign` | Assign money to a goal. |
| `POST` | `/v1/goals/:goalKey/move-out` | Move money out of a goal. |
| `POST` | `/v1/goals/:goalKey/fund-transaction` | Fund an expense transaction from a goal. |
| `DELETE` | `/v1/goals/:goalKey/fund-transaction/:fundingKey` | Undo goal transaction funding. |
| `POST` | `/v1/goals/:goalKey/accounts` | Add contextual account link. |
| `DELETE` | `/v1/goals/:goalKey/accounts/:accountKey` | Remove contextual account link. |

## Response shape notes

List and detail endpoints return DTOs rather than raw MikroORM entities.

Goal DTOs include:

- `goalKey`
- `name`
- `description`
- `targetAmount`
- `targetDate`
- `monthlyContributionTarget`
- `status`
- `priority`
- `currencyCode`
- `summary`
- `accountLinks`

The summary includes:

- `availableAmount`
- `spentAmount`
- `fundedHistorically`
- `remainingToTarget`
- `progressPercentage`
- `requiredMonthlyContribution`
- `assignedThisMonth`
- `monthlyShortfall`
- `status`

## Validation notes

- Money inputs must be positive finite numbers.
- Goal create accepts omitted `currencyId` and falls back to the app user currency.
- If `currencyId` is supplied, it must match the app user currency.
- Assignment and move-out bodies are strict and accept `amount` and, optionally, the goal's `currency`.
- Transaction funding accepts `amount` and `transactionKey`.

## Test coverage

Relevant tests:

- `src/services/goal/__tests__/goal-summary.service.test.ts`
- `src/services/goal/__tests__/goal.service.test.ts`
- `src/controller/__tests__/goal-controller-scenarios.test.ts`
- `src/routes/v1/__tests__/goal-route-order.test.ts`
- `src/validators/__tests__/goal.test.ts`

Run focused tests:

```bash
yarn test goal.service.test.ts goal-controller-scenarios.test.ts goal-route-order.test.ts goal.test.ts
```

Full API verification:

```bash
yarn test
yarn ts
```

Migration checks require valid local database configuration:

```bash
yarn migrate:dev:check
```

## V1 limitations

- No account-balance-only goals.
- No debt payoff strategies.
- No investment/retirement projections.
- No funding of a transaction whose account and converted amount are both in other currencies than the goal's.
- No automatic transaction rules.
- No reciprocal goal-to-goal/category movement accounting.
