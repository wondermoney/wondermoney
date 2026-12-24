import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addMerchant, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { Rule, RuleMatchMode } from '@entity/Rule';
import { Tag } from '@entity/Tag';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionTag } from '@entity/TransactionTag';
import { applyRulesToTransactions } from '@service/rules/rule-application.service';
import type { RuleAction, RuleCondition } from '@service/rules/rule-schema';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { MAX_TAGS_PER_TRANSACTION } from '@validators/tag';

/*
 * Applying rules writes what the engine planned, with one audit entry per changed transaction.
 * It reads and changes only the household's own transactions, and a rule never touches the
 * other member's private-account transactions, whatever keys the caller passes.
 */
describe('applyRulesToTransactions', () => {
  const db = useTestDatabase();

  const netflixMerchant: RuleCondition = { field: 'description', operator: 'contains', source: 'cleaned', value: 'netflix' };
  let position = 0;

  async function addRule(household: Household, owner: Appuser | null, actions: RuleAction[], conditions: RuleCondition[] = [netflixMerchant]): Promise<Rule> {
    const em = db.em();
    const rule = em.create(Rule, { actions, active: true, conditions, match: RuleMatchMode.ALL, name: 'Rule', ownerAppuserKey: owner, position: position++, stopProcessing: false, tenantKey: household.tenant, version: 1 }, { partial: true });
    await em.flush();
    return rule;
  }

  async function netflixPayment(household: Household, overrides: Partial<Parameters<typeof addTransaction>[2]> = {}): Promise<Transaction> {
    const merchant = await addMerchant(db.em(), household, `Netflix ${position++}`);
    return addTransaction(db.em(), household, { amount: -12.99, date: new Date('2026-07-10T12:00:00Z'), merchant, status: 'BOOKED', ...overrides });
  }

  const apply = (household: Household, transactions: Transaction[]) => applyRulesToTransactions(db.em(), household.tenant.tenantKey, transactions.map((transaction) => transaction.transactionKey));

  const reload = (transaction: Transaction) => db.em().findOneOrFail(Transaction, { transactionKey: transaction.transactionKey }, { filters: false, populate: ['appuserTransactionCategories', 'transactionMerchantKey'] });

  const categoryOf = async (transaction: Transaction) => (await db.em().findOne(AppuserTransactionCategory, { transactionKey: transaction }, { filters: false }));

  async function households() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const privateAccount = await addAccount(em, owner, { isPrivate: true });
    const neighbour = await seedHousehold(em);
    return { neighbour, owner, partner, privateAccount };
  }

  describe('writing the changes', () => {
    it('categorizes as the rule, stamps the reason and audits it as a system edit naming the rule', async () => {
      const { owner } = await households();
      const streaming = await addCategory(db.em(), owner, 'Streaming');
      const rule = await addRule(owner, owner.appuser, [{ categoryId: streaming.categoryKey, type: 'set_category' }]);
      const payment = await netflixPayment(owner);

      const applied = await apply(owner, [payment]);

      expect(applied.map((evaluation) => evaluation.transactionKey)).toEqual([payment.transactionKey]);
      expect(await categoryOf(payment)).toMatchObject({ categoryKey: { categoryKey: streaming.categoryKey }, source: Source.RULE });
      expect(await reload(payment)).toMatchObject({ categorizationConfidence: CategorizationConfidence.HIGH, categorizationReason: `rule:${rule.ruleKey}` });
      const audit = await db.em().find(TransactionAuditLog, { transactionKey: payment }, { filters: false });
      expect(audit).toEqual([expect.objectContaining({
        actorAppuserKey: null,
        actorType: TransactionAuditActorType.SYSTEM,
        changes: { categoryKey: { from: null, to: streaming.categoryKey }, ruleKeys: { from: null, to: [rule.ruleKey] } },
        eventType: TransactionAuditEventType.CATEGORIZED,
        source: 'rule',
      })]);
    });

    it('moves an existing category that no person chose', async () => {
      const { owner } = await households();
      const old = await addCategory(db.em(), owner, 'Old');
      const streaming = await addCategory(db.em(), owner, 'Streaming');
      await addRule(owner, owner.appuser, [{ categoryId: streaming.categoryKey, type: 'set_category' }]);
      const payment = await netflixPayment(owner, { category: old });

      await apply(owner, [payment]);

      expect(await db.em().find(AppuserTransactionCategory, { transactionKey: payment }, { filters: false })).toEqual([expect.objectContaining({ categoryKey: expect.objectContaining({ categoryKey: streaming.categoryKey }) })]);
    });

    it('renames, describes, notes, reviews, hides and tags', async () => {
      const { owner } = await households();
      const tag = (db.em().create(Tag, { color: '#94a3b8', name: 'Subscriptions', tenantKey: owner.tenant }, { partial: true }));
      await db.em().persist(tag).flush();
      const rule = await addRule(owner, owner.appuser, [
        { merchantName: 'Netflix International', type: 'set_merchant' },
        { type: 'set_description', value: 'Netflix' },
        { type: 'set_notes', value: 'Family plan' },
        { type: 'mark_reviewed' },
        { type: 'hide' },
        { tagIds: [tag.tagKey], type: 'add_tags' },
      ]);
      const first = await netflixPayment(owner);
      const second = await netflixPayment(owner);

      await apply(owner, [first, second]);

      for (const payment of [first, second]) {
        const stored = await reload(payment);
        expect(stored).toMatchObject({ description: 'Netflix', hidden: true, notes: 'Family plan', reviewed: true });
        expect(stored.transactionMerchantKey?.name).toBe('Netflix International');
        expect(await db.em().count(TransactionTag, { tagKey: tag, transactionKey: payment }, { filters: false })).toBe(1);
        const [entry] = await db.em().find(TransactionAuditLog, { transactionKey: payment }, { filters: false });
        expect(entry).toMatchObject({ eventType: TransactionAuditEventType.SYSTEM_EDIT, source: 'rule' });
        expect(entry?.changes).toMatchObject({ description: { to: 'Netflix' }, hidden: { from: false, to: true }, notes: { from: null, to: 'Family plan' }, reviewed: { from: false, to: true }, ruleKeys: { to: [rule.ruleKey] }, tagKeys: { from: [], to: [tag.tagKey] } });
      }
      expect(await db.em().count(TransactionMerchant, { name: 'Netflix International' }, { filters: false })).toBe(1);
    });

    it.each([false, true])('fills only the remaining tag slots in rule action order (hidden: %s)', async (hidden) => {
      const { owner } = await households();
      const em = db.em();
      const tags = Array.from({ length: MAX_TAGS_PER_TRANSACTION + 1 }, (_, index) =>
        em.create(Tag, { color: '#94a3b8', name: `Tag ${index}`, tenantKey: owner.tenant }, { partial: true }));
      await em.flush();
      const first = tags[MAX_TAGS_PER_TRANSACTION]!;
      const second = tags[MAX_TAGS_PER_TRANSACTION - 1]!;
      const payment = await netflixPayment(owner, { hidden });
      for (const tag of tags.slice(0, -2)) {
        em.create(TransactionTag, { tagKey: tag, tenantKey: owner.tenant, transactionKey: payment }, { partial: true });
      }
      await em.flush();
      await addRule(owner, owner.appuser, [{ tagIds: [first.tagKey, second.tagKey], type: 'add_tags' }]);

      await apply(owner, [payment]);

      const links = await db.em().find(TransactionTag, { transactionKey: payment }, { filters: false });
      expect(links).toHaveLength(MAX_TAGS_PER_TRANSACTION);
      expect(links.map((link) => link.tagKey.tagKey)).toContain(first.tagKey);
      expect(links.map((link) => link.tagKey.tagKey)).not.toContain(second.tagKey);
    });

    it('leaves a transaction no rule changes untouched and unaudited', async () => {
      const { owner } = await households();
      await addRule(owner, owner.appuser, [{ type: 'hide' }], [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'spotify' }]);
      const payment = await netflixPayment(owner);

      expect(await apply(owner, [payment])).toEqual([]);
      expect(await db.em().count(TransactionAuditLog, {}, { filters: false })).toBe(0);
    });

    it('skips a category or tag deleted since the rule was saved', async () => {
      const { owner } = await households();
      const gone = await addCategory(db.em(), owner, 'Gone');
      gone.deletedAt = new Date();
      await db.em().upsert(gone);
      const tag = db.em().create(Tag, { color: '#94a3b8', deletedAt: new Date(), name: 'Gone', tenantKey: owner.tenant }, { partial: true });
      await db.em().persist(tag).flush();
      await addRule(owner, owner.appuser, [{ categoryId: gone.categoryKey, type: 'set_category' }, { tagIds: [tag.tagKey], type: 'add_tags' }, { type: 'mark_reviewed' }]);
      const payment = await netflixPayment(owner);

      await apply(owner, [payment]);

      expect(await categoryOf(payment)).toBeNull();
      expect(await db.em().count(TransactionTag, {}, { filters: false })).toBe(0);
      expect(await reload(payment)).toMatchObject({ reviewed: true });
    });

    it('never changes a category the user chose', async () => {
      const { owner } = await households();
      const chosen = await addCategory(db.em(), owner, 'Chosen');
      const streaming = await addCategory(db.em(), owner, 'Streaming');
      await addRule(owner, owner.appuser, [{ categoryId: streaming.categoryKey, type: 'set_category' }]);
      const payment = await netflixPayment(owner, { category: chosen });
      const em = db.em();
      await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { categorizationReason: 'user_edit' });

      expect(await apply(owner, [payment])).toEqual([]);
      expect(await categoryOf(payment)).toMatchObject({ categoryKey: { categoryKey: chosen.categoryKey } });
    });

    it('never changes a description or merchant the user set', async () => {
      const { owner } = await households();
      await addRule(owner, owner.appuser, [{ type: 'set_description', value: 'Renamed' }, { merchantName: 'Renamed', type: 'set_merchant' }]);
      const payment = await netflixPayment(owner);
      await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { descriptionEditedByUser: true, merchantEditedByUser: true });

      expect(await apply(owner, [payment])).toEqual([]);
      expect((await reload(payment)).description).toBe(payment.description);
    });
  });

  describe('the merchant a rule names', () => {
    const merchantsOf = (household: Household) => db.em().find(TransactionMerchant, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionMerchantKey: 'ASC' } });

    it('is the household\'s own merchant of that name, whatever its case and accents, never another household\'s', async () => {
      const { neighbour, owner } = await households();
      const theirs = await addMerchant(db.em(), neighbour, 'Café Central');
      const own = await addMerchant(db.em(), owner, 'Café Central');
      await addRule(owner, owner.appuser, [{ merchantName: 'CAFE  CENTRAL', type: 'set_merchant' }]);
      const payment = await netflixPayment(owner);

      await apply(owner, [payment]);

      expect((await reload(payment)).transactionMerchantKey?.transactionMerchantKey).toBe(own.transactionMerchantKey);
      expect((await merchantsOf(owner)).filter((merchant) => merchant.normalizedName === 'cafe central')).toHaveLength(1);
      expect(await merchantsOf(neighbour)).toEqual([expect.objectContaining({ transactionMerchantKey: theirs.transactionMerchantKey })]);
    });

    it('is a new merchant of the household when it has none of that name, named as the rule spells it', async () => {
      const { neighbour, owner } = await households();
      await addMerchant(db.em(), neighbour, 'Quiosque');
      await addRule(owner, owner.appuser, [{ merchantName: '  Quiosque   do Largo ', type: 'set_merchant' }]);
      const payment = await netflixPayment(owner);

      await apply(owner, [payment]);

      const merchant = (await reload(payment)).transactionMerchantKey;
      expect(merchant).toMatchObject({ name: 'Quiosque do Largo', normalizedName: 'quiosque do largo' });
      expect(merchant?.tenantKey?.tenantKey).toBe(owner.tenant.tenantKey);
    });

    it('is none for a name with nothing left once normalized: the merchant is left as it was and the rule\'s other changes still apply', async () => {
      const { owner } = await households();
      const rule = await addRule(owner, owner.appuser, [{ merchantName: '́', type: 'set_merchant' }, { type: 'set_notes', value: 'streaming' }]);
      const payment = await netflixPayment(owner);
      const before = await merchantsOf(owner);

      const applied = await apply(owner, [payment]);

      expect(applied).toEqual([expect.objectContaining({ changes: { notes: { ruleKey: rule.ruleKey, value: 'streaming' } } })]);
      expect(await reload(payment)).toMatchObject({ notes: 'streaming', transactionMerchantKey: expect.objectContaining({ transactionMerchantKey: payment.transactionMerchantKey?.transactionMerchantKey }) });
      expect(await merchantsOf(owner)).toHaveLength(before.length);
    });

    describe.runIf(process.env['TEST_POSTGRES_URL'])('on a server with concurrent sessions', () => {
      const server = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

      it('is one merchant when two rule runs name the same new merchant at once', async () => {
        const em = server.em();
        const household = await seedHousehold(em);
        em.create(Rule, { actions: [{ merchantName: 'Quiosque', type: 'set_merchant' }], active: true, conditions: [netflixMerchant], match: RuleMatchMode.ALL, name: 'Rule', ownerAppuserKey: household.appuser, position: 0, stopProcessing: false, tenantKey: household.tenant, version: 1 }, { partial: true });
        await em.flush();
        // On an account each: two runs over one account take turns.
        const payment = async (name: string) => addTransaction(server.em(), household, { account: await addAccount(server.em(), household, { name }), amount: -3, date: new Date('2026-07-10T12:00:00Z'), merchant: await addMerchant(server.em(), household, name), status: 'BOOKED' });
        const first = await payment('Netflix 1');
        const second = await payment('Netflix 2');
        const tenantKey = household.tenant.tenantKey;
        let release!: () => void;
        const firstWritten = new Promise<void>((resolve) => { release = resolve; });

        await Promise.all([
          server.em().transactional(async (tx) => {
            await applyRulesToTransactions(tx, tenantKey, [first.transactionKey]);
            release();
            // The uncommitted merchant holds the household's unique name. Commit only once the
            // second run's insert of the same name is waiting on it.
            await vi.waitFor(async () => {
              const [waiting] = await tx.getConnection().execute<{ blocked: boolean }[]>(
                `select exists (
                  select from pg_stat_activity
                  where datname = current_database() and wait_event_type = 'Lock'
                    and query ilike '%insert into "transaction_merchant"%'
                ) as blocked`,
              );
              expect(waiting?.blocked).toBe(true);
            }, { timeout: 10_000 });
          }),
          firstWritten.then(() => applyRulesToTransactions(server.em(), tenantKey, [second.transactionKey])),
        ]);

        const merchants = await server.em().find(TransactionMerchant, { normalizedName: 'quiosque', tenantKey: household.tenant }, { filters: false });
        expect(merchants).toHaveLength(1);
        for (const row of [first, second]) {
          const stored = await server.em().findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false });
          expect(stored.transactionMerchantKey?.transactionMerchantKey).toBe(merchants[0]?.transactionMerchantKey);
        }
      });
    });
  });

  describe('entries typed by hand', () => {
    const create = (household: Household, enteredByHand: boolean) => transactionCreationService.createTransaction({
      accountId: household.account.accountKey,
      appuserKey: household.appuser.appuserKey,
      description: 'NETFLIX.COM 1234',
      enteredByHand,
      settlementAmount: 12.99,
      settlementCurrencyId: household.currency.currencyKey,
      transactionDate: new Date('2026-07-10T12:00:00Z'),
      transactionMerchantName: 'Netflix',
      transactionTypeId: household.types.cardPayment.transactionTypeKey,
    });

    it('keeps the description and merchant a person typed, but renames an imported row', async () => {
      const { owner } = await households();
      await addRule(owner, owner.appuser, [{ type: 'set_description', value: 'Netflix' }, { merchantName: 'Streaming', type: 'set_merchant' }]);
      const typed = await create(owner, true);
      const imported = await create(owner, false);

      await apply(owner, [typed, imported]);

      expect(await reload(typed)).toMatchObject({ description: 'NETFLIX.COM 1234', transactionMerchantKey: expect.objectContaining({ name: 'Netflix' }) });
      expect(await reload(imported)).toMatchObject({ description: 'Netflix', transactionMerchantKey: expect.objectContaining({ name: 'Streaming' }) });
    });
  });

  describe('whose transactions', () => {
    it('ignores another household\'s transaction passed in by key', async () => {
      const { neighbour, owner } = await households();
      await addRule(owner, owner.appuser, [{ type: 'hide' }]);
      const theirs = await netflixPayment(neighbour);

      expect(await apply(owner, [theirs])).toEqual([]);
      expect(await reload(theirs)).toMatchObject({ hidden: false });
    });

    it('never applies another household\'s rules', async () => {
      const { neighbour, owner } = await households();
      await addRule(neighbour, neighbour.appuser, [{ type: 'hide' }]);
      const mine = await netflixPayment(owner);

      expect(await apply(owner, [mine])).toEqual([]);
      expect(await reload(mine)).toMatchObject({ hidden: false });
    });

    it('applies the partner\'s rule to a shared account but not to the owner\'s private account', async () => {
      const { owner, partner, privateAccount } = await households();
      await addRule(owner, partner, [{ type: 'set_notes', value: 'partner rule' }]);
      const shared = await netflixPayment(owner);
      const secret = await netflixPayment(owner, { account: privateAccount });

      await apply(owner, [shared, secret]);

      expect(await reload(shared)).toMatchObject({ notes: 'partner rule' });
      expect(await reload(secret)).toMatchObject({ notes: null });
      expect(await db.em().count(TransactionAuditLog, { transactionKey: secret }, { filters: false })).toBe(0);
    });

    it.each([['write', 'partner rule'], ['read', null]] as const)('applies the partner\'s rule to a private account shared with them for %s: notes %s', async (access, notes) => {
      const { owner, partner, privateAccount } = await households();
      await addShare(db.em(), owner, privateAccount, partner, access);
      await addRule(owner, partner, [{ type: 'set_notes', value: 'partner rule' }]);
      const secret = await netflixPayment(owner, { account: privateAccount });

      await apply(owner, [secret]);

      expect(await reload(secret)).toMatchObject({ notes });
    });

    it('applies the owner\'s own rule to their private account', async () => {
      const { owner, privateAccount } = await households();
      await addRule(owner, owner.appuser, [{ type: 'set_notes', value: 'mine' }]);
      const secret = await netflixPayment(owner, { account: privateAccount });

      await apply(owner, [secret]);

      expect(await reload(secret)).toMatchObject({ notes: 'mine' });
    });

    it('does not let a rule whose owner is gone touch a private account', async () => {
      const { owner, privateAccount } = await households();
      await addRule(owner, null, [{ type: 'hide' }]);
      const secret = await netflixPayment(owner, { account: privateAccount });

      expect(await apply(owner, [secret])).toEqual([]);
    });
  });
});
