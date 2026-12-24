import type { EntityManager } from '@mikro-orm/postgresql';
import { csv, type transactionImport } from '@wondermoney/shared';

import type { Transaction } from '@entity/Transaction';
import { findTransactionsSharingIds, type SharedIdHolder } from '@service/transaction/transaction-dedup.service';
import { roundMoney } from '@utils/money';

import { MERCHANT_SIMILARITY_THRESHOLD, merchantSimilarity } from './likely-duplicate-match';

/**
 * Which stored transaction each file row is, for rows whose id another transaction may have too
 * (`sharedIdentity`): the date-and-amount id of a bank's own parser, and a statement's entry
 * number, which a bank may start again in its next file.
 *
 * Finding the shared id on the account therefore proves nothing by itself. All rows under one
 * shared id are settled together against all live transactions stored under it, or under an id
 * made from it, and each transaction answers for one row:
 *
 *   1. the same payment: a bank row with the description the transaction was imported with (kept
 *      in `descriptionDirty`, whatever the person edits), or an entry with its date and amount
 *      (the amount before any edit). A `duplicate`.
 *   2. a transaction no file import described (typed by hand, or from the bank sync), under a
 *      date-and-amount id. While these are at least as many as the rows left, every row is one of
 *      them; else the row naming the same merchant is. A `duplicate`, or a `possible_duplicate`
 *      when nothing says which row it is. One typed by hand at a merchant that shares no word with
 *      the row's is a `possible_duplicate` by likeness alone (`namesDiffer`), and one going the
 *      other way (typed before ids had a sign) is no match at all.
 *   3. a bank row with another description, or an entry of which only the date or only the amount
 *      agrees: a `possible_duplicate`, which the person decides.
 *
 * Any row left is not under that id on the account. It takes the shared id while that is free, so
 * the first of its kind is stored as it always was, else its own.
 *
 * The commit settles the rows again. What the review matched stays matched, whatever has been
 * written since. Beyond that, once a person has reviewed the rows, only 1 counts (`sameOnly`): a
 * transaction stored after the review that is the same payment. One that merely may be it matches
 * nothing. So a row either has a match the review did not show, and is not written, or has an id
 * that is free (or the review's `duplicate`, which is stored without a unique id).
 */

export interface SharedIdOutcome {
  /** The matched transaction's id for a `duplicate`, else one no live transaction of the account holds. */
  externalId: string;
  matched: null | number;
  /** Both sides name a merchant and the names share nothing: only the date and amount are alike. */
  namesDiffer?: boolean;
  status: 'duplicate' | 'new' | 'possible_duplicate';
}

export interface SharedIdRow {
  /** The transaction this import already wrote the row as. It answers for no other row. */
  importedAs?: number;
  key: number;
  normalized: transactionImport.NormalizedImportRow;
  /** What the review matched the row to, at the commit. The transaction answers for no other row. */
  reviewed?: { matched: number; status: 'duplicate' | 'possible_duplicate' };
}

type IdentifiedRow = SharedIdRow & { identity: transactionImport.SharedImportIdentity };

/** Ids per query, as the import's other lookups. */
const LOOKUP_BATCH = 500;

