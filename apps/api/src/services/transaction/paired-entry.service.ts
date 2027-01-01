import type { EntityManager } from '@mikro-orm/core';

import { TENANT_FILTER } from '@app/database/filters/tenant-filter';
import { FxStatus, SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { visibleAccountToPersonSql } from '@service/account/account-visibility-sql';
import { rateScope } from '@service/currency/exchange-rate';
import { moneyEquals, toNumber } from '@utils/money';

import { chainAccountAmount, chainAppuserAmount, isBankLinkedAccount, isForeignToAccount, recalculateChainFromAccountBalance } from './balance-chain.service';
import { canBeRestated, convertForOwner } from './foreign-settlement.service';
import { TransactionAuditService } from './transaction-audit.service';
import { addedEntryOf } from './transaction-lock';
import { reconcileSplitsWithAmount } from './transaction-split.service';

/**
 * What becomes of the entry added to a manual account for a transfer (`ManualTransferRole.CREATED`)
 * when the amount of its payment changes. An edit, a bank sync and a match with the bank's copy call
 * {@link followPayment} once they have written it, in the same database transaction, so the two are saved
 * together or not at all. An estimated amount that the rate job or a recalculation works out again does not
 * call it yet (`restateForeignRows`, issue #2577): there the entry stays behind.
 *
 * {@link canFollow} is the whole rule. An entry that can't follow stays as it is, and the outcome says so.
 *
 * The entry follows whoever changes the payment, also a member who can't change or see its account. This is
 * the only place that changes an amount, and with it a balance, on such an account: the two rows are one
 * transfer, and half of it would be wrong. Ending a pair only clears its links there, or gives a deposit
 * its type back (`detachManualPair`). So the rows are read with the household stated and no member's view, and
 * nothing here is logged: the account's people find the change in the entry's history. That tells them the
 * payment's new amount, so an entry follows only while some member can see both accounts ({@link seenTogether}).
 */

export const PAIRED_ENTRY_SOURCE = 'paired-entry';

/** A payment's signed amount and its currency, as they were before a change. */
/** What became of the entry of a payment whose amount changed. */
export interface FollowOutcome {
  /** The entry's account, which the person making the change may not see. */
  accountKey: number;
  followed: boolean;
}

export interface PaymentAmount {
  amount: null | number;
  currencyKey: null | number;
}

/** Read this before the first write to the payment. */
export function paymentAmountOf(payment: Pick<Transaction, 'settlementAmount' | 'settlementCurrencyKey'>): PaymentAmount {
  return { amount: payment.settlementAmount == null ? null : toNumber(payment.settlementAmount), currencyKey: payment.settlementCurrencyKey?.currencyKey ?? null };
}

/** Whether two amounts are the same money. The same number in two currencies is not. */
export function isSameAmount(a: PaymentAmount, b: PaymentAmount): boolean {
  return a.currencyKey === b.currencyKey && (a.amount === null || b.amount === null ? a.amount === b.amount : moneyEquals(a.amount, b.amount));
}

/**
 * Whether the entry takes the payment's new amount: nobody has changed it, so it still holds what the
 * payment did, in the same currency; the payment is still money going out; the entry's account still takes
 * entries; and somebody sees both accounts. One a bank has sent since, or that a refund, a loan repayment
 * or an expense group counts on, keeps its amount too.
 */
async function canFollow(em: EntityManager, payment: Transaction, entry: Transaction, { before, tenantKey }: { before: PaymentAmount; tenantKey: number }): Promise<boolean> {
  const now = paymentAmountOf(payment);
  const account = entry.accountKey;
  const currency = entry.settlementCurrencyKey?.currencyKey;
  if (currency === undefined || currency !== before.currencyKey || currency !== now.currencyKey || isForeignToAccount(entry)) return false;
  if (before.amount === null || now.amount === null || now.amount >= 0) return false;
  if (entry.settlementAmount == null || !moneyEquals(entry.settlementAmount, -before.amount)) return false;
  if (!account || account.deletedAt || account.closed || isBankLinkedAccount(account)) return false;
  if (!payment.accountKey || !(await seenTogether(em, tenantKey, payment.accountKey.accountKey, account.accountKey))) return false;
  return canBeRestated(em, entry);
}

/**
 * Whether an active member of the household can see both accounts. A share can be taken back after the
 * transfer was made; then nobody is told on one account what changes on the other.
 */
async function seenTogether(em: EntityManager, tenantKey: number, paidFrom: number, paidTo: number): Promise<boolean> {
  const [row] = await em.getConnection().execute<{ seen: boolean }[]>(
    `select exists (
       select 1 from "appuser_tenant" member
         join "account" source on source.account_key = ? and source.tenant_key = member.tenant_key
         join "account" destination on destination.account_key = ? and destination.tenant_key = member.tenant_key
        where member.tenant_key = ? and member.record_active = true and member.deleted_at is null
          and ${visibleAccountToPersonSql('source', 'member')} and ${visibleAccountToPersonSql('destination', 'member')}
     ) as seen`,
    [paidFrom, paidTo, tenantKey],
    'all',
    em.getTransactionContext(),
  );
  return row?.seen === true;
}

/**
 * Bring the entry added for `payment` to the amount the payment now has, when it can follow. Null when the
 * amount is the same as `before`, or no entry was added. The caller holds the locks on both accounts and
 * both rows (`addedEntryOf`), and passes the member who changed the payment, or nobody for a bank sync.
 */
export async function followPayment(em: EntityManager, payment: Transaction, before: PaymentAmount, actorAppuserKey?: number): Promise<FollowOutcome | null> {
  const now = paymentAmountOf(payment);
  const tenantKey = payment.tenantKey?.tenantKey;
  if (tenantKey === undefined || payment.deletedAt || isSameAmount(before, now)) return null;
  const added = await addedEntryOf(em, tenantKey, payment.transactionKey);
  if (!added) return null;

  // The rows of the entry's account, whoever makes the change: under the member's view a private one looks empty.
  const own = em.fork({ clear: true, keepTransactionContext: true });
  own.setFilterParams(TENANT_FILTER, {});
  const entry = await own.findOneOrFail(Transaction, { tenantKey: { tenantKey }, transactionKey: added.transactionKey }, {
    filters: false, populate: ['accountKey.currencyKey', 'appuserCurrencyKey', 'settlementCurrencyKey'],
  });
  const followed = await canFollow(own, payment, entry, { before, tenantKey });
  if (followed && now.amount !== null) await writeEntry(own, entry, { actorAppuserKey, amount: -now.amount, tenantKey });
  return { accountKey: added.accountKey, followed };
}

/** Write the entry's amount as though it had been added with it, and the balances of its account from there on. */
async function writeEntry(em: EntityManager, entry: Transaction, { actorAppuserKey, amount, tenantKey }: { actorAppuserKey?: number; amount: number; tenantKey: number }): Promise<void> {
  const account = entry.accountKey;
  if (!account) return;
  const was = { balance: entry.balance ?? null, settlementAmount: entry.settlementAmount ?? null };
  const previous = { appuserSettlementAmount: chainAppuserAmount(entry), settlementAmount: chainAccountAmount(entry) };
  // An entry edited back to the payment's amount is as it was added: no edit bounds the next one.
  Object.assign(entry, { editedSettlementAmount: null, settlementAmount: amount, settlementBasis: SettlementBasis.STATED, uneditedSettlementAmount: null });
  await convertForOwner(em, entry, entry.transactionDate ?? new Date(), rateScope(tenantKey));
  await em.flush();

  const { tail } = await recalculateChainFromAccountBalance(em, account, { previous, transactionKey: entry.transactionKey });
  if (tail) {
    account.balance = tail.balance;
    account.appuserCurrencyBalance = tail.appuserCurrencyBalance;
    if (tail.appuserCurrencyBalance === null) account.fxStatus = FxStatus.MISSING;
  }
  const by = { actorAppuserKey: actorAppuserKey ?? null, actorType: actorAppuserKey === undefined ? TransactionAuditActorType.SYNC : TransactionAuditActorType.USER, source: PAIRED_ENTRY_SOURCE };
  await reconcileSplitsWithAmount(em, entry, by);
  await TransactionAuditService.log(em, {
    ...by,
    accountKey: account.accountKey,
    appuserKey: entry.appuserKey?.appuserKey ?? actorAppuserKey ?? 0,
    changes: { balance: { from: was.balance, to: entry.balance ?? null }, settlementAmount: { from: was.settlementAmount, to: amount } },
    eventType: actorAppuserKey === undefined ? TransactionAuditEventType.SYSTEM_EDIT : TransactionAuditEventType.USER_EDIT,
    tenantKey,
    transactionKey: entry.transactionKey,
  }, { flush: false });
  await em.flush();
}
