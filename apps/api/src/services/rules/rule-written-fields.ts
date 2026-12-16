import type { EntityManager, FilterQuery } from '@mikro-orm/core';

import type { Transaction } from '@entity/Transaction';
import { TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionMerchant } from '@entity/TransactionMerchant';

/** The audit `source` of every change a household rule writes (`rule-application.service.ts`). */
export const RULE_AUDIT_SOURCE = 'rule';

/** What the household's rules have written on one transaction. */
export interface RuleWrittenFields {
  /** A rule wrote the description. */
  description: boolean;
  /** A rule wrote the merchant. */
  merchant: boolean;
  /**
   * The merchant the transaction had before a rule first wrote one: on a synced row, the bank's.
   * Null when it had none; undefined when no rule wrote the merchant.
   */
  merchantBeforeRules?: null | number;
}

/**
 * Which merchants and descriptions a household rule wrote on the transactions of one account, by
 * transaction key, read from the rules' own audit entries (one per changed transaction, naming each
 * field it wrote with its old and new value). A transaction no rule changed is absent from the map.
 * One query for the account, so bank sync reads it once per account it syncs.
 *
 * Bank sync keeps what a rule wrote, as it keeps what a person wrote (`merchantEditedByUser`),
 * since a rule runs on a row only when it is created or in a rule run. Unlike a person's edit, a
 * rule's is no flag the rules read, so a later rule run may still change it.
 *
 * Scoped to the household and the account by their keys, so it holds in the worker, where no tenant
 * filter applies; hidden and deleted transactions count, as the sync refreshes them too.
 */
export async function ruleWrittenFieldsOnAccount(em: EntityManager, tenantKey: number, accountKey: number): Promise<Map<number, RuleWrittenFields>> {
  const where = {
    $or: [{ changes: { transactionMerchantKey: { $ne: null } } }, { changes: { description: { $ne: null } } }],
    source: RULE_AUDIT_SOURCE,
    tenantKey: { tenantKey },
    transactionKey: { accountKey: { accountKey }, tenantKey: { tenantKey } },
  } as FilterQuery<TransactionAuditLog>;
  const entries = await em.find(TransactionAuditLog, where, { disableIdentityMap: true, fields: ['changes', 'transactionKey'], filters: false, orderBy: { transactionAuditLogKey: 'asc' } });
  const written = new Map<number, RuleWrittenFields>();
  for (const entry of entries) {
    const changes = entry.changes ?? {};
    const merchant = changes['transactionMerchantKey'];
    if (!merchant && !changes['description']) continue;
    const transactionKey = entry.transactionKey.transactionKey;
    const fields = written.get(transactionKey) ?? { description: false, merchant: false };
    if (changes['description']) fields.description = true;
    if (merchant && !fields.merchant) {
      fields.merchant = true;
      fields.merchantBeforeRules = typeof merchant.from === 'number' ? merchant.from : null;
    }
    written.set(transactionKey, fields);
  }
  return written;
}

/**
 * The bank's own name for each of these transactions, as pending↔booked matching compares it with
 * a booked row's creditor: its merchant, or, when a household rule renamed it, the household's
 * merchant it had before (which the bank's booked version still goes by). When that earlier
 * merchant is not known (the row had none, or it is not the household's), the stored merchant
 * stands, so a rename never leaves a row matched on its amount alone.
 */
export async function bankMerchantNames(em: EntityManager, tenantKey: number, written: Map<number, RuleWrittenFields>, transactions: Transaction[]): Promise<(transaction: Transaction) => string | undefined> {
  const bankKeys = [...new Set(transactions.flatMap((transaction) => {
    const before = written.get(transaction.transactionKey)?.merchantBeforeRules;
    return before == null ? [] : [before];
  }))];
  // A merchant merged away or deleted since is still the name the bank used.
  const bankMerchants = bankKeys.length === 0 ? [] : await em.find(TransactionMerchant, { tenantKey: { tenantKey }, transactionMerchantKey: { $in: bankKeys } }, { filters: false });
  const names = new Map(bankMerchants.map((merchant) => [merchant.transactionMerchantKey, merchant.name]));
  return (transaction) => {
    const stored = transaction.transactionMerchantKey?.name;
    const before = written.get(transaction.transactionKey)?.merchantBeforeRules;
    return (before == null ? undefined : names.get(before)) ?? stored;
  };
}
