import { type EntityManager, wrap } from '@mikro-orm/core';

import type { TenantContext } from '@app/database/filters/tenant-filter';
import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { lockGoalsPayingFor, returnMoneyToGoals } from '@service/goal/goal-funding-reversal';
import { SIMPLEFIN_ID_PREFIX } from '@service/simplefin/simplefin-mapping';
import { ConflictError, ERROR_CODE } from '@utils/errors';

import { isBankLinkedAccount, recalculateChainFromAccountBalance, removeFromChain } from './balance-chain.service';
import { bankDateOf, bankDateSql } from './bank-transaction-date';
import { hasRunningBalance } from './bank-wait';
import { detachManualPair, type PairedEntryChoice } from './manual-transfer-unlink.service';
import { TransactionAuditService } from './transaction-audit.service';
import { lockTransactionRows } from './transaction-lock';
import { removeReimbursementLinksOf } from './transaction-reimbursement.service';
import { dropGroupShares } from './transaction-split.service';
import { lockTransferMatchingForPairing, maybePaired, rematchTransfersAfterEdit, TRANSFER_TYPES, transferMatchingBusy } from './transfer-matching.service';

/**
 * Deleting transactions.
 *
 * ## What can be deleted
 *
 * Rows a person entered or imported: manual entries, receipts read by OCR, CSV and statement rows.
 * Never a row the bank sent ({@link isBankSyncedTransaction}): the bank keeps reporting it, the
 * next sync would meet its id again, and the soft-deleted row would still hold that id's unique
 * key. Such a row can be hidden instead, which takes it out of every list and total.
 *
 * A bulk request with some bank-synced rows deletes the others and reports the bank-synced ones as
 * skipped (`reason: 'bank_synced'`), with their ids so the client can offer to hide them. It is
 * refused with a 409 (`transaction_bank_synced`) only when every selected row is bank-synced, so
 * nothing would happen. Skipping rather than refusing a mixed request is deliberate: "select all
 * matching" over a month mixes both kinds as a matter of course, and refusing would leave the
 * person to unpick the selection by hand.
 *
 * ## What deleting does
 *
 * In one database transaction that holds every account and row first (`transaction-lock.ts`; bank
 * sync, amount edits and recalculation take the account too), account by account:
 *
 * - the account's running balances are rebuilt without the rows (`removeFromChain`), so each later
 *   row's balance, and a manual account's own balance, is what it would have been had the rows
 *   never been entered. A bank-linked account keeps the bank's balance and is rebuilt backwards
 *   from it, as sync does. An entry still waiting for the bank leaves its expected balance and no other;
 * - each row is soft-deleted (`deletedAt`) and gets a `soft_deleted` audit entry with its amount
 *   and balance. The audit log keeps the record; there is no undo;
 * - a loan repayment link on the row is removed, so the loan stops counting a payment that is gone;
 * - a reimbursement link on either side is removed, so the other side counts in full again
 *   (`transaction-reimbursement.service.ts`);
 * - the money a goal spent on the row returns to the goal, as when a person unlinks the payment
 *   (`goal-funding-reversal.ts`). An archived goal gets it when it is restored;
 * - a share of the row in an expense group is removed. The group's balances and its deletion leave a
 *   deleted transaction out anyway (`expense-group.service.ts`); this keeps the stored rows true too.
 *
 * Afterwards transfer matching runs over the deleted rows and their partners' dates: a pair one of whose rows was
 * deleted is dissolved and the other row gets its own type back. A pair a person made
 * (`manual-transfer-unlink.service.ts`) is taken apart here instead, and an entry added with the transfer is
 * kept or deleted as they answered.
 */

export const BANK_SYNCED_SKIP_REASON = 'bank_synced' as const;

export interface TransactionDeletionResult {
  deletedTransactionIds: number[];
  skipped: { reason: typeof BANK_SYNCED_SKIP_REASON; transactionIds: number[] }[];
}

/**
 * Whether the bank sent this row, so it cannot be deleted. An Enable Banking id always says so. The
 * legacy provider column is shared: SimpleFIN stores its rows there under `simplefin:<id>`, the
 * removed GoCardless integration stored its rows there on accounts with a legacy requisition, and a
 * file import stores its statement row ids there on any account, a SimpleFIN one included. So the
 * column counts only for a SimpleFIN id, on an account with a legacy requisition, or through the account’s
 * recorded GoCardless cutover date, by the bank's date; a newer imported row
 * stays deletable wherever it is. Needs `accountKey` loaded for the requisition check: an unloaded
 * account cannot say.
 */
