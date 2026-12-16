import type { EntityManager } from '@mikro-orm/core';

import { TransactionAuditLog } from '@entity/TransactionAuditLog';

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
 * Which of these transactions' merchant and description a household rule wrote, read from the
 * rules' own audit entries (one per changed transaction, naming each field it wrote with its old
 * and new value). A transaction no rule changed is absent from the map.
 *
 * Bank sync keeps what a rule wrote, as it keeps what a person wrote (`merchantEditedByUser`),
 * since a rule runs on a row only when it is created or in a rule run. Unlike a person's edit, a
 * rule's is no flag the rules read, so a later rule run may still change it.
 *
 * Scoped to the household by its key, so it holds in the worker, where no tenant filter applies.
 */
export async function ruleWrittenFields(em: EntityManager, tenantKey: number, transactionKeys: number[]): Promise<Map<number, RuleWrittenFields>> {
  const written = new Map<number, RuleWrittenFields>();
  if (transactionKeys.length === 0) return written;
  const entries = await em.find(
    TransactionAuditLog,
    { source: RULE_AUDIT_SOURCE, tenantKey: { tenantKey }, transactionKey: { transactionKey: { $in: [...new Set(transactionKeys)] } } },
    { disableIdentityMap: true, fields: ['changes', 'transactionKey'], orderBy: { transactionAuditLogKey: 'asc' } },
  );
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
