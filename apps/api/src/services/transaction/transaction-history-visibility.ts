import type { EntityManager } from '@mikro-orm/core';

import { type AccountActor, loadAccountAccess } from '@service/account/account-access';
import { TRANSFER_DESTINATION_TYPES } from '@service/transaction/transaction-transfer.service';

type Changes = Record<string, { from: unknown; to: unknown }>;

/** Changes whose sides are a transfer destination, `{ key, type }`; an account one may be hidden (a portfolio or goal is the household's). */
const DESTINATION_FIELDS = ['transferDestination'] as const;
/** Changes whose sides are another transaction's key, which lives on an account: the other half of a transfer, and a possible duplicate. */
const COUNTERPART_FIELDS = ['transferCounterpartKey'] as const;
const FLAGGED_FIELDS = ['flaggedAgainstTransactionKey'] as const;
const TRANSACTION_REFERENCE_FIELDS = [...COUNTERPART_FIELDS, ...FLAGGED_FIELDS] as const;
/** Changes that describe a transfer pairing, hidden with its counterpart: a rate is the ratio between the two halves. */
const PAIRING_DETAIL_FIELDS = ['transferExchangeRate'] as const;

const isKey = (value: unknown): value is number => Number.isSafeInteger(value);
/** A destination side in its stored shape, or null for anything else (a side of any other shape, or extra properties on one, is never shown). */
const destinationOf = (side: unknown): null | { key: number; type: string } => {
  if (typeof side !== 'object' || side === null) return null;
  const { key, type } = side as { key?: unknown; type?: unknown };
  return isKey(key) && (TRANSFER_DESTINATION_TYPES as readonly unknown[]).includes(type) ? { key, type: type as string } : null;
};
const accountKeyOf = (side: unknown): null | number => {
  const destination = destinationOf(side);
  return destination?.type === 'account' ? destination.key : null;
};
const transactionKeyOf = (side: unknown): null | number => (isKey(side) ? side : null);

const sidesOf = (changes: Changes | null | undefined, fields: readonly string[]): unknown[] =>
  fields.flatMap((field) => {
    const change = changes?.[field];
    return change ? [change.from, change.to] : [];
  });

/**
 * A transaction's audit history as one member may read it: a change that names an account they
 * cannot see (a partner's private one, or one of another household), or a transaction on such an
 * account, has that side replaced by null, as the row itself shows them no destination
 * (`transferDestinationOf`). A side of these fields in no shape they are written in is null too,
 * and so is the transfer's exchange rate when its other half is hidden. Two queries for the whole
 * history, whatever its length (none when it names nothing).
 *
 * Returns the function that rewrites one entry's `changes`.
 */
export async function historyVisibleTo(em: EntityManager, entries: readonly (Changes | null | undefined)[], actor: AccountActor): Promise<(changes: Changes | null | undefined) => Changes | null | undefined> {
  const accountKeys = new Set(entries.flatMap((changes) => sidesOf(changes, DESTINATION_FIELDS).flatMap((side) => accountKeyOf(side) ?? [])));
  const transactionKeys = [...new Set(entries.flatMap((changes) => sidesOf(changes, TRANSACTION_REFERENCE_FIELDS).flatMap((side) => transactionKeyOf(side) ?? [])))];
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
  /** Each side as the viewer may read it: in its stored shape, or null. */
  const shownDestination = (side: unknown) => {
    const destination = destinationOf(side);
    return destination && (destination.type !== 'account' || visible.has(destination.key)) ? { key: destination.key, type: destination.type } : null;
  };
  const shownTransaction = (side: unknown) => {
    const key = transactionKeyOf(side);
    if (key === null || !accountOfTransaction.has(key)) return null;
    // A transaction with no account is the household's.
    const accountKey = accountOfTransaction.get(key);
    return accountKey == null || visible.has(accountKey) ? key : null;
  };

  return (changes) => {
    if (!changes) return changes;
    const rewritten = { ...changes };
    /** Rewrite each side of these fields; whether a side that named something is now null. */
    const rewrite = (fields: readonly string[], shown: (side: unknown) => unknown): boolean => {
      let hid = false;
      for (const field of fields) {
        const change = rewritten[field];
        if (!change) continue;
        const [from, to] = [change.from == null ? null : shown(change.from), change.to == null ? null : shown(change.to)];
        hid ||= (change.from != null && from === null) || (change.to != null && to === null);
        rewritten[field] = { from, to };
      }
      return hid;
    };
    rewrite(DESTINATION_FIELDS, shownDestination);
    if (rewrite(COUNTERPART_FIELDS, shownTransaction)) rewrite(PAIRING_DETAIL_FIELDS, () => null);
    rewrite(FLAGGED_FIELDS, shownTransaction);
    return rewritten;
  };
}
