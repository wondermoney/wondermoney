import type { EntityManager } from '@mikro-orm/core';
import { currencyDecimals } from '@wondermoney/shared';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { ManualTransferRole, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import { type AccountActor, assertAccountWritable, visibleAccountWhere, writableAccountKeys } from '@service/account/account-access';
import { convertWithStatus, rateScope } from '@service/currency/exchange-rate';
import { BadRequestError, ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';
import { big, toNumber } from '@utils/money';

import { isBankLinkedAccount } from './balance-chain.service';
import { TransactionAuditService } from './transaction-audit.service';
import { transactionCreationService } from './transaction-creation.service';
import { lockAccounts, lockTransactionRows } from './transaction-lock';

export type PairedEntryChoice = 'delete' | 'keep';

interface PreviewChanges {
  transactionDate?: Date;
  updatedAmount?: number;
}

async function destinationAccount(em: EntityManager, actor: AccountActor, accountKey: number) {
  const account = await em.findOne(Account, {
    $and: [visibleAccountWhere(actor.appuserKey), { accountKey, deletedAt: null, tenantKey: actor.tenantKey }],
  }, { populate: ['currencyKey'], refresh: true });
  if (!account) throw new NotFoundError('Transfer destination not found');
  return account;
}

async function suggestedAmount(em: EntityManager, row: Transaction, account: Account, tenantKey: number, draft?: PreviewChanges) {
  if (!row.transactionDate || !row.settlementCurrencyKey || !(Number(row.settlementAmount) < 0)) {
    throw new BadRequestError('Only a dated outgoing payment can add an incoming transfer');
  }
  const amount = Math.abs(draft?.updatedAmount ?? Number(row.settlementAmount));
  if (account.currencyKey.currencyKey === row.settlementCurrencyKey.currencyKey) return { amount, differentCurrency: false };
  const conversion = await convertWithStatus(em, amount, row.settlementCurrencyKey, account.currencyKey, draft?.transactionDate ?? row.transactionDate, rateScope(tenantKey));
  const converted = conversion.amount === null ? null : toNumber(big(conversion.amount), currencyDecimals(account.currencyKey.code));
  return { amount: converted, differentCurrency: true };
}

/** A read never reserves an account or a rate. Recheck both under lock when saving. */
export async function transferPreview(em: EntityManager, actor: AccountActor, transactionKey: number, accountKey: number, draft?: PreviewChanges) {
  const row = await em.findOne(Transaction, { deletedAt: null, tenantKey: actor.tenantKey, transactionKey }, { filters: { [HIDDEN_FILTER]: false }, populate: ['settlementCurrencyKey'] });
  if (!row) throw new NotFoundError('Transaction not found');
  const account = await destinationAccount(em, actor, accountKey);
  if (row.transferCounterpartKey || accountKey === row.accountKey?.accountKey) return { kind: 'unavailable' };
  if (isBankLinkedAccount(account)) return { kind: 'bank' };
  if (account.closed || !(await writableAccountKeys(em, [accountKey], actor)).has(accountKey)) return { kind: 'unavailable' };
  return { ...await suggestedAmount(em, row, account, actor.tenantKey, draft), currency: account.currencyKey.code, kind: 'manual' };
}

/** The matching lock serializes explicit links with inferred pairs. Take all account locks before any row. */
export async function lockPairAccounts(em: EntityManager, tenantKey: number, source: Transaction, destinationKey?: number) {
  const accountKeys = [source.accountKey?.accountKey, destinationKey];
  const counterpart = await em.findOne(Transaction, { tenantKey, transferCounterpartKey: source.transactionKey }, { fields: ['accountKey'], filters: false });
  if (counterpart) accountKeys.push(counterpart.accountKey?.accountKey);
  await lockAccounts(em, tenantKey, accountKeys.filter((key): key is number => key !== undefined));
}

async function changeIncomingType(em: EntityManager, actor: AccountActor, row: Transaction, name: 'DEPOSIT' | 'TRANSFER_IN') {
  const previous = row.transactionTypeKey?.name;
  if (previous === name) return;
  row.transactionTypeKey = await em.findOneOrFail(TransactionType, { name });
  await TransactionAuditService.log(em, {
    accountKey: row.accountKey?.accountKey ?? null,
    actorAppuserKey: actor.appuserKey,
    actorType: TransactionAuditActorType.USER,
    appuserKey: row.appuserKey?.appuserKey ?? actor.appuserKey,
    changes: { transactionTypeKey: { from: previous ?? null, to: name } },
    eventType: TransactionAuditEventType.USER_EDIT,
    source: 'user-edit',
    tenantKey: actor.tenantKey,
    transactionKey: row.transactionKey,
  }, { flush: false });
}

/** Only an unlinked, booked deposit of exactly the received amount in the selected account qualifies. */
export async function pairIncoming(em: EntityManager, actor: AccountActor, source: Transaction, accountKey: number, received?: number) {
  const account = await destinationAccount(em, actor, accountKey);
  await assertAccountWritable(em, account, actor);
  if (account.closed || isBankLinkedAccount(account)) throw new BadRequestError('Choose an open manual account');
  if (source.transactionTypeKey?.name !== 'TRANSFER_OUT' || !source.transactionDate || source.accountKey?.accountKey === accountKey) {
    throw new BadRequestError('Only an outgoing transfer can add an incoming transaction to another account');
  }
  const tenantKey = actor.tenantKey;
  if (source.transferCounterpartKey) {
    if (source.manualTransferRole === ManualTransferRole.OUTGOING && source.transferDestinationAccountKey?.accountKey === accountKey) return;
    throw new ConflictError('This transfer is already linked');
  }
  const estimate = await suggestedAmount(em, source, account, tenantKey);
  const amount = received ?? estimate.amount;
  if (amount === null || amount <= 0 || (!estimate.differentCurrency && amount !== estimate.amount)) throw new BadRequestError('Enter the amount received');
  if (estimate.differentCurrency && !big(amount).round(currencyDecimals(account.currencyKey.code)).eq(amount)) {
    throw new BadRequestError('Enter an amount in the destination currency');
  }
  const date = source.transactionDate;
  const from = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const until = new Date(from);
  until.setUTCDate(until.getUTCDate() + 1);
  const matches = await em.find(Transaction, {
    accountKey: account, deletedAt: null, settlementAmount: amount, settlementCurrencyKey: account.currencyKey, tenantKey,
    transactionDate: { $gte: from, $lt: until }, transactionStatusKey: { name: 'BOOKED' },
    transactionTypeKey: { name: { $in: ['DEPOSIT', 'TRANSFER_IN'] } }, transferCounterpartKey: null,
  }, { filters: { [HIDDEN_FILTER]: false }, limit: 2, populate: ['transactionTypeKey'], refresh: true });
  // A hidden deposit can already account for the money. Never silently retype it or add a duplicate.
  if (matches.length > 1 || matches[0]?.hidden) throw new ConflictError('Check the destination for matching deposits', ERROR_CODE.TRANSFER_MATCH_REVIEW);
  const match = matches[0];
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
      transactionDate: date, transactionTypeId: type.transactionTypeKey,
    }, em);
  }
  const rate = estimate.differentCurrency ? toNumber(big(amount).div(Math.abs(Number(source.settlementAmount))), 8) : null;
  source.transferCounterpartKey = incoming;
  source.manualTransferRole = ManualTransferRole.OUTGOING;
  source.transferExchangeRate = rate;
  incoming.transferCounterpartKey = source;
  incoming.manualTransferRole = role;
  incoming.transferExchangeRate = rate;
  await em.flush();
}

