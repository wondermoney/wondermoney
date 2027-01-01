import { createHash } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/core';
import { currencyDecimals } from '@wondermoney/shared';

import { TENANT_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import { FxStatus, SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { accountAccessOf, type AccountActor, canWrite } from '@service/account/account-access';
import { visibleAccountToPersonSql } from '@service/account/account-visibility-sql';
import { rateScope } from '@service/currency/exchange-rate';
import { BadRequestError, ConflictError, ERROR_CODE } from '@utils/errors';
import { big, moneyEquals, toNumber } from '@utils/money';

import { chainAccountAmount, chainAppuserAmount, isBankLinkedAccount, isForeignToAccount, recalculateChainFromAccountBalance } from './balance-chain.service';
import { canBeRestated, convertForOwner } from './foreign-settlement.service';
import { detachManualPair } from './manual-transfer-unlink.service';
import { suggestedAmount, transferRate } from './received-amount';
import { TransactionAuditService } from './transaction-audit.service';
import { isBankSyncedTransaction } from './transaction-deletion.service';
import { addedEntryOf } from './transaction-lock';
import { reconcileSplitsWithAmount } from './transaction-split.service';

/**
 * What becomes of the entry added to a manual account for a transfer (`ManualTransferRole.CREATED`)
 * when the amount of its payment changes. An edit, a bank sync, a match with the bank's copy and a better
 * rate for an estimated amount (`restateAccount`) call {@link followPayment} once they have written it, in
 * the same database transaction, so the two are saved together or not at all.
 *
 * {@link canFollow} is the whole rule. After a sync, a match or a better rate, an entry that can't follow stays as it is.
 * After an edit, {@link followOrAsk} asks the person who made it, if they can see the entry's account and their
 * client says that it can ask; {@link questionFor} is what they may answer.
 *
 * The entry follows whoever changes the payment, also a member who can't change or see its account. This is
 * the only place that changes an amount, and with it a balance, on such an account: the two rows are one
 * transfer, and half of it would be wrong. Ending a pair only clears its links there, or gives a deposit
 * its type back (`detachManualPair`). So the rows are read with the household stated and no member's view, and
 * nothing here is logged: the account's people find the change in the entry's history. That tells them the
 * payment's new amount, so an entry follows only while some member can see both accounts ({@link seenTogether}).
 */

export const PAIRED_ENTRY_SOURCE = 'paired-entry';

export type EntryAnswer = 'delete' | 'keep' | 'update';

/** Why an entry can't follow by itself, as the question names it (`details.reason`). */
type StayReason = 'account_closed' | 'account_connected' | 'amount_differs' | 'currency' | 'linked' | 'read_only' | 'transfer_ends';

/** Who a change is recorded as when no person made it. */
type UnattendedActor = TransactionAuditActorType.SYNC | TransactionAuditActorType.SYSTEM;

/** What the request says about the entry. */
export interface EntryReply {
  /** What the entry's account received, for `update` in another currency. */
  amount?: number;
  answer?: EntryAnswer;
  /** Whether the client can ask the person. One that can't has the edit saved, and the entry stays. */
  asks?: boolean;
  /** The question answered (`details.question`), so an answer to another one is not applied. */
  question?: string;
}

/** A payment whose amount changed, and its entry as an entity manager of the household reads it. */
interface MovedPayment {
  before: PaymentAmount;
  entry: Transaction;
  now: PaymentAmount;
  own: EntityManager;
  payment: Transaction;
  tenantKey: number;
}

/** A payment's signed amount and its currency, before or after a change. */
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
async function canFollow({ before, entry, now, own, payment, tenantKey }: MovedPayment): Promise<boolean> {
  const account = entry.accountKey;
  const currency = entry.settlementCurrencyKey?.currencyKey;
  if (currency === undefined || currency !== before.currencyKey || currency !== now.currencyKey || isForeignToAccount(entry)) return false;
  if (before.amount === null || now.amount === null || now.amount >= 0) return false;
  if (entry.settlementAmount == null || !moneyEquals(entry.settlementAmount, -before.amount)) return false;
  if (!account || account.deletedAt || account.closed || isBankLinkedAccount(account)) return false;
  if (!payment.accountKey || !(await seenTogether(own, tenantKey, payment.accountKey.accountKey, account.accountKey))) return false;
  return canBeRestated(own, entry);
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

/** The entry added for `payment`, when the payment's amount is no longer the one `before`; null without one. */
async function movedPayment(em: EntityManager, payment: Transaction, before: PaymentAmount, now = paymentAmountOf(payment)): Promise<MovedPayment | null> {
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
  return { before, entry, now, own, payment, tenantKey };
}

/**
 * Bring the entry added for `payment` to the amount the payment now has, when it can follow by itself.
 * Returns the key of the entry's account when it was brought there, and null when it stays. The caller holds
 * the locks on both accounts and both rows (`addedEntryOf`), and passes the member who changed the payment,
 * or nobody for a bank sync or, as `unattended` then says, for the system.
 */
export async function followPayment(em: EntityManager, payment: Transaction, before: PaymentAmount, actorAppuserKey?: number, unattended: UnattendedActor = TransactionAuditActorType.SYNC): Promise<null | number> {
  const moved = await movedPayment(em, payment, before);
  if (!moved || !(await canFollow(moved))) return null;
  await follow(moved, actorAppuserKey, unattended);
  return moved.entry.accountKey?.accountKey ?? null;
}

/** Give the entry the payment's amount, once {@link canFollow} says it can take it. */
async function follow(moved: MovedPayment, actorAppuserKey?: number, unattended?: UnattendedActor): Promise<void> {
  if (moved.now.amount !== null) await writeEntry(moved, { actorAppuserKey, amount: -moved.now.amount, unattended });
}

/**
 * {@link followPayment} for a person's edit, which asks what to do with an entry that can't follow: it
 * refuses with 409 `transfer_decision_required`, and the caller's transaction undoes the edit. Someone
 * who can't see the entry's account is never asked, and their edit is saved as for a payment without one.
 *
 * Everything is read again under the locks. An answer counts only for the question it was given to, so
 * when the payment, the entry or what the person may do has changed since, they are asked again. When the
 * entry can follow by itself by now, it does, unless they said to keep it: that is never overridden.
 * Returns the entry the person asked to delete.
 */
export async function followOrAsk(em: EntityManager, payment: Transaction, before: PaymentAmount, actor: AccountActor, reply: EntryReply): Promise<null | Transaction> {
  const moved = await movedPayment(em, payment, before);
  if (!moved) return null;
  const account = moved.entry.accountKey;
  const access = account ? await accountAccessOf(em, account.accountKey, actor) : null;
  // Someone who can't see the entry has nothing to say about it.
  const answer = access ? reply.answer : undefined;
  if (await canFollow(moved)) {
    if (answer === 'update' && reply.amount !== undefined) throw sameCurrency();
    if (answer !== 'keep') await follow(moved, actor.appuserKey);
    return null;
  }
  // One that neither asks nor answers a question is an older client, or a program: the entry stays.
  const canAsk = reply.asks || reply.question !== undefined || answer === 'update';
  if (!account || !access || !canAsk || holdsAlready(moved)) return null;

  const { answers, id, reason } = await questionFor(moved, canWrite(access));
  if (answer === undefined || reply.question !== id || !answers.includes(answer)) {
    throw new ConflictError('What should happen to the added transaction?', ERROR_CODE.TRANSFER_DECISION_REQUIRED, await detailsOf(moved, account, { answers, id, reason }));
  }
  // The pair is over. For a new amount the edit has undone the transfer by now (`endsTransfer`). Left are a new
  // date that works the amount out to 0, and a request that also pairs the payment again, which is refused next.
  if (reason === 'transfer_ends') return detachManualPair(em, actor, payment, answer === 'delete' ? 'delete' : 'keep');
  if (answer === 'update') await updateEntry(moved, account, actor.appuserKey, reply.amount);
  await em.flush();
  return null;
}

/**
 * Whether the person answered that the amount `now`, none or money in, ends the transfer. Read before the
 * amount is written: the edit then first undoes the transfer, as "not a transfer" does. That leaves the same
 * payment and history as undoing any transfer and changing its amount in one save, so a member who can't see
 * the entry's account learns nothing about it. An outdated answer is left to {@link followOrAsk}.
 */
export async function endsTransfer(em: EntityManager, payment: Transaction, { before, now }: { before: PaymentAmount; now: PaymentAmount }, actor: AccountActor, { answer, question }: EntryReply): Promise<boolean> {
  if (now.amount === null || now.amount < 0 || answer === undefined || question === undefined) return false;
  const moved = await movedPayment(em, payment, before, now);
  const account = moved?.entry.accountKey;
  const access = account ? await accountAccessOf(em, account.accountKey, actor) : null;
  if (!moved || !access) return false;
  const { answers, id, reason } = await questionFor(moved, canWrite(access));
  return reason === 'transfer_ends' && question === id && answers.includes(answer);
}

/** Whether the entry already has the payment's new amount, as after both were corrected by hand: nothing to ask. */
const holdsAlready = ({ entry, now }: MovedPayment) =>
  now.amount !== null && now.amount < 0 && entry.settlementAmount != null && entry.settlementCurrencyKey?.currencyKey === now.currencyKey && moneyEquals(entry.settlementAmount, -now.amount);

/** What a person may answer for an entry that can't follow by itself, and why it can't. */
async function questionFor(moved: MovedPayment, writable: boolean): Promise<{ answers: EntryAnswer[]; id: string; reason: StayReason }> {
  const { before, entry, now } = moved;
  const reason = await stayReason(moved, writable);
  let answers: EntryAnswer[] = ['keep'];
  if ((reason === 'amount_differs' || reason === 'currency') && !isForeignToAccount(entry)) answers = ['update', 'keep'];
  // Undo offers it for an entry the person can change; one that something else counts on is not theirs to drop here.
  else if (reason === 'transfer_ends' && writable && await canBeRestated(moved.own, entry)) answers = ['keep', 'delete'];
  const asked = [entry.transactionKey, amountText(entry.settlementAmount), entry.settlementCurrencyKey?.currencyKey, amountText(before.amount), before.currencyKey, amountText(now.amount), now.currencyKey, reason, answers];
  return { answers, id: createHash('sha256').update(JSON.stringify(asked)).digest('hex').slice(0, 32), reason };
}

async function stayReason({ entry, now, own }: MovedPayment, writable: boolean): Promise<StayReason> {
  const account = entry.accountKey;
  if (now.amount === null || now.amount >= 0) return 'transfer_ends';
  if (account?.closed) return 'account_closed';
  if (account && isBankLinkedAccount(account) || isBankSyncedTransaction(entry)) return 'account_connected';
  if (!(await canBeRestated(own, entry))) return 'linked';
  if (!writable) return 'read_only';
  return entry.settlementCurrencyKey?.currencyKey === now.currencyKey ? 'amount_differs' : 'currency';
}

/** The question as the refusal's details, which are texts. The amounts are signed. */
async function detailsOf(moved: MovedPayment, account: Account, { answers, id, reason }: Awaited<ReturnType<typeof questionFor>>): Promise<Record<string, string>> {
  const { entry, now, payment } = moved;
  const received = reason === 'currency' ? (await expectedAmount(moved, account)).amount : null;
  return {
    answers: answers.join(','),
    entryAmount: amountText(entry.settlementAmount),
    entryCurrency: entry.settlementCurrencyKey?.code ?? account.currencyKey.code,
    paymentAmount: amountText(now.amount),
    paymentCurrency: payment.settlementCurrencyKey?.code ?? '',
    question: id,
    reason,
    ...(received === null ? {} : { suggestedAmount: amountText(received) }),
  };
}

const amountText = (amount: null | number | undefined) => (amount == null ? '' : big(amount).toString());

/** What the entry's account received of the payment as it is now, worked out as when the transfer was made. */
async function expectedAmount({ now, own, payment, tenantKey }: MovedPayment, account: Account) {
  const { settlementCurrencyKey: currency, transactionDate: date } = payment;
  if (now.amount === null || !currency) return { amount: null, differentCurrency: true };
  return suggestedAmount(own, { amount: -now.amount, currency, date: date ?? new Date() }, account, tenantKey);
}

/** An amount received was sent for an entry that takes the payment's own. */
const sameCurrency = () => new BadRequestError('The two accounts use the same currency, so the incoming transaction takes the payment\'s amount');

/** Give an entry the person decided to update the payment's amount, or in another currency the amount `received`. */
async function updateEntry(moved: MovedPayment, account: Account, actorAppuserKey: number, received?: number): Promise<void> {
  const { now, payment } = moved;
  if (now.amount === null) return;
  const { amount: expected, differentCurrency } = await expectedAmount(moved, account);
  if (!differentCurrency && received !== undefined) throw sameCurrency();
  const amount = differentCurrency ? received : expected;
  if (amount == null || amount <= 0) throw new BadRequestError('Enter the amount received');
  if (differentCurrency && !big(amount).round(currencyDecimals(account.currencyKey.code)).eq(amount)) throw new BadRequestError('Enter an amount in the destination currency');
  const rate = differentCurrency ? transferRate(amount, -now.amount) : null;
  payment.transferExchangeRate = rate;
  moved.entry.transferExchangeRate = rate;
  await writeEntry(moved, { actorAppuserKey, amount });
}

/** Write the entry's amount as though it had been added with it, and the balances of its account from there on. */
async function writeEntry({ entry, own: em, tenantKey }: MovedPayment, { actorAppuserKey, amount, unattended = TransactionAuditActorType.SYNC }: { actorAppuserKey?: number; amount: number; unattended?: UnattendedActor }): Promise<void> {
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
  const by = { actorAppuserKey: actorAppuserKey ?? null, actorType: actorAppuserKey === undefined ? unattended : TransactionAuditActorType.USER, source: PAIRED_ENTRY_SOURCE };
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
