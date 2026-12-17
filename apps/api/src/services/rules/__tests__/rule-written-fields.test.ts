import { describe, expect, it, vi } from 'vitest';

import { addAccount, addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { bankMerchantNames, RULE_AUDIT_SOURCE, type RuleWrittenFields, ruleWrittenFieldsOnAccount } from '@service/rules/rule-written-fields';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';

/*
 * Which merchant and description a household's rules wrote, read from the rules' audit entries:
 * what bank sync keeps when it re-fetches a row stored before the bank's name was kept on it, and
 * the merchant the bank named such a row before a rule.
 */
describe('what the rules wrote', () => {
  const db = useTestDatabase();

  async function audited(household: Household, transaction: Transaction, source: string, changes: Record<string, { from: unknown; to: unknown }>) {
    await TransactionAuditService.log(db.em(), { actorType: source === RULE_AUDIT_SOURCE ? TransactionAuditActorType.SYSTEM : TransactionAuditActorType.SYNC, appuserKey: household.appuser.appuserKey, changes, eventType: TransactionAuditEventType.SYSTEM_EDIT, source, tenantKey: household.tenant.tenantKey, transactionKey: transaction.transactionKey });
  }

  const debit = (household: Household, input: Partial<Parameters<typeof addTransaction>[2]> = {}) => addTransaction(db.em(), household, { amount: -12.99, date: new Date('2026-07-10'), status: 'BOOKED', ...input });

  describe('ruleWrittenFieldsOnAccount', () => {
    it('names the fields a rule wrote on the account\'s rows, and the merchant a row had before the first rule renamed it', async () => {
      const household = await seedHousehold(db.em());
      const bank = await addMerchant(db.em(), household, 'NFLX DIGITAL');
      const row = await debit(household, { merchant: bank });
      const untouched = await debit(household);
      await audited(household, row, RULE_AUDIT_SOURCE, { notes: { from: null, to: 'from a rule' }, transactionMerchantKey: { from: bank.transactionMerchantKey, to: 501 } });
      await audited(household, row, RULE_AUDIT_SOURCE, { description: { from: 'NFLX DIGITAL', to: 'Netflix' }, transactionMerchantKey: { from: 501, to: 502 } });

      const written = await ruleWrittenFieldsOnAccount(db.em(), household.tenant.tenantKey, household.account.accountKey);

      expect(written).toEqual(new Map([[row.transactionKey, { description: true, merchant: true, merchantBeforeRules: bank.transactionMerchantKey }]]));
      expect(written.has(untouched.transactionKey)).toBe(false);
    });

    it('counts only what a rule wrote, not a rule entry for other fields nor another writer\'s change', async () => {
      const household = await seedHousehold(db.em());
      const row = await debit(household);
      await audited(household, row, RULE_AUDIT_SOURCE, { hidden: { from: false, to: true } });
      await audited(household, row, 'account-initial-sync', { description: { from: 'a', to: 'b' }, transactionMerchantKey: { from: null, to: 7 } });

      expect(await ruleWrittenFieldsOnAccount(db.em(), household.tenant.tenantKey, household.account.accountKey)).toEqual(new Map());
    });

    it('reads only the given account\'s rows, in the given household', async () => {
      const household = await seedHousehold(db.em());
      const neighbour = await seedHousehold(db.em());
      const savings = await addAccount(db.em(), household);
      const row = await debit(household);
      const elsewhere = await debit(household, { account: savings });
      await audited(household, row, RULE_AUDIT_SOURCE, { transactionMerchantKey: { from: null, to: 501 } });
      await audited(household, elsewhere, RULE_AUDIT_SOURCE, { description: { from: null, to: 'Savings' } });

      expect(await ruleWrittenFieldsOnAccount(db.em(), neighbour.tenant.tenantKey, household.account.accountKey)).toEqual(new Map());
      expect(await ruleWrittenFieldsOnAccount(db.em(), household.tenant.tenantKey, household.account.accountKey)).toEqual(new Map([[row.transactionKey, { description: false, merchant: true, merchantBeforeRules: null }]]));
    });
  });

  describe('bankMerchantNames', () => {
    it('names a row by the bank\'s name its latest sync kept, without reading what the rules wrote', async () => {
      const household = await seedHousehold(db.em());
      const renamed = await debit(household, { merchant: await addMerchant(db.em(), household, 'Netflix') });
      renamed.bankMerchantName = 'NETFLIX INTERNATIONAL BV';
      const ruleWritten = vi.fn(() => Promise.resolve(new Map<number, RuleWrittenFields>()));

      const nameOf = await bankMerchantNames(db.em(), household.tenant.tenantKey, [renamed], ruleWritten);

      expect(nameOf(renamed)).toBe('NETFLIX INTERNATIONAL BV');
      expect(ruleWritten).not.toHaveBeenCalled();
    });

    it('names a renamed row by the household merchant it had before the rule, and any other row by its own', async () => {
      const household = await seedHousehold(db.em());
      const bank = await addMerchant(db.em(), household, 'NFLX DIGITAL');
      const renamedTo = await addMerchant(db.em(), household, 'Netflix');
      const renamed = await debit(household, { merchant: renamedTo });
      const untouched = await debit(household, { merchant: await addMerchant(db.em(), household, 'Spotify') });
      const written = new Map([[renamed.transactionKey, { description: false, merchant: true, merchantBeforeRules: bank.transactionMerchantKey }]]);

      const nameOf = await bankMerchantNames(db.em(), household.tenant.tenantKey, [renamed, untouched], () => Promise.resolve(written));

      expect([nameOf(renamed), nameOf(untouched)]).toEqual(['NFLX DIGITAL', 'Spotify']);
    });

    it('keeps the stored merchant when the one before the rule is unknown: another household\'s, or none', async () => {
      const household = await seedHousehold(db.em());
      const neighbour = await seedHousehold(db.em());
      const theirs = await addMerchant(db.em(), neighbour, 'NFLX DIGITAL');
      const renamedTo = await addMerchant(db.em(), household, 'Netflix');
      const fromTheirs = await debit(household, { merchant: renamedTo });
      const fromNone = await debit(household, { merchant: renamedTo });
      const written = new Map([
        [fromNone.transactionKey, { description: false, merchant: true, merchantBeforeRules: null }],
        [fromTheirs.transactionKey, { description: false, merchant: true, merchantBeforeRules: theirs.transactionMerchantKey }],
      ]);

      const nameOf = await bankMerchantNames(db.em(), household.tenant.tenantKey, [fromTheirs, fromNone], () => Promise.resolve(written));

      expect([nameOf(fromTheirs), nameOf(fromNone)]).toEqual(['Netflix', 'Netflix']);
    });
  });
});
