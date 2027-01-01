import type { EntityManager } from '@mikro-orm/core';

import type { Account } from '@entity/Account';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { FxStatus, type Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { rateScope } from '@service/currency/exchange-rate';
import { assertRepaymentsStayCovered } from '@service/loan/loan-repayment-validity';
import { BadRequestError, ERROR_CODE } from '@utils/errors';

import { accumulateChain, isBankLinkedAccount, loadChainRows, rebuildAroundMove, wholeChainOpening } from './balance-chain.service';
import { bankDateOf, hasOwnDate, isSameDay, OWN_DATE_LIMIT_DAYS, ownDateRefusal } from './bank-transaction-date';
import { hasRunningBalance } from './bank-wait';
import { isWorkedOut, resettleForDate } from './foreign-settlement.service';
import { type TransactionAuditLogInput, TransactionAuditService } from './transaction-audit.service';
import { isBankSyncedTransaction } from './transaction-deletion.service';
import { reconcileSplitsWithAmount } from './transaction-split.service';

type Changes = NonNullable<TransactionAuditLogInput['changes']>;

/** Manual rows have an account, one date, and no provider or file-import identity. */
export function canEditTransactionDate(row: Pick<Transaction, 'accountKey' | 'bankTransactionDate' | 'descriptionDirty' | 'enableBankingTransactionId' | 'externalTransactionId' | 'nordigenInternalTransactionId' | 'transactionDate'>): boolean {
  return row.accountKey != null && row.transactionDate != null && !hasOwnDate(row) && row.enableBankingTransactionId == null
    && row.externalTransactionId == null && row.nordigenInternalTransactionId == null && row.descriptionDirty == null;
}

/**
 * Whether a person may date the row themselves beside the bank's date: one the bank sent, or one that
 * holds both dates though no bank feeds it any more (restored from an export). Not a manual row, whose only
 * date is the person's already ({@link canEditTransactionDate}).
 */
export function canChooseOwnDate(row: Parameters<typeof isBankSyncedTransaction>[0]): boolean {
  return row.accountKey != null && row.transactionDate != null && (hasOwnDate(row) || isBankSyncedTransaction(row));
}

/** The dates the row takes for `date`: a manual row only that one, a bank's row that one beside the bank's. */
function datesFor(row: Transaction, date: Date | null): { bankTransactionDate: Date | null; transactionDate: Date } {
  const bankDate = canChooseOwnDate(row) ? bankDateOf(row) : undefined;
  if (!bankDate) {
    if (!canEditTransactionDate(row)) throw new BadRequestError('Only transactions you entered or your bank sent can change date', ERROR_CODE.TRANSACTION_DATE_NOT_EDITABLE);
    if (!date) throw new BadRequestError('This transaction has no bank date to go back to', ERROR_CODE.TRANSACTION_DATE_NOT_EDITABLE);
    return { bankTransactionDate: null, transactionDate: date };
  }
  if (!date || isSameDay(date, bankDate)) return { bankTransactionDate: null, transactionDate: bankDate };
  const refusal = ownDateRefusal(date, bankDate);
  if (refusal === 'future') throw new BadRequestError('The date cannot be in the future', ERROR_CODE.TRANSACTION_DATE_IN_FUTURE);
  if (refusal === 'too_far') {
    throw new BadRequestError(`The date can be at most ${OWN_DATE_LIMIT_DAYS} days from the bank's date, ${bankDate.toISOString().slice(0, 10)}`, ERROR_CODE.TRANSACTION_DATE_TOO_FAR);
  }
  return { bankTransactionDate: bankDate, transactionDate: date };
}

/**
 * Give the row another date, or with null the bank's own again. A bank's row keeps the bank's date beside
 * a person's (`bank-transaction-date.ts`), which must be near it and not in the future; the bank's own
 * day chosen by hand is the bank's date again.
 *
 * Called in the transaction that owns the account and transaction row locks. Transfer matching is
 * the caller's, once that transaction has committed (`rematchTransfersAfterEdit` over the old and
 * new dates), so a matching failure never undoes the date.
 */
export async function editTransactionDate(em: EntityManager, input: { account: Account; actorKey: number; date: Date | null; row: Transaction; tenantKey: number }): Promise<void> {
  const { account, actorKey, row, tenantKey } = input;
  const previous = row.transactionDate;
  const { bankTransactionDate, transactionDate: date } = datesFor(row, input.date);
  const bankDateBefore = row.bankTransactionDate ?? null;
  // Set while the date is a person's: what the bank's was, or null once it is the bank's again.
  const bankDateChange: Changes = (bankTransactionDate?.getTime() ?? null) === (bankDateBefore?.getTime() ?? null)
    ? {}
    : { bankTransactionDate: { from: bankDateBefore?.toISOString() ?? null, to: bankTransactionDate?.toISOString() ?? null } };
  const logChange = (changes: Changes) => TransactionAuditService.log(em, {
    accountKey: account.accountKey,
    actorAppuserKey: actorKey,
    actorType: TransactionAuditActorType.USER,
    appuserKey: row.appuserKey?.appuserKey ?? actorKey,
    changes,
    eventType: TransactionAuditEventType.USER_EDIT,
    source: 'transaction-date-edit',
    tenantKey,
    transactionKey: row.transactionKey,
  }, { flush: false });
  // The bank may have moved to the person's day since: going back to its date then changes no day.
  if (!previous || previous.getTime() === date.getTime()) {
    row.bankTransactionDate = bankTransactionDate;
    if (Object.keys(bankDateChange).length > 0) await logChange(bankDateChange);
    return;
  }

  // Capture the opening before changing the FX amount or moving the row. The manual
  // account's tail can change in the owner's currency if the new day has a different rate.
  const bankLinked = isBankLinkedAccount(account);
  // An entry waiting for the bank is in no balance, so none moves with its date.
  const rebuildBankChain = bankLinked && hasRunningBalance(row) ? await rebuildAroundMove(em, account, new Date(Math.min(previous.getTime(), date.getTime()))) : null;
  const opening = bankLinked ? null : wholeChainOpening(account, await loadChainRows(em, account, { transactionDate: { $ne: null } }));
  await em.populate(account, ['currencyKey'], { filters: false });
  const scope = rateScope(tenantKey);
  const workedOut = await isWorkedOut(em, row, scope);
  const amountBefore = row.settlementAmount;
  // Keep the original ingest fingerprint. Some older statement rows have no separate file ID.
  row.transactionDate = date;
  row.bankTransactionDate = bankTransactionDate;
  await resettleForDate(em, row, account, date, workedOut, scope);
  // Another day's rate can leave less than the loan repayment it is linked to.
  if (row.settlementAmount !== amountBefore) await assertRepaymentsStayCovered(em, row, tenantKey);
  if (row.settlementAmount !== amountBefore) await reconcileSplitsWithAmount(em, row, { actorAppuserKey: actorKey, actorType: TransactionAuditActorType.USER, source: 'transaction-date-edit' }, { sameMoney: true });
  const repayments = await em.find(LoanRepaymentLink, { deletedAt: null, tenantKey: { tenantKey }, transactionKey: row }, { filters: false });
  for (const repayment of repayments) repayment.paymentDate = date;
  await em.flush();

  if (rebuildBankChain) {
    await rebuildBankChain();
  } else if (opening) {
    const rows = await loadChainRows(em, account, { transactionDate: { $ne: null } });
    const tail = accumulateChain(rows, opening);
    account.balance = tail.balance;
    account.appuserCurrencyBalance = tail.appuserCurrencyBalance;
    if (tail.appuserCurrencyBalance === null) account.fxStatus = FxStatus.MISSING;
  }

  await logChange({
    transactionDate: { from: previous.toISOString(), to: date.toISOString() },
    ...bankDateChange,
    ...(row.settlementAmount === amountBefore ? {} : { settlementAmount: { from: amountBefore ?? null, to: row.settlementAmount ?? null } }),
  });
}
