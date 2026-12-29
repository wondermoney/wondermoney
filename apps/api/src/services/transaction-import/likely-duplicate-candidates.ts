import type { FilterQuery } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Transaction } from '@entity/Transaction';
import { accountAccessOf } from '@service/account/account-access';
import { bankDatedIn, bankDateOf } from '@service/transaction/bank-transaction-date';
import { excludeExpired } from '@service/transaction/transaction-status';
import { addMoney, roundMoney, subtractMoney } from '@utils/money';

import { LIKELY_DUPLICATE_WINDOW_DAYS, type LikelyDuplicateCandidate } from './likely-duplicate-match';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const AMOUNT_BATCH_SIZE = 200;
/** Half a cent: a stored amount within it of a row's cents rounds to them (amounts keep four decimals). */
const HALF_CENT = 0.005;

/**
 * The transactions a file's rows may repeat, for `matchLikelyDuplicates`: on the target
 * account only, and only while the importing person may see it in their household (their own, a
 * shared one, or a private one shared with them), so another household's rows and another
 * member's private accounts never take part. Soft-deleted and expired rows are left out and hidden rows
 * count, as for the exact match on ids (`findImportedTransactionIds`): a hidden row is still the
 * stored copy of that transaction. Read with explicit tenant and access predicates
 * (`accountAccessOf`), since the parse job runs without a tenant context. A transaction with no
 * currency of its own is in the account's.
 */
export async function findLikelyDuplicateCandidates(
  em: EntityManager,
  scope: { appuserKey: number; tenantKey: number },
  accountKey: number,
  rows: readonly { amount: number; date: Date | string }[],
): Promise<LikelyDuplicateCandidate[]> {
  if (rows.length === 0) return [];
  if ((await accountAccessOf(em, accountKey, scope)) === null) return [];
  const account = await em.findOne(Account, { accountKey, deletedAt: null, tenantKey: { tenantKey: scope.tenantKey } }, { filters: false, populate: ['currencyKey'] });
  if (!account) return [];
  const days = rows.map((row) => Math.floor(new Date(row.date).getTime() / MS_PER_DAY)).filter((day) => Number.isFinite(day));
  if (days.length === 0) return [];
  const from = new Date((Math.min(...days) - LIKELY_DUPLICATE_WINDOW_DAYS) * MS_PER_DAY);
  const to = new Date((Math.max(...days) + LIKELY_DUPLICATE_WINDOW_DAYS + 1) * MS_PER_DAY);
  // The match compares cents (`likely-duplicate-match.ts`), and amounts are stored with up to four
  // decimals, so a row's candidates are the amounts that round to its cents: within half a cent.
  const amounts = [...new Set(rows.map((row) => roundMoney(row.amount, 2)))];
  const found = new Map<number, Transaction>();
  for (let start = 0; start < amounts.length; start += AMOUNT_BATCH_SIZE) {
    const ranges = amounts.slice(start, start + AMOUNT_BATCH_SIZE).map((amount) => ({ $gte: subtractMoney(amount, HALF_CENT), $lte: addMoney(amount, HALF_CENT) }));
    const where = {
      $or: ranges.flatMap((range) => [{ settlementAmount: range }, { editedSettlementAmount: range }, { originalAmount: range }]),
      accountKey: account.accountKey,
      deletedAt: null,
      tenantKey: scope.tenantKey,
      ...bankDatedIn({ $gte: from, $lt: to }),
    } as FilterQuery<Transaction>;
    const transactions = await em.find(Transaction, excludeExpired(where), { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['originalCurrencyKey', 'settlementCurrencyKey', 'transactionMerchantKey'] });
    for (const transaction of transactions) found.set(transaction.transactionKey, transaction);
  }
  return [...found.values()].flatMap((transaction) => {
    const candidate = {
      // A file has the bank's date, not one a person chose here.
      date: bankDateOf(transaction) ?? null,
      name: transaction.transactionMerchantKey?.name ?? transaction.description ?? transaction.descriptionDirty ?? null,
      transactionKey: transaction.transactionKey,
    };
    const settled = transaction.settlementCurrencyKey?.code ?? account.currencyKey.code;
    const original = transaction.originalCurrencyKey?.code;
    return [
      { ...candidate, amounts: [transaction.settlementAmount, transaction.editedSettlementAmount].filter((amount): amount is number => typeof amount === 'number'), currency: settled },
      // A purchase in another currency is known by that amount too: the file may state it.
      ...(original && original !== settled && transaction.originalAmount != null ? [{ ...candidate, amounts: [transaction.originalAmount], currency: original }] : []),
    ];
  });
}
