import { describe, expect, it } from 'vitest';

import { addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { RULE_AUDIT_SOURCE, ruleWrittenFields } from '@service/rules/rule-written-fields';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';

/*
 * Which merchant and description a household's rules wrote, read from the rules' audit entries:
 * what bank sync keeps when it re-fetches a row, and the merchant the bank named it before a rule.
 */
describe('ruleWrittenFields', () => {
  const db = useTestDatabase();

  async function audited(household: Household, transaction: Transaction, source: string, changes: Record<string, { from: unknown; to: unknown }>) {
    await TransactionAuditService.log(db.em(), { actorType: source === RULE_AUDIT_SOURCE ? TransactionAuditActorType.SYSTEM : TransactionAuditActorType.SYNC, appuserKey: household.appuser.appuserKey, changes, eventType: TransactionAuditEventType.SYSTEM_EDIT, source, tenantKey: household.tenant.tenantKey, transactionKey: transaction.transactionKey });
  }

  it('names the fields a rule wrote, and the merchant the row had before the first rule renamed it', async () => {
    const household = await seedHousehold(db.em());
    const bank = await addMerchant(db.em(), household, 'NFLX DIGITAL');
    const row = await addTransaction(db.em(), household, { amount: -12.99, date: new Date('2026-07-10'), merchant: bank, status: 'BOOKED' });
    const untouched = await addTransaction(db.em(), household, { amount: -9.99, date: new Date('2026-07-10'), status: 'BOOKED' });
    await audited(household, row, RULE_AUDIT_SOURCE, { notes: { from: null, to: 'from a rule' }, transactionMerchantKey: { from: bank.transactionMerchantKey, to: 501 } });
    await audited(household, row, RULE_AUDIT_SOURCE, { description: { from: 'NFLX DIGITAL', to: 'Netflix' }, transactionMerchantKey: { from: 501, to: 502 } });

    const written = await ruleWrittenFields(db.em(), household.tenant.tenantKey, [row.transactionKey, untouched.transactionKey]);

    expect(written.get(row.transactionKey)).toEqual({ description: true, merchant: true, merchantBeforeRules: bank.transactionMerchantKey });
    expect(written.has(untouched.transactionKey)).toBe(false);
  });

  it('counts only what a rule wrote, not a rule entry for other fields nor another writer\'s change', async () => {
    const household = await seedHousehold(db.em());
    const row = await addTransaction(db.em(), household, { amount: -12.99, date: new Date('2026-07-10'), status: 'BOOKED' });
    await audited(household, row, RULE_AUDIT_SOURCE, { hidden: { from: false, to: true } });
    await audited(household, row, 'account-initial-sync', { description: { from: 'a', to: 'b' }, transactionMerchantKey: { from: null, to: 7 } });

    expect(await ruleWrittenFields(db.em(), household.tenant.tenantKey, [row.transactionKey])).toEqual(new Map());
  });

  it('reads only the given household\'s entries', async () => {
    const household = await seedHousehold(db.em());
    const neighbour = await seedHousehold(db.em());
    const row = await addTransaction(db.em(), household, { amount: -12.99, date: new Date('2026-07-10'), status: 'BOOKED' });
    await audited(household, row, RULE_AUDIT_SOURCE, { transactionMerchantKey: { from: null, to: 501 } });

    expect(await ruleWrittenFields(db.em(), neighbour.tenant.tenantKey, [row.transactionKey])).toEqual(new Map());
    expect(await ruleWrittenFields(db.em(), household.tenant.tenantKey, [row.transactionKey])).toEqual(new Map([[row.transactionKey, { description: false, merchant: true, merchantBeforeRules: null }]]));
  });
});