export function isBankSyncedTransaction(transaction: Pick<Transaction, 'accountKey' | 'bankTransactionDate' | 'enableBankingTransactionId' | 'nordigenInternalTransactionId' | 'transactionDate'>): boolean {
  if (transaction.enableBankingTransactionId != null) return true;
  const providerId = transaction.nordigenInternalTransactionId;
  if (providerId == null) return false;
  if (providerId.startsWith(`${SIMPLEFIN_ID_PREFIX}:`)) return true;
  const account = transaction.accountKey;
  if (!account) return false;
  if (!wrap(account).isInitialized()) throw new Error('isBankSyncedTransaction needs the transaction\'s account loaded');
  const historyThrough = account.legacyBankHistoryThrough;
  const bankDate = bankDateOf(transaction);
  return account.nordigenRequisitionKey != null
    || Boolean(historyThrough && bankDate && bankDate.toISOString().slice(0, 10) <= historyThrough);
}

/**
 * {@link isBankSyncedTransaction} as SQL, for hand-written queries: change the two together. The
 * arguments are the aliases of the transaction and of its account (left joined), code literals.
 */
export function bankSyncedTransactionSql(transaction: string, account: string): string {
  return `(${transaction}.enable_banking_transaction_id is not null or coalesce(${transaction}.nordigen_internal_transaction_id is not null and (
    starts_with(${transaction}.nordigen_internal_transaction_id, '${SIMPLEFIN_ID_PREFIX}:') or ${account}.nordigen_requisition_key is not null
    or (${bankDateSql(transaction)} at time zone 'UTC')::date <= ${account}.legacy_bank_history_through), false))`;
}

const ascending = (a: number, b: number) => a - b;
const amount = (value: null | number | string | undefined) => (value == null ? null : Number(value));

/**
 * Delete `transactions` (already loaded through the request's tenant filter, with `accountKey`
 * populated), skipping the bank-synced ones. See the module comment for the rules. `rematch: false`
 * leaves transfer matching to a caller still writing the deleted rows' pairs in its own transaction.
 */
