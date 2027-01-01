import type { EntityManager } from '@mikro-orm/core';

import { ManualTransferRole, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import { type AccountActor, writableAccountKeys } from '@service/account/account-access';
import { ConflictError, ERROR_CODE } from '@utils/errors';

import { TransactionAuditService } from './transaction-audit.service';

// Apart from `manual-transfer.service.ts`, which creates transactions: deleting one needs only this half.

export type PairedEntryChoice = 'delete' | 'keep';

export async function changeIncomingType(em: EntityManager, actor: AccountActor, row: Transaction, name: 'DEPOSIT' | 'TRANSFER_IN') {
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

/** The row whose link points at this one, whoever can see it. */
async function partnerOf(em: EntityManager, tenantKey: number, row: Transaction): Promise<null | Transaction> {
  return em.findOne(Transaction, { tenantKey: { tenantKey }, transferCounterpartKey: { transactionKey: row.transactionKey } }, { filters: false, populate: ['accountKey', 'transactionTypeKey'], refresh: true });
}

/**
 * Clear what is left of the row's pair before it gets another: the link's column is unique. Returns the
 * day of the row it frees: matching, which found the pair, gives that row its type back on that day.
 */
export async function clearPair(em: EntityManager, actor: AccountActor, row: Transaction): Promise<Date | undefined> {
  const partner = await partnerOf(em, actor.tenantKey, row);
  if (!partner) return undefined;
  if (!partner.deletedAt && partner.manualTransferRole === ManualTransferRole.MATCHED) await changeIncomingType(em, actor, partner, 'DEPOSIT');
  await em.flush();
  await clearLinks(em, actor.tenantKey, [row, partner]);
  return partner.transactionDate;
}

/** Clear these rows' links as stored, whoever can see them, and on the loaded entities. */
async function clearLinks(em: EntityManager, tenantKey: number, rows: Transaction[]): Promise<void> {
  const none = { manualTransferRole: null, transferCounterpartKey: null, transferExchangeRate: null };
  await em.nativeUpdate(Transaction, { tenantKey: { tenantKey }, transactionKey: { $in: rows.map((row) => row.transactionKey) } }, none, { filters: false });
  for (const row of rows) Object.assign(row, { manualTransferRole: undefined, transferCounterpartKey: undefined, transferExchangeRate: null });
}

/** Return only an added entry the caller explicitly asked to delete and has permission to remove. */
export async function detachManualPair(em: EntityManager, actor: AccountActor, source: Transaction, choice: PairedEntryChoice | undefined, deleting = new Set<number>()) {
  if (!source.manualTransferRole) return null;
  const partner = await partnerOf(em, actor.tenantKey, source);
  let remove: null | Transaction = null;
  if (partner && !partner.deletedAt && !deleting.has(partner.transactionKey)) {
    const account = partner.accountKey;
    const writable = account && (await writableAccountKeys(em, [account.accountKey], actor)).has(account.accountKey);
    if (partner.manualTransferRole === ManualTransferRole.MATCHED) {
      // It was a deposit before the pair, so it is one again, whoever ends the pair. Its account's
      // people see that in its history; nobody else is told.
      await changeIncomingType(em, actor, partner, 'DEPOSIT');
    } else if (writable && partner.manualTransferRole === ManualTransferRole.CREATED) {
      if (!choice) throw new ConflictError('Keep or delete the added transaction?', ERROR_CODE.TRANSFER_DECISION_REQUIRED);
      if (choice === 'delete') remove = partner;
      else await changeIncomingType(em, actor, partner, 'DEPOSIT');
    }
  }
  await em.flush();
  // Both sides, even when the actor cannot see the other account: the link's column is unique, deleted
  // rows included. Such a row is never named, returned or deleted.
  await clearLinks(em, actor.tenantKey, partner ? [source, partner] : [source]);
  return remove;
}