/** Return only an added entry the caller explicitly asked to delete and has permission to remove. */
export async function detachManualPair(em: EntityManager, actor: AccountActor, source: Transaction, choice: PairedEntryChoice | undefined, deleting = new Set<number>()) {
  if (!source.manualTransferRole) return null;
  const partner = await em.findOne(Transaction, {
    deletedAt: null, tenantKey: actor.tenantKey, transferCounterpartKey: source.transactionKey,
  }, { filters: false, populate: ['accountKey', 'transactionTypeKey'], refresh: true });
  let remove: null | Transaction = null;
  if (partner) {
    const account = partner.accountKey;
    const writable = account && (await writableAccountKeys(em, [account.accountKey], actor)).has(account.accountKey);
    if (writable && !deleting.has(partner.transactionKey)) {
      if (partner.manualTransferRole === ManualTransferRole.CREATED) {
        if (!choice) throw new ConflictError('Keep or delete the added transaction?', ERROR_CODE.TRANSFER_DECISION_REQUIRED);
        if (choice === 'delete') remove = partner;
      }
      if (!remove && (partner.manualTransferRole === ManualTransferRole.CREATED || partner.manualTransferRole === ManualTransferRole.MATCHED)) await changeIncomingType(em, actor, partner, 'DEPOSIT');
    }
    // Clear reciprocal pointers even when the actor cannot see the other account. As in matching,
    // such a row is never named, returned, retyped or deleted.
    partner.manualTransferRole = undefined;
    partner.transferCounterpartKey = undefined;
    partner.transferExchangeRate = null;
  }
  source.manualTransferRole = undefined;
  source.transferCounterpartKey = undefined;
  source.transferExchangeRate = null;
  await em.flush();
  return remove;
}