export async function deleteTransactions(em: EntityManager, actor: TenantContext, transactions: Transaction[], pairedEntry?: PairedEntryChoice, options: { rematch: boolean } = { rematch: true }): Promise<TransactionDeletionResult> {
  const synced = transactions.filter(isBankSyncedTransaction).map((row) => row.transactionKey).sort(ascending);
  const deletable = transactions.filter((row) => !isBankSyncedTransaction(row));
  const skipped: TransactionDeletionResult['skipped'] = synced.length > 0 ? [{ reason: BANK_SYNCED_SKIP_REASON, transactionIds: synced }] : [];
  if (deletable.length === 0 && synced.length > 0) {
    throw new ConflictError('Bank-synced transactions cannot be deleted: the bank would send them again. Hide them instead.', ERROR_CODE.TRANSACTION_BANK_SYNCED);
  }
  if (deletable.length === 0) return { deletedTransactionIds: [], skipped };

  const deleted: number[] = [];
  const matchingDates: Date[] = [];
  await em.transactional(async (tx) => {
    const keys = new Set(deletable.map((row) => row.transactionKey));
    // Only a pair a person made has links written here; for a row that is no transfer matching runs afterwards.
    const paired = await tx.count(Transaction, { $or: [{ manualTransferRole: { $ne: null } }, { transactionTypeKey: { name: { $in: TRANSFER_TYPES } } }], tenantKey: { tenantKey: actor.tenantKey }, transactionKey: { $in: [...keys] } }, { filters: false }) > 0;
    if (paired) await lockTransferMatchingForPairing(tx, actor.tenantKey);
    const pairedRows = await tx.find(Transaction, {
      manualTransferRole: { $ne: null }, tenantKey: { tenantKey: actor.tenantKey }, transferCounterpartKey: { transactionKey: { $in: [...keys] } },
    }, { fields: ['transactionKey'], filters: false });
    const lockedKeys = [...keys, ...pairedRows.map((row) => row.transactionKey)];
    const payingGoals = await lockGoalsPayingFor(tx, actor.tenantKey, lockedKeys);
    await lockTransactionRows(tx, actor.tenantKey, lockedKeys);
    const selected = await tx.find(Transaction, {
      deletedAt: null, tenantKey: { tenantKey: actor.tenantKey }, transactionKey: { $in: [...keys] },
    }, { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionTypeKey'], refresh: true });
    if (!paired && selected.some(maybePaired)) throw transferMatchingBusy();
    const byAccount = new Map<null | number, number[]>();
    const include = (row: Transaction) => {
      const accountKey = row.accountKey?.accountKey ?? null;
      byAccount.set(accountKey, [...(byAccount.get(accountKey) ?? []), row.transactionKey]);
    };
    for (const row of selected) {
      include(row);
      const remove = await detachManualPair(tx, actor, row, pairedEntry, keys);
      if (remove) {
        if (isBankSyncedTransaction(remove)) throw new ConflictError('Bank-synced transactions cannot be deleted', ERROR_CODE.TRANSACTION_BANK_SYNCED);
        include(remove);
      }
    }
    // After the locks: a goal archived while this waited was archived before the deletion.
    const now = new Date();
    const accountKeys = [...byAccount.keys()].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
    for (const accountKey of accountKeys) {
      const keys = byAccount.get(accountKey) ?? [];
      const account = accountKey === null ? null : await tx.findOneOrFail(Account, { accountKey, tenantKey: { tenantKey: actor.tenantKey } }, { refresh: true });
      // Read again under the lock: a row deleted meanwhile is left out, never deleted twice.
      const rows = await tx.find(
        Transaction,
        { deletedAt: null, tenantKey: { tenantKey: actor.tenantKey }, transactionKey: { $in: keys } },
        { filters: { [HIDDEN_FILTER]: false }, refresh: true },
      );
      if (rows.length === 0) continue;
      // A person-typed pair may span distant dates. Its live half must be in the matching window
      // even though the deleted row is no longer among the matcher's initial live rows.
      const partnerKeys = rows.flatMap((row) => row.transferCounterpartKey ? [row.transferCounterpartKey.transactionKey] : []);
      const partners = await tx.find(Transaction, {
        $or: [{ transactionKey: { $in: partnerKeys } }, { transferCounterpartKey: { transactionKey: { $in: rows.map((row) => row.transactionKey) } } }],
        tenantKey: { tenantKey: actor.tenantKey },
      }, { filters: false });
      matchingDates.push(...partners.flatMap((row) => row.transactionDate ? [row.transactionDate] : []));
      const removed = new Set(rows.map((row) => row.transactionKey));
      const before = new Map(rows.map((row) => [row.transactionKey, { balance: amount(row.balance), settlementAmount: amount(row.settlementAmount) }]));

      // A manual account's chain is rebuilt from the row before the first deleted one, and its
      // balance is the new tail. Read before the rows are marked deleted: they say where it changes.
      const manualTail = account && !isBankLinkedAccount(account) ? await removeFromChain(tx, account, removed) : null;

      for (const row of rows) {
        row.deletedAt = now;
        if (row.transactionDate) matchingDates.push(row.transactionDate);
        const was = before.get(row.transactionKey);
        await TransactionAuditService.log(
          tx,
          {
            accountKey,
            actorAppuserKey: actor.appuserKey,
            actorType: TransactionAuditActorType.USER,
            appuserKey: row.appuserKey?.appuserKey ?? actor.appuserKey,
            changes: { balance: { from: was?.balance ?? null, to: null }, settlementAmount: { from: was?.settlementAmount ?? null, to: null } },
            eventType: TransactionAuditEventType.SOFT_DELETED,
            source: 'transaction-delete',
            tenantKey: actor.tenantKey,
            transactionKey: row.transactionKey,
          },
          { flush: false },
        );
        deleted.push(row.transactionKey);
      }

      const links = await tx.find(LoanRepaymentLink, { deletedAt: null, transactionKey: { $in: rows } }, { filters: false });
      for (const link of links) link.deletedAt = now;
      await removeReimbursementLinksOf(tx, actor, rows, now);
      await returnMoneyToGoals(tx, actor, rows, payingGoals, now);
      await dropGroupShares(tx, rows, { actorAppuserKey: actor.appuserKey, actorType: TransactionAuditActorType.USER, source: 'transaction-delete' });
      await tx.flush();

      if (account && manualTail) {
        account.balance = manualTail.tail.balance;
        account.appuserCurrencyBalance = manualTail.tail.appuserCurrencyBalance;
        if (manualTail.tail.appuserCurrencyBalance === null) account.fxStatus = FxStatus.MISSING;
      } else if (account && isBankLinkedAccount(account)) {
        // The bank owns this account's balance: the chain is rebuilt backwards from it, as sync does.
        // Entries that were waiting for the bank had no place in it.
        if (rows.some(hasRunningBalance)) await recalculateChainFromAccountBalance(tx, account);
      }
      await tx.flush();
    }
  });

  if (options.rematch && matchingDates.length > 0) {
    await rematchTransfersAfterEdit(em, { dates: matchingDates, tenantKey: actor.tenantKey });
  }

  return { deletedTransactionIds: deleted.sort(ascending), skipped };
}
