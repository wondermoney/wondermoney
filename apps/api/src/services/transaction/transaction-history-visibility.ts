import type { EntityManager } from '@mikro-orm/core';

import { type AccountActor, loadAccountAccess } from '@service/account/account-access';

type Changes = Record<string, { from: unknown; to: unknown }>;

/** Changes whose sides name an account as `{ key, type: 'account' }` (a portfolio or goal is the household's). */
const ACCOUNT_REFERENCE_FIELDS = ['transferDestination'] as const;
/** Changes whose sides are another transaction's key, which lives on an account. */
const TRANSACTION_REFERENCE_FIELDS = ['transferCounterpartKey', 'flaggedAgainstTransactionKey'] as const;

const accountKeyOf = (side: unknown): null | number => {
  if (typeof side !== 'object' || side === null) return null;
  const { key, type } = side as { key?: unknown; type?: unknown };
  return type === 'account' && Number.isSafeInteger(key) ? (key as number) : null;
};
const transactionKeyOf = (side: unknown): null | number => (Number.isSafeInteger(side) ? (side as number) : null);

const sidesOf = (changes: Changes | null | undefined, fields: readonly string[]): unknown[] =>
  fields.flatMap((field) => {
    const change = changes?.[field];
    return change ? [change.from, change.to] : [];
  });

/**
 * A transaction's audit history as one member may read it: a change that names an account they
 * cannot see (a partner's private one, or one of another household), or a transaction on such an
 * account, has that side replaced by null, as the row itself shows them no destination
 * (`transferDestinationOf`). Two queries for the whole history, whatever its length.
 *
 * Returns the function that rewrites one entry's `changes`.
 */
export async function historyVisibleTo(em: EntityManager, entries: readonly (Changes | null | undefined)[], actor: AccountActor): Promise<(changes: Changes | null | undefined) => Changes | null | undefined> {
  const accountKeys = new Set(entries.flatMap((changes) => sidesOf(changes, ACCOUNT_REFERENCE_FIELDS).flatMap((side) => accountKeyOf(side) ?? [])));
  const transactionKeys = [...new Set(entries.flatMap((changes) => sidesOf(changes, TRANSACTION_REFERENCE_FIELDS).flatMap((side) => transactionKeyOf(side) ?? [])))];
  if (accountKeys.size === 0 && transactionKeys.length === 0) return (changes) => changes;

  // The account of each named transaction, in the actor's household only: one of another household is absent.
  const rows = transactionKeys.length === 0 ? [] : (await em.getConnection().execute(
    'select "transaction_key", "account_key" from "transaction" where "transaction_key" in (?) and "tenant_key" = ?',
    [transactionKeys, actor.tenantKey],
    'all',
    em.getTransactionContext(),
  )) as { account_key: null | number; transaction_key: number }[];
  const accountOfTransaction = new Map(rows.map((row) => [row.transaction_key, row.account_key]));
  for (const accountKey of accountOfTransaction.values()) if (accountKey !== null) accountKeys.add(accountKey);

  const visible = await loadAccountAccess(em, [...accountKeys], actor);
  const seesAccount = (side: unknown) => {
    const key = accountKeyOf(side);
    return key === null || visible.has(key);
  };
  const seesTransaction = (side: unknown) => {
    const key = transactionKeyOf(side);
    if (key === null) return true;
    if (!accountOfTransaction.has(key)) return false;
    // A transaction with no account is the household's.
    const accountKey = accountOfTransaction.get(key);
    return accountKey == null || visible.has(accountKey);
  };

  return (changes) => {
    if (!changes) return changes;
    const rewritten = { ...changes };
    const hide = (fields: readonly string[], sees: (side: unknown) => boolean) => {
      for (const field of fields) {
        const change = rewritten[field];
        if (change) rewritten[field] = { from: sees(change.from) ? change.from : null, to: sees(change.to) ? change.to : null };
      }
    };
    hide(ACCOUNT_REFERENCE_FIELDS, seesAccount);
    hide(TRANSACTION_REFERENCE_FIELDS, seesTransaction);
    return rewritten;
  };
}
