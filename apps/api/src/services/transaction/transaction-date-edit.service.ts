import type { EntityManager } from '@mikro-orm/core';

import type { Account } from '@entity/Account';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { FxStatus, type Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { rateScope } from '@service/currency/exchange-rate';
import { assertRepaymentsStayCovered } from '@service/loan/loan-repayment-validity';
import { BadRequestError } from '@utils/errors';

import { accumulateChain, isBankLinkedAccount, loadChainRows, recalculateChainFromAccountBalance, wholeChainOpening } from './balance-chain.service';
import { isWorkedOut, resettleForDate } from './foreign-settlement.service';
import { TransactionAuditService } from './transaction-audit.service';
import { reconcileSplitsWithAmount } from './transaction-split.service';

/** Manual rows have an account and no provider or file-import identity. */
export function canEditTransactionDate(row: Pick<Transaction, 'accountKey' | 'descriptionDirty' | 'enableBankingTransactionId' | 'externalTransactionId' | 'nordigenInternalTransactionId' | 'transactionDate'>): boolean {
  return row.accountKey != null && row.transactionDate != null && row.enableBankingTransactionId == null
    && row.externalTransactionId == null && row.nordigenInternalTransactionId == null && row.descriptionDirty == null;
}

/**
 * Called in the transaction that owns the account and transaction row locks. Transfer matching is
 * the caller's, once that transaction has committed (`rematchTransfersAfterEdit` over the old and
 * new dates), so a matching failure never undoes the date.
 */
export async function editTransactionDate(em: EntityManager, input: { account: Account; actorKey: number; date: Date; row: Transaction; tenantKey: number }): Promise<void> {
  const { account, actorKey, date, row, tenantKey } = input;
  const previous = row.transactionDate;
  if (!previous || !canEditTransactionDate(row)) throw new BadRequestError('Only manual transactions can change date');
  if (previous.getTime() === date.getTime()) return;

  // Capture the opening before changing the FX amount or moving the row. The manual
  // account's tail can change in the owner's currency if the new day has a different rate.
  const bankLinked = isBankLinkedAccount(account);
  const opening = bankLinked ? null : wholeChainOpening(account, await loadChainRows(em, account, { transactionDate: { $ne: null } }));
  await em.populate(account, ['currencyKey'], { filters: false });
  const scope = rateScope(tenantKey);
  const workedOut = await isWorkedOut(em, row, scope);
  const amountBefore = row.settlementAmount;
  // Keep the original ingest fingerprint. Some older statement rows have no separate file ID.
  row.transactionDate = date;
  await resettleForDate(em, row, account, date, workedOut, scope);
  // Another day's rate can leave less than the loan repayment it is linked to.
  if (row.settlementAmount !== amountBefore) await assertRepaymentsStayCovered(em, row, tenantKey);
  if (row.settlementAmount !== amountBefore) await reconcileSplitsWithAmount(em, row, { actorAppuserKey: actorKey, actorType: TransactionAuditActorType.USER, source: 'transaction-date-edit' }, { sameMoney: true });
  const repayments = await em.find(LoanRepaymentLink, { deletedAt: null, tenantKey: { tenantKey }, transactionKey: row }, { filters: false });
  for (const repayment of repayments) repayment.paymentDate = date;
  await em.flush();

  if (bankLinked) {
    await recalculateChainFromAccountBalance(em, account);
  } else if (opening) {
    const rows = await loadChainRows(em, account, { transactionDate: { $ne: null } });
    const tail = accumulateChain(rows, opening);
    account.balance = tail.balance;
    account.appuserCurrencyBalance = tail.appuserCurrencyBalance;
    if (tail.appuserCurrencyBalance === null) account.fxStatus = FxStatus.MISSING;
  }

  await TransactionAuditService.log(em, {
    accountKey: account.accountKey,
    actorAppuserKey: actorKey,
    actorType: TransactionAuditActorType.USER,
    appuserKey: row.appuserKey?.appuserKey ?? actorKey,
    changes: {
      transactionDate: { from: previous.toISOString(), to: date.toISOString() },
      ...(row.settlementAmount === amountBefore ? {} : { settlementAmount: { from: amountBefore ?? null, to: row.settlementAmount ?? null } }),
    },
    eventType: TransactionAuditEventType.USER_EDIT,
    source: 'transaction-date-edit',
    tenantKey,
    transactionKey: row.transactionKey,
  }, { flush: false });
}
