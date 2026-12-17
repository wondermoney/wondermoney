import type { EntityManager, FilterQuery } from '@mikro-orm/core';

import type { Transaction } from '@entity/Transaction';
import { TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionMerchant } from '@entity/TransactionMerchant';

/*
 * TRANSITIONAL. Bank sync now keeps the bank's own name on every row it stores (`bankMerchantName`)
 * and decides from it what a rule or a person changed. Rows stored before that column existed carry
 * none until a sync refreshes them, and for those rows only the sync still reads the rules' audit
 * entries, as it did before (#1533): to keep a merchant a rule set, and to match a pending a rule
 * renamed by the merchant it had before. Remove this module, and its callers' fallback, in a later
 * release, once the synced rows have been refreshed (`bank_merchant_name` filled).
 */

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
 * One query for the account, so bank sync reads it at most once per account it syncs, and only when
 * a row without the bank's name needs it.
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
 * The bank's own name for each of these transactions, as pending↔booked matching compares it with a
 * booked row's creditor: the one its latest sync recorded (`bankMerchantName`). A row stored before
 * that name was kept goes by the household's merchant it had before a rule first renamed it, which
 * the bank's booked version still goes by, read from the rules' audit entries (`ruleWritten`, only
 * when such a row is among them); else by its stored merchant, so a rename never leaves a row matched
 * on its amount alone.
 */
export async function bankMerchantNames(em: EntityManager, tenantKey: number, transactions: Transaction[], ruleWritten: () => Promise<Map<number, RuleWrittenFields>>): Promise<(transaction: Transaction) => string | undefined> {
  const stored = (transaction: Transaction) => transaction.bankMerchantName ?? transaction.transactionMerchantKey?.name;
  const unnamed = transactions.filter((transaction) => transaction.bankMerchantName == null);
  if (unnamed.length === 0) return stored;
  const written = await ruleWritten();
  const before = (transaction: Transaction) => written.get(transaction.transactionKey)?.merchantBeforeRules;
  const bankKeys = [...new Set(unnamed.flatMap((transaction) => {
    const key = before(transaction);
    return key == null ? [] : [key];
  }))];
  // A merchant merged away or deleted since is still the name the bank used.
  const bankMerchants = bankKeys.length === 0 ? [] : await em.find(TransactionMerchant, { tenantKey: { tenantKey }, transactionMerchantKey: { $in: bankKeys } }, { filters: false });
  const names = new Map(bankMerchants.map((merchant) => [merchant.transactionMerchantKey, merchant.name]));
  return (transaction) => {
    if (transaction.bankMerchantName != null) return transaction.bankMerchantName;
    const key = before(transaction);
    return (key == null ? undefined : names.get(key)) ?? transaction.transactionMerchantKey?.name;
  };
}
