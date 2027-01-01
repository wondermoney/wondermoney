import type { FilterQuery } from '@mikro-orm/core';

import type { Transaction } from '@entity/Transaction';

/**
 * Which stored transactions are money that moved.
 *
 * - `BOOKED` has settled.
 * - `PENDING` is committed but not settled. Whether it counts is each reader's call and stays
 *   as it was: the balance chain and the reports' default leave it out, budgets and the account
 *   aggregates count it.
 * - `EXPIRED` never moved and never will: a pending row that dropped out of the provider feed, or
 *   a row the bank rejected or cancelled that the sync retracted. It counts nowhere: in no
 *   total, list, balance, recurring pattern or candidate search.
 * - A row with no status is a legacy row and counts as before.
 *
 * Every reader that sums, lists or analyses transactions applies the rule through one of the
 * three forms below, so there is no string literal to get wrong at the call site. What must hold
 * only settled money (an installment link) takes the stricter posted-only rule: `isPostedStatusName`
 * and `onlyPosted`.
 */
export const EXPIRED_TRANSACTION_STATUS = 'EXPIRED';

/** A row the bank has sent but not posted yet: it can still change, or drop out as EXPIRED. */
export const PENDING_TRANSACTION_STATUS = 'PENDING';

/** True when a status name marks a row that is not posted yet. A row with no status is posted. */
export function isPendingStatusName(name: null | string | undefined): boolean {
  return name === PENDING_TRANSACTION_STATUS;
}

/** True when a status name marks a row whose money never moved. */
export function isExpiredStatusName(name: null | string | undefined): boolean {
  return name === EXPIRED_TRANSACTION_STATUS;
}

/**
 * True when a status name marks a posted row: neither PENDING nor EXPIRED. A row with no status is
 * posted. The rule for anything that must only ever hold settled money, such as an installment link.
 */
export function isPostedStatusName(name: null | string | undefined): boolean {
  return !isPendingStatusName(name) && !isExpiredStatusName(name);
}

/**
 * MikroORM condition on `Transaction`: no status, or any status but EXPIRED.
 *
 * The `null` branch matters: `name <> 'EXPIRED'` alone is unknown for a row with no status, and
 * would drop it.
 */
export const NOT_EXPIRED_TRANSACTION = {
  $or: [{ transactionStatusKey: null }, { transactionStatusKey: { name: { $ne: EXPIRED_TRANSACTION_STATUS } } }],
} satisfies FilterQuery<Transaction>;

/**
 * Add the not-EXPIRED condition to a `Transaction` where clause, under `$and` so it composes with
 * any `$or` the clause already has. Also usable on a nested relation condition
 * (`{ transactionKey: excludeExpired({ ... }) }`).
 */
export function excludeExpired<Where extends FilterQuery<Transaction>>(where: Where): Where {
  return withCondition(where, NOT_EXPIRED_TRANSACTION);
}

/** MikroORM condition on `Transaction`: posted only, so no status, or any status but PENDING and EXPIRED. */
export const POSTED_TRANSACTION = {
  $or: [{ transactionStatusKey: null }, { transactionStatusKey: { name: { $nin: [PENDING_TRANSACTION_STATUS, EXPIRED_TRANSACTION_STATUS] } } }],
} satisfies FilterQuery<Transaction>;

/** Add the posted-only condition ({@link isPostedStatusName}) to a `Transaction` where clause, as {@link excludeExpired} does. */
export function onlyPosted<Where extends FilterQuery<Transaction>>(where: Where): Where {
  return withCondition(where, POSTED_TRANSACTION);
}

function withCondition<Where extends FilterQuery<Transaction>>(where: Where, condition: FilterQuery<Transaction>): Where {
  const clause = where as Record<string, unknown> & { $and?: unknown[] };
  return { ...clause, $and: [...(clause.$and ?? []), condition] } as Where;
}

/**
 * Raw SQL form for Kysely and hand-written queries: true unless the row at `alias` is EXPIRED.
 *
 * Written as `not exists` so it needs no join, keeps a status-less row, and can sit in a LEFT
 * JOIN's `on` clause without turning it into an inner join. `alias` is a table alias chosen in
 * code, never input.
 */
export function notExpiredTransactionSql(alias: string): string {
  return excludesTransactionStatusesSql(alias, [EXPIRED_TRANSACTION_STATUS]);
}

/** Raw SQL form of {@link onlyPosted}, including status-less legacy rows. */
export function postedTransactionSql(alias: string): string {
  return excludesTransactionStatusesSql(alias, [PENDING_TRANSACTION_STATUS, EXPIRED_TRANSACTION_STATUS]);
}

/**
 * The opposite of {@link postedTransactionSql}, for a value computed for each of many rows:
 * PostgreSQL reads the statuses once here, where it costs the other form as a lookup per row, which
 * can trigger JIT compilation. Null, not false, for a row with no status, so use it in a condition only.
 */
export function unpostedTransactionSql(alias: string): string {
  return `"${alias}"."transaction_status_key" in (select unposted_status."transaction_status_key" from "transaction_status" unposted_status where unposted_status."name" in ('${PENDING_TRANSACTION_STATUS}', '${EXPIRED_TRANSACTION_STATUS}'))`;
}

function excludesTransactionStatusesSql(alias: string, names: readonly string[]): string {
  return `not exists (select 1 from "transaction_status" excluded_status where excluded_status."transaction_status_key" = "${alias}"."transaction_status_key" and excluded_status."name" in (${names.map((name) => `'${name}'`).join(', ')}))`;
}
