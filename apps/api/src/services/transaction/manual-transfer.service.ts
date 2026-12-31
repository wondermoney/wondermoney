import type { EntityManager } from '@mikro-orm/core';
import { currencyDecimals } from '@wondermoney/shared';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import type { Currency } from '@entity/Currency';
import { ManualTransferRole, Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { type AccountActor, assertAccountWritable, visibleAccountWhere, writableAccountKeys } from '@service/account/account-access';
import { convertWithStatus, rateScope } from '@service/currency/exchange-rate';
import { BadRequestError, ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';
import { big, toNumber } from '@utils/money';

import { isBankLinkedAccount } from './balance-chain.service';
import { changeIncomingType } from './manual-transfer-unlink.service';
import { transactionCreationService } from './transaction-creation.service';
import { lockAccounts, lockTransactionRows } from './transaction-lock';
import { dayOf, TRANSFER_MATCH_WINDOW_DAYS, withinFxTolerance } from './transfer-matching.service';

interface PreviewChanges {
  transactionDate?: Date;
  updatedAmount?: number;
}

interface StoredLink {
  /** The other row's account, which the actor may not see: only ever compared, never answered. */
  accountKey: null | number;
  role: ManualTransferRole | null;
}

async function destinationAccount(em: EntityManager, actor: AccountActor, accountKey: number) {
  const account = await em.findOne(Account, {
    $and: [visibleAccountWhere(actor.appuserKey), { accountKey, deletedAt: null, tenantKey: { tenantKey: actor.tenantKey } }],
  }, { populate: ['currencyKey'], refresh: true });
  if (!account) throw new NotFoundError('Transfer destination not found');
  return account;
}

/**
 * The row's link as stored, read with the household stated: under the tenant filter MikroORM empties
 * a reference to a row on an account the actor cannot see, and the transfer would look unlinked.
 */
async function storedLink(em: EntityManager, tenantKey: number, transactionKey: number): Promise<null | StoredLink> {
  const [row] = await em.getConnection().execute<{ account: null | number; partner: null | number; role: ManualTransferRole | null }[]>(
    `select row.transfer_counterpart_key as partner, row.manual_transfer_role as role, partner.account_key as account
       from "transaction" row left join "transaction" partner on partner.transaction_key = row.transfer_counterpart_key and partner.tenant_key = row.tenant_key
      where row.tenant_key = ? and row.transaction_key = ?`,
    [tenantKey, transactionKey], 'all', em.getTransactionContext(),
  );
  return row?.partner == null ? null : { accountKey: row.account, role: row.role };
}

/** Whether a pair a person made can give way to one with another account: they can change both its sides, so they are asked about the entry it leaves. */
async function canRedirect(em: EntityManager, actor: AccountActor, link: StoredLink, accountKey: number): Promise<boolean> {
  return link.role === ManualTransferRole.OUTGOING && link.accountKey !== null && link.accountKey !== accountKey
    && (await writableAccountKeys(em, [link.accountKey], actor)).has(link.accountKey);
}

/** Refuse to add the other side of a transfer that has one, before anything of the request is written. */
export async function assertCanPairIncoming(em: EntityManager, actor: AccountActor, transactionKey: number, accountKey: number): Promise<void> {
  const link = await storedLink(em, actor.tenantKey, transactionKey);
  if (!link || isPairedWith(link, accountKey) || await canRedirect(em, actor, link, accountKey)) return;
  throw alreadyLinked();
}

const alreadyLinked = () => new ConflictError('This transfer is already linked');
const isPairedWith = (link: StoredLink, accountKey: number) => link.role === ManualTransferRole.OUTGOING && link.accountKey === accountKey;

async function suggestedAmount(em: EntityManager, sent: { amount: number; currency: Currency; date: Date }, account: Account, tenantKey: number) {
  if (account.currencyKey.currencyKey === sent.currency.currencyKey) return { amount: sent.amount, differentCurrency: false };
  const conversion = await convertWithStatus(em, sent.amount, sent.currency, account.currencyKey, sent.date, rateScope(tenantKey));
  const converted = conversion.amount === null ? null : toNumber(big(conversion.amount), currencyDecimals(account.currencyKey.code));
  return { amount: converted, differentCurrency: true };
}

/** What left, once it can have an incoming side: a dated amount going out, in a known currency. */
function sentBy(row: Transaction, draft?: PreviewChanges) {
  const date = draft?.transactionDate ?? row.transactionDate;
  if (!date || !row.accountKey || !row.settlementCurrencyKey || !(Number(row.settlementAmount) < 0)) return null;
  return { amount: Math.abs(draft?.updatedAmount ?? Number(row.settlementAmount)), currency: row.settlementCurrencyKey, date };
}

/** A read never reserves an account or a rate. Recheck both under lock when saving. */
export async function transferPreview(em: EntityManager, actor: AccountActor, transactionKey: number, accountKey: number, draft?: PreviewChanges) {
  const row = await em.findOne(Transaction, { deletedAt: null, tenantKey: { tenantKey: actor.tenantKey }, transactionKey }, { filters: { [HIDDEN_FILTER]: false }, populate: ['settlementCurrencyKey'] });
  if (!row) throw new NotFoundError('Transaction not found');
  const account = await destinationAccount(em, actor, accountKey);
  const link = await storedLink(em, actor.tenantKey, transactionKey);
  if (accountKey === row.accountKey?.accountKey || (link && !(await canRedirect(em, actor, link, accountKey)))) return { kind: 'unavailable' };
  if (isBankLinkedAccount(account)) return { kind: 'bank' };
  const sent = sentBy(row, draft);
  if (!sent || account.closed || !(await writableAccountKeys(em, [accountKey], actor)).has(accountKey)) return { kind: 'unavailable' };
  return { ...await suggestedAmount(em, sent, account, actor.tenantKey), currency: account.currencyKey.code, kind: 'manual' };
}

/** The matching lock serializes explicit links with inferred pairs. Take all account locks before any row. */
export async function lockPairAccounts(em: EntityManager, tenantKey: number, source: Transaction, destinationKey?: number) {
  const accountKeys = [source.accountKey?.accountKey, destinationKey];
  const counterpart = await em.findOne(Transaction, { tenantKey: { tenantKey }, transferCounterpartKey: { transactionKey: source.transactionKey } }, { fields: ['accountKey'], filters: false });
  if (counterpart) accountKeys.push(counterpart.accountKey?.accountKey);
  await lockAccounts(em, tenantKey, accountKeys.filter((key): key is number => key !== undefined));
}

/**
 * The booked, unlinked row already on the account that is the other side, by the rule matching pairs
 * rows by (`transfer-matching.service.ts`): within its window of days, of the amount to the cent, or
 * within its tolerance across currencies, and the only closest one. Several as close, or a hidden one,
 * which is never re-typed silently, are for the person to look at.
 */
async function incomingAlreadyThere(em: EntityManager, tenantKey: number, account: Account, expected: { amount: number; date: Date; differentCurrency: boolean }): Promise<null | Transaction> {
  const day = dayOf(expected.date);
  const inWindow = await em.find(Transaction, {
    accountKey: account, deletedAt: null, settlementAmount: { $gt: 0 }, settlementCurrencyKey: account.currencyKey, tenantKey: { tenantKey },
    transactionDate: { $gte: dayStart(day - TRANSFER_MATCH_WINDOW_DAYS), $lt: dayStart(day + TRANSFER_MATCH_WINDOW_DAYS + 1) }, transactionStatusKey: { name: 'BOOKED' },
    transactionTypeKey: { name: { $in: ['DEPOSIT', 'TRANSFER_IN'] } }, transferCounterpartKey: null,
  }, { filters: false, populate: ['transactionTypeKey'], refresh: true });
  const candidates = inWindow.flatMap((row) => {
    const received = Number(row.settlementAmount);
    const same = expected.differentCurrency ? withinFxTolerance(expected.amount, received) : big(received).eq(expected.amount);
    return same && row.transactionDate ? [{ distance: Math.abs(dayOf(row.transactionDate) - day), row }] : [];
  });
  const best = Math.min(...candidates.map((candidate) => candidate.distance));
  const [closest, ...others] = candidates.filter((candidate) => candidate.distance === best);
  if (others.length > 0 || closest?.row.hidden) throw new ConflictError('Check the destination for matching deposits', ERROR_CODE.TRANSFER_MATCH_REVIEW);
  return closest?.row ?? null;
}

const dayStart = (day: number) => new Date(day * 24 * 60 * 60 * 1000);

/** Link the transfer to its other side on a manual account, adding it when it isn't there. Call under the matching lock. */
export async function pairIncoming(em: EntityManager, actor: AccountActor, source: Transaction, accountKey: number, received?: number) {
  const account = await destinationAccount(em, actor, accountKey);
  await assertAccountWritable(em, account, actor);
  if (account.closed || isBankLinkedAccount(account)) throw new BadRequestError('Choose an open manual account');
  const sent = sentBy(source);
  if (source.transactionTypeKey?.name !== 'TRANSFER_OUT' || !sent || source.accountKey?.accountKey === accountKey) {
    throw new BadRequestError('Only a dated outgoing transfer can add an incoming transaction to another account');
  }
  const tenantKey = actor.tenantKey;
  const link = await storedLink(em, tenantKey, source.transactionKey);
  if (link) {
    if (isPairedWith(link, accountKey)) return;
    throw alreadyLinked();
  }
  const estimate = await suggestedAmount(em, sent, account, tenantKey);
  const amount = received ?? estimate.amount;
  if (amount === null || amount <= 0 || (!estimate.differentCurrency && amount !== estimate.amount)) throw new BadRequestError('Enter the amount received');
  if (estimate.differentCurrency && !big(amount).round(currencyDecimals(account.currencyKey.code)).eq(amount)) {
    throw new BadRequestError('Enter an amount in the destination currency');
  }
  const match = await incomingAlreadyThere(em, tenantKey, account, { amount, date: sent.date, differentCurrency: estimate.differentCurrency });
  let incoming: Transaction;
  let role = ManualTransferRole.CREATED;
  if (match) {
    await lockTransactionRows(em, tenantKey, [match.transactionKey]);
    role = match.transactionTypeKey?.name === 'TRANSFER_IN' ? ManualTransferRole.MATCHED_TRANSFER : ManualTransferRole.MATCHED;
    incoming = match;
    await changeIncomingType(em, actor, match, 'TRANSFER_IN');
  } else {
    const type = await em.findOneOrFail(TransactionType, { name: 'TRANSFER_IN' });
    incoming = await transactionCreationService.createTransaction({
      accountId: accountKey, appuserKey: actor.appuserKey, enteredByHand: true,
      settlementAmount: amount, settlementCurrencyId: account.currencyKey.currencyKey,
      transactionDate: sent.date, transactionTypeId: type.transactionTypeKey,
    }, em);
  }
  const rate = estimate.differentCurrency ? toNumber(big(match?.settlementAmount ?? amount).div(sent.amount), 8) : null;
  source.transferCounterpartKey = incoming;
  source.manualTransferRole = ManualTransferRole.OUTGOING;
  source.transferExchangeRate = rate;
  incoming.transferCounterpartKey = source;
  incoming.manualTransferRole = role;
  incoming.transferExchangeRate = rate;
  await em.flush();
}