/** Each row's outcome by its `key`. `rows` are in the file's order; those with no shared id are left out. */
export async function settleSharedIds(em: Pick<EntityManager, 'find'>, accountKey: number, rows: readonly SharedIdRow[], options: { sameOnly?: boolean } = {}): Promise<Map<number, SharedIdOutcome>> {
  const groups = new Map<string, IdentifiedRow[]>();
  for (const row of rows) {
    const identity = row.normalized.sharedIdentity;
    if (!identity) continue;
    const group = groups.get(identity.id) ?? [];
    groups.set(identity.id, group);
    group.push({ ...row, identity });
  }
  const outcomes = new Map<number, SharedIdOutcome>();
  const all = [...groups.values()];
  for (let start = 0; start < all.length; start += LOOKUP_BATCH) {
    const batch = all.slice(start, start + LOOKUP_BATCH);
    const sharedIdOf = new Map<string, string>();
    const bases: string[] = [];
    for (const { identity } of batch.flat()) {
      sharedIdOf.set(identity.ownId, identity.id);
      sharedIdOf.set(identity.id, identity.id);
      if (identity.basis === 'date-amount') bases.push(identity.id);
    }
    const holders = new Map<string, SharedIdHolder[]>();
    for (const holder of await findTransactionsSharingIds(em, accountKey, { bases, ids: [...sharedIdOf.keys()] })) {
      const id = sharedIdOf.get(holder.id) ?? holder.id.split(csv.OWN_ID_SEPARATOR, 1)[0]!;
      holders.set(id, [...(holders.get(id) ?? []), holder]);
    }
    for (const group of batch) for (const [key, outcome] of settleGroup(group, holders.get(group[0]!.identity.id) ?? [], options.sameOnly === true)) outcomes.set(key, outcome);
  }
  return outcomes;
}

function settleGroup(group: IdentifiedRow[], holders: SharedIdHolder[], sameOnly: boolean): Map<number, SharedIdOutcome> {
  const outcomes = new Map<number, SharedIdOutcome>();
  const written = new Set(group.flatMap((row) => row.importedAs ?? []));
  let open = holders.filter(({ transaction }) => !written.has(transaction.transactionKey));
  let left = group.filter((row) => row.importedAs === undefined);
  const pair = (row: IdentifiedRow, holder: SharedIdHolder, status: 'duplicate' | 'possible_duplicate', namesDiffer = false) => {
    outcomes.set(row.key, { externalId: holder.id, matched: holder.transaction.transactionKey, namesDiffer, status });
    open = open.filter((other) => other !== holder);
    left = left.filter((other) => other !== row);
  };

  const reviewed = group.flatMap((row) => {
    const holder = row.reviewed && open.find(({ transaction }) => transaction.transactionKey === row.reviewed?.matched);
    return holder && row.reviewed ? [{ holder, row, status: row.reviewed.status }] : [];
  });
  open = open.filter((holder) => !reviewed.some((match) => match.holder === holder));
  const pairReviewed = (status: 'duplicate' | 'possible_duplicate') => {
    for (const match of reviewed) if (match.status === status && left.includes(match.row)) pair(match.row, match.holder, status);
  };
  pairReviewed('duplicate');
  for (const holder of open) {
    const same = left.filter((row) => agreement(row, holder) === 'same');
    const row = same.find(({ identity }) => identity.ownId === holder.id) ?? same[0];
    if (row) pair(row, holder, 'duplicate');
  }
  pairReviewed('possible_duplicate');
  if (sameOnly) open = [];
  // Those a row names first, so none is left with another's row.
  const undescribed = open.filter((holder) => left.some((row) => agreement(row, holder) === 'undescribed'))
    .map((holder) => ({ holder, similarity: byName(left, holder.transaction)[0]?.similarity ?? 0 }))
    .sort((a, b) => b.similarity - a.similarity)
    .map(({ holder }) => holder);
  const accountForAll = left.length <= undescribed.length;
  for (const holder of undescribed) {
    const [best, next] = byName(left, holder.transaction);
    if (!best) break;
    if (typedElsewhere(best.row, holder.transaction)) {
      pair(best.row, holder, 'possible_duplicate', true);
      continue;
    }
    const clear = !next || textOf(best.row) === textOf(next.row) || (best.similarity >= MERCHANT_SIMILARITY_THRESHOLD && best.similarity > next.similarity);
    pair(best.row, holder, accountForAll || clear ? 'duplicate' : 'possible_duplicate');
  }
  for (const holder of open) {
    const [best] = byName(left.filter((row) => agreement(row, holder) === 'partly'), holder.transaction);
    if (best) pair(best.row, holder, 'possible_duplicate');
  }

  // The ids still to give. Rows alike share theirs: one whose own is stored takes another's that is not.
  const taken = new Set(holders.flatMap(({ id, transaction }) => [id, transaction.internalTransactionId, transaction.nordigenInternalTransactionId]));
  for (const row of group) {
    const outcome = outcomes.get(row.key);
    if (row.importedAs !== undefined || outcome?.status === 'duplicate') continue;
    const { id, ownId } = row.identity;
    const externalId = [id, ownId, ...group.filter((other) => textOf(other) === textOf(row)).map((other) => other.identity.ownId)].find((candidate) => !taken.has(candidate)) ?? ownId;
    taken.add(externalId);
    outcomes.set(row.key, { externalId, matched: outcome?.matched ?? null, namesDiffer: outcome?.namesDiffer, status: outcome?.status ?? 'new' });
  }
  return outcomes;
}

/** How far a transaction stored under a row's ids is that row. */
function agreement({ identity, normalized }: IdentifiedRow, { transaction }: SharedIdHolder): 'no' | 'partly' | 'same' | 'undescribed' {
  if (identity.basis === 'date-amount') {
    const imported = importedText(transaction);
    if (imported === null) return goesOtherWay(transaction, normalized.amount) ? 'no' : 'undescribed';
    return imported === csv.bankRowText(normalized.description) ? 'same' : 'partly';
  }
  const sameDate = transaction.transactionDate?.toISOString().slice(0, 10) === normalized.date.slice(0, 10);
  const { originalAmount, originalCurrencyKey, settlementCurrencyKey } = transaction;
  // A row in another currency is stored in the account's, with what the file stated as its original amount.
  const stated = originalCurrencyKey && settlementCurrencyKey && originalCurrencyKey.currencyKey !== settlementCurrencyKey.currencyKey ? originalAmount : undefined;
  const sameAmount = [transaction.uneditedSettlementAmount ?? transaction.settlementAmount, stated].some((amount) => typeof amount === 'number' && roundMoney(amount, 2) === roundMoney(normalized.amount, 2));
  if (sameDate && sameAmount) return 'same';
  return sameDate || sameAmount ? 'partly' : 'no';
}

/** Whether a transaction takes money the other way than `amount` does. */
function goesOtherWay({ settlementAmount, uneditedSettlementAmount }: Transaction, amount: number): boolean {
  return (uneditedSettlementAmount ?? settlementAmount ?? 0) * amount < 0;
}

/**
 * Whether a transaction was typed by hand at a merchant whose name shares no word with the row's. A description
 * alone names no merchant, and a bank sync's names are its own.
 */
function typedElsewhere({ normalized }: IdentifiedRow, { description, enableBankingTransactionId, externalTransactionId, nordigenInternalTransactionId, transactionMerchantKey }: Transaction): boolean {
  if (enableBankingTransactionId || externalTransactionId || nordigenInternalTransactionId) return false;
  const [merchant, words] = [transactionMerchantKey?.name, description].map((name) => merchantSimilarity(normalized.merchant ?? normalized.description, name));
  return merchant === 0 && !words;
}

/** The rows, the one whose merchant is most like the transaction's first; the file's order breaks ties. */
function byName(rows: IdentifiedRow[], { description, descriptionDirty, transactionMerchantKey }: Transaction): { row: IdentifiedRow; similarity: number }[] {
  const name = transactionMerchantKey?.name ?? description ?? descriptionDirty;
  return rows
    .map((row) => ({ row, similarity: merchantSimilarity(row.normalized.merchant ?? row.normalized.description, name) ?? 0 }))
    .sort((a, b) => b.similarity - a.similarity);
}

/** The description a file gave the transaction, or null when no file import did: a bank sync writes its own. */
function importedText({ descriptionDirty, enableBankingTransactionId, externalTransactionId, internalTransactionId, nordigenInternalTransactionId }: Transaction): null | string {
  // A file import stores its line's id as the provider id, or none when the person imported a repeat.
  const fromFile = !enableBankingTransactionId && !externalTransactionId && (!nordigenInternalTransactionId || nordigenInternalTransactionId === internalTransactionId);
  return fromFile && typeof descriptionDirty === 'string' ? csv.bankRowText(descriptionDirty) : null;
}

const textOf = (row: IdentifiedRow) => csv.bankRowText(row.normalized.description);
