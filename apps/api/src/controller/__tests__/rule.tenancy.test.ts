import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addMerchant, addPartner, addShare, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { Rule } from '@entity/Rule';
import { Tag } from '@entity/Tag';
import { Transaction } from '@entity/Transaction';
import accountRoutes from '@route/account';
import ruleRoutes from '@route/rule';
import { MAX_RULES_PER_HOUSEHOLD } from '@service/rules/rule.service';

/*
 * Rules belong to a household: both members see and manage every rule, and no other household
 * sees or changes any. A rule may only name things its owner can see: the household's own
 * categories, merchants and tags, and accounts that are shared, the owner's own or shared with
 * them to change. An edit that can widen what a rule reaches (its conditions, actions or match
 * mode, or switching it back on) makes the editor its owner, so a member cannot use the other's
 * rule to reach their private account. Renaming a rule, switching it off or changing its stop
 * setting keeps its owner.
 */
describe('rules', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const rules = tenantHttp('/v1/rule', ruleRoutes);
  const accounts = tenantHttp('/v1/account', accountRoutes);

  interface RuleDto { actions: unknown[]; active: boolean; conditions: unknown[]; match: string; name: string; ownerAppuserKey: null | number; position: number; ruleKey: number; stopProcessing: boolean }

  const netflix = { field: 'merchant', operator: 'contains', value: 'netflix' };
  const hide = { type: 'hide' };

  async function create(user: Appuser, body: Record<string, unknown> = {}): Promise<RuleDto> {
    const response = await rules.as(user).post('/v1/rule').send({ actions: [hide], conditions: [netflix], name: 'Netflix', ...body });
    expect(response.status).toBe(201);
    return response.body.rule as RuleDto;
  }

  const list = async (user: Appuser) => ((await rules.as(user).get('/v1/rule')).body.rules as RuleDto[]);

  async function households() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const privateAccount = await addAccount(em, owner, { isPrivate: true });
    const neighbour = await seedHousehold(em);
    return { neighbour, owner, partner, privateAccount };
  }

  async function addTag(household: Awaited<ReturnType<typeof seedHousehold>>, name: string): Promise<Tag> {
    const em = db.em();
    const tag = em.create(Tag, { color: '#94a3b8', name, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return tag;
  }

  describe('managing rules', () => {
    it('lists a rule to both members and not to another household', async () => {
      const { neighbour, owner, partner } = await households();
      const created = await create(owner.appuser, { match: 'any', stopProcessing: true });

      expect(await list(partner)).toEqual([expect.objectContaining({ match: 'any', name: 'Netflix', ownerAppuserKey: owner.appuser.appuserKey, ruleKey: created.ruleKey, stopProcessing: true })]);
      expect(await list(neighbour.appuser)).toEqual([]);
    });

    it('applies the defaults and appends each new rule to the end of the run order', async () => {
      const { owner, partner } = await households();
      const first = await create(owner.appuser);
      const second = await create(partner, { name: 'Second' });

      expect(first).toMatchObject({ active: true, match: 'all', stopProcessing: false });
      expect((await list(owner.appuser)).map((rule) => rule.ruleKey)).toEqual([first.ruleKey, second.ruleKey]);
      expect(second.position).toBeGreaterThan(first.position);
    });

    it('lets the other member rename and switch off a rule without taking it over', async () => {
      const { owner, partner } = await households();
      const rule = await create(owner.appuser);

      const response = await rules.as(partner).patch(`/v1/rule/${rule.ruleKey}`).send({ active: false, name: 'Streaming' });

      expect(response.status).toBe(200);
      expect(response.body.rule).toMatchObject({ active: false, name: 'Streaming', ownerAppuserKey: owner.appuser.appuserKey });
    });

    it('makes the member who changes the conditions or actions the rule\'s owner', async () => {
      const { owner, partner } = await households();
      const rule = await create(owner.appuser);

      const response = await rules.as(partner).patch(`/v1/rule/${rule.ruleKey}`).send({ actions: [{ type: 'mark_reviewed' }] });

      expect(response.status).toBe(200);
      expect(response.body.rule).toMatchObject({ actions: [{ type: 'mark_reviewed' }], ownerAppuserKey: partner.appuserKey });
    });

    it('deletes a rule for the whole household', async () => {
      const { owner, partner } = await households();
      const rule = await create(owner.appuser);

      const response = await rules.as(partner).delete(`/v1/rule/${rule.ruleKey}`);

      expect(response.status).toBe(200);
      expect(await list(owner.appuser)).toEqual([]);
      expect(await db.em().findOne(Rule, { ruleKey: rule.ruleKey }, { filters: false })).toMatchObject({ deletedAt: expect.any(Date) });
    });

    it('does not let another household see, change or delete a rule', async () => {
      const { neighbour, owner } = await households();
      const rule = await create(owner.appuser);

      const patch = await rules.as(neighbour.appuser).patch(`/v1/rule/${rule.ruleKey}`).send({ active: false, name: 'Mine now' });
      const remove = await rules.as(neighbour.appuser).delete(`/v1/rule/${rule.ruleKey}`);

      expect(patch.status).toBe(404);
      expect(remove.status).toBe(404);
      expect(await db.em().findOneOrFail(Rule, { ruleKey: rule.ruleKey }, { filters: false })).toMatchObject({ active: true, deletedAt: null, name: 'Netflix' });
    });
  });

  describe('run order', () => {
    it('reorders the household\'s rules from the full list', async () => {
      const { owner, partner } = await households();
      const a = await create(owner.appuser, { name: 'A' });
      const b = await create(owner.appuser, { name: 'B' });
      const c = await create(owner.appuser, { name: 'C' });

      const response = await rules.as(partner).put('/v1/rule/order').send({ ruleIds: [c.ruleKey, a.ruleKey, b.ruleKey] });

      expect(response.status).toBe(200);
      expect((response.body.rules as RuleDto[]).map((rule) => rule.name)).toEqual(['C', 'A', 'B']);
      expect((await list(owner.appuser)).map((rule) => rule.name)).toEqual(['C', 'A', 'B']);
    });

    it('refuses a list that leaves out a rule or names one that is gone', async () => {
      const { owner } = await households();
      const a = await create(owner.appuser, { name: 'A' });
      const b = await create(owner.appuser, { name: 'B' });
      await rules.as(owner.appuser).delete(`/v1/rule/${b.ruleKey}`);
      const c = await create(owner.appuser, { name: 'C' });

      const missing = await rules.as(owner.appuser).put('/v1/rule/order').send({ ruleIds: [c.ruleKey] });
      const deleted = await rules.as(owner.appuser).put('/v1/rule/order').send({ ruleIds: [c.ruleKey, b.ruleKey, a.ruleKey] });
      const fine = await rules.as(owner.appuser).put('/v1/rule/order').send({ ruleIds: [c.ruleKey, a.ruleKey] });

      expect(missing.status).toBe(409);
      expect(deleted.status).toBe(409);
      expect(fine.status).toBe(200);
    });

    it('does not let another household reorder or slip its rules into the list', async () => {
      const { neighbour, owner } = await households();
      const a = await create(owner.appuser, { name: 'A' });
      const b = await create(owner.appuser, { name: 'B' });
      const theirs = await create(neighbour.appuser, { name: 'Theirs' });

      const foreign = await rules.as(neighbour.appuser).put('/v1/rule/order').send({ ruleIds: [b.ruleKey, a.ruleKey] });
      const mixed = await rules.as(owner.appuser).put('/v1/rule/order').send({ ruleIds: [b.ruleKey, a.ruleKey, theirs.ruleKey] });

      expect(foreign.status).toBe(409);
      expect(mixed.status).toBe(409);
      expect((await list(owner.appuser)).map((rule) => rule.name)).toEqual(['A', 'B']);
      expect((await list(neighbour.appuser)).map((rule) => rule.name)).toEqual(['Theirs']);
    });

    it('refuses a rule listed twice', async () => {
      const { owner } = await households();
      const a = await create(owner.appuser);

      const response = await rules.as(owner.appuser).put('/v1/rule/order').send({ ruleIds: [a.ruleKey, a.ruleKey] });

      expect(response.status).toBe(400);
    });
  });

  it('refuses a rule past the household\'s limit with a code and the limit, and counts no other household\'s rules', async () => {
    const { neighbour, owner, partner } = await households();
    await create(owner.appuser);
    const em = db.em();
    const first = await em.findOneOrFail(Rule, { name: 'Netflix' }, { filters: false });
    for (let position = 1; position < MAX_RULES_PER_HOUSEHOLD; position++) {
      em.create(Rule, { actions: first.actions, active: true, conditions: first.conditions, match: first.match, name: `Rule ${position}`, position, stopProcessing: false, tenantKey: owner.tenant, version: first.version }, { partial: true });
    }
    await em.flush();

    const response = await rules.as(partner).post('/v1/rule').send({ actions: [hide], conditions: [netflix], name: 'One more' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'rule_limit_reached', details: { max: String(MAX_RULES_PER_HOUSEHOLD) }, message: `A household can have at most ${MAX_RULES_PER_HOUSEHOLD} rules` });
    expect(await list(owner.appuser)).toHaveLength(MAX_RULES_PER_HOUSEHOLD);
    await create(neighbour.appuser);
  });

  describe('what a rule may name', () => {
    it('refuses, on create and on update, a merchant name with nothing left once normalized', async () => {
      const { owner } = await households();
      const rule = await create(owner.appuser);
      const nameless = { actions: [{ merchantName: '\u0301 ', type: 'set_merchant' }] };

      const created = await rules.as(owner.appuser).post('/v1/rule').send({ conditions: [netflix], name: 'Nameless', ...nameless });
      const updated = await rules.as(owner.appuser).patch(`/v1/rule/${rule.ruleKey}`).send(nameless);

      for (const response of [created, updated]) {
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: 'bad_request', message: expect.stringMatching(/merchant name has no letters, digits or symbols/iu) });
      }
      expect(await list(owner.appuser)).toEqual([expect.objectContaining({ actions: [hide], ruleKey: rule.ruleKey })]);
    });

    it('accepts the household\'s own category, merchant, tag and accounts', async () => {
      const { owner, privateAccount } = await households();
      const category = await addCategory(db.em(), owner, 'Streaming');
      const merchant = await addMerchant(db.em(), owner, 'Netflix');
      const tag = await addTag(owner, 'Subscriptions');

      const response = await rules.as(owner.appuser).post('/v1/rule').send({
        actions: [{ categoryId: category.categoryKey, type: 'set_category' }, { merchantId: merchant.transactionMerchantKey, type: 'set_merchant' }, { tagIds: [tag.tagKey], type: 'add_tags' }],
        conditions: [{ field: 'account', operator: 'in', values: [owner.account.accountKey, privateAccount.accountKey] }, { field: 'category', operator: 'in', values: ['uncategorized', category.categoryKey] }],
        name: 'Everything',
      });

      expect(response.status).toBe(201);
    });

    it.each([
      ['category action', (n: Refs) => ({ actions: [hide, { categoryId: n.category, type: 'set_category' }] }), 'actions[1]'],
      ['merchant action', (n: Refs) => ({ actions: [{ merchantId: n.merchant, type: 'set_merchant' }] }), 'actions[0]'],
      ['tag action', (n: Refs) => ({ actions: [{ tagIds: [n.tag], type: 'add_tags' }] }), 'actions[0]'],
      ['account condition', (n: Refs) => ({ conditions: [netflix, { field: 'account', operator: 'not_in', values: [n.account] }] }), 'conditions[1]'],
      ['category condition', (n: Refs) => ({ conditions: [{ field: 'category', operator: 'in', values: [n.category] }] }), 'conditions[0]'],
    ])('refuses another household\'s %s and names it', async (_label, body, path) => {
      const { neighbour, owner } = await households();
      const refs: Refs = {
        account: neighbour.account.accountKey,
        category: (await addCategory(db.em(), neighbour, 'Theirs')).categoryKey,
        merchant: (await addMerchant(db.em(), neighbour, 'Theirs')).transactionMerchantKey,
        tag: (await addTag(neighbour, 'Theirs')).tagKey,
      };

      const response = await rules.as(owner.appuser).post('/v1/rule').send({ actions: [hide], conditions: [netflix], name: 'Sneaky', ...body(refs) });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain(path);
      expect(await db.em().count(Rule, {}, { filters: false })).toBe(0);
    });

    it.each<[string, (n: Refs) => Record<string, unknown>, string, string]>([
      ['category action', (n) => ({ actions: [hide, { categoryId: n.category, type: 'set_category' }] }), 'body.actions[1].categoryId', 'Category'],
      ['merchant action', (n) => ({ actions: [{ merchantId: n.merchant, type: 'set_merchant' }] }), 'body.actions[0].merchantId', 'Merchant'],
      ['tag action', (n) => ({ actions: [{ tagIds: [n.tag], type: 'add_tags' }] }), 'body.actions[0].tagIds', 'Tag'],
      ['account condition', (n) => ({ conditions: [netflix, { field: 'account', operator: 'in', values: [n.account] }] }), 'body.conditions[1].values', 'Account'],
      ['category condition', (n) => ({ conditions: [{ field: 'category', operator: 'in', values: [n.category] }] }), 'body.conditions[0].values', 'Category'],
      ['currency condition', () => ({ conditions: [{ field: 'currency', operator: 'in', values: ['ZZZ'] }] }), 'body.conditions[0].values', 'Currency'],
      ['transaction type condition', () => ({ conditions: [{ field: 'transactionType', operator: 'in', values: ['NOWHERE'] }] }), 'body.conditions[0].values', 'Transaction type'],
    ])('answers a %s that is not found with the code and the path, the same on create, update and preview', async (_label, body, path, what) => {
      const { neighbour, owner } = await households();
      const rule = await create(owner.appuser);
      const em = db.em();
      const gone = { account: await addAccount(em, owner), category: await addCategory(em, owner, 'Gone'), merchant: await addMerchant(em, owner, 'Gone'), tag: await addTag(owner, 'Gone') };
      for (const entity of Object.values(gone)) entity.deletedAt = new Date();
      await em.persist(Object.values(gone)).flush();
      const unknown: Refs = { account: 2_000_000_000, category: 2_000_000_000, merchant: 2_000_000_000, tag: 2_000_000_000 };
      const deleted: Refs = { account: gone.account.accountKey, category: gone.category.categoryKey, merchant: gone.merchant.transactionMerchantKey, tag: gone.tag.tagKey };
      const theirs: Refs = {
        account: neighbour.account.accountKey,
        category: (await addCategory(db.em(), neighbour, 'Theirs')).categoryKey,
        merchant: (await addMerchant(db.em(), neighbour, 'Theirs')).transactionMerchantKey,
        tag: (await addTag(neighbour, 'Theirs')).tagKey,
      };

      for (const refs of [unknown, deleted, theirs]) {
        const draft = { actions: [hide], conditions: [netflix], ...body(refs) };
        const as = rules.as(owner.appuser);
        for (const response of [
          await as.post('/v1/rule').send({ ...draft, name: 'New' }),
          await as.patch(`/v1/rule/${rule.ruleKey}`).send(draft),
          await as.post('/v1/rule/preview').send(draft),
        ]) {
          expect(response.status).toBe(400);
          expect(response.body).toEqual({ code: 'rule_reference_not_found', details: { path }, message: `Validation error: ${what} not found at "${path}"` });
        }
      }
    });

    it.each([
      ['the owner\'s private account', false],
      ['the owner\'s private account they can only view', true],
    ])('answers a partner naming %s as it answers an unknown account', async (_label, shared) => {
      const { owner, partner, privateAccount } = await households();
      if (shared) await addShare(db.em(), owner, privateAccount, partner, 'read');
      const rule = await create(owner.appuser);
      const as = rules.as(partner);
      const naming = async (accountKey: number) => {
        const draft = { actions: [hide], conditions: [{ field: 'account', operator: 'not_in', values: [accountKey] }] };
        const responses = [
          await as.post('/v1/rule').send({ ...draft, name: 'Peek' }),
          await as.patch(`/v1/rule/${rule.ruleKey}`).send(draft),
          await as.post('/v1/rule/preview').send(draft),
        ];
        return responses.map(({ body, status }) => ({ body, status }));
      };

      const answers = await naming(privateAccount.accountKey);

      expect(answers).toEqual(await naming(2_000_000_000));
      expect(answers.map(({ status }) => status)).toEqual([400, 400, 400]);
      expect(await list(owner.appuser)).toEqual([expect.objectContaining({ conditions: [netflix], ruleKey: rule.ruleKey })]);
    });

    it('lets a partner who can change the owner\'s private account name it in a rule', async () => {
      const { owner, partner, privateAccount } = await households();
      await addShare(db.em(), owner, privateAccount, partner, 'write');

      const response = await rules.as(partner).post('/v1/rule').send({ actions: [hide], conditions: [{ field: 'account', operator: 'in', values: [privateAccount.accountKey] }], name: 'Shared' });

      expect(response.status).toBe(201);
    });

    it('does not let the partner take over a rule that names the owner\'s private account', async () => {
      const { owner, partner, privateAccount } = await households();
      const rule = await create(owner.appuser, { conditions: [{ field: 'account', operator: 'in', values: [privateAccount.accountKey] }] });

      const response = await rules.as(partner).patch(`/v1/rule/${rule.ruleKey}`).send({ actions: [{ type: 'set_notes', value: 'seen' }] });

      expect(response.status).toBe(400);
      expect(await db.em().findOneOrFail(Rule, { ruleKey: rule.ruleKey }, { filters: false })).toMatchObject({ actions: [hide] });
    });

    describe('an edit that can widen the rule', () => {
      const onPrivate = (account: Account) => ({ field: 'account', operator: 'in', values: [account.accountKey] });

      /** The owner's rule over their private account, narrowed by a merchant: hides what it matches. */
      async function privateRule(owner: Appuser, privateAccount: Account, body: Record<string, unknown> = {}): Promise<RuleDto> {
        return create(owner, { actions: [hide], conditions: [onPrivate(privateAccount), netflix], match: 'all', ...body });
      }

      /** The owner types a transaction on their private account, which runs the household's rules. */
      async function enter(household: Awaited<ReturnType<typeof seedHousehold>>, account: Account, merchant: string): Promise<Transaction> {
        const response = await accounts.as(household.appuser).post(`/v1/account/${account.accountKey}/transaction`).send({
          settlementAmount: 9.5,
          settlementCurrencyId: household.currency.currencyKey,
          transactionDate: '2026-07-20T12:00:00Z',
          transactionMerchantName: merchant,
          transactionTypeId: household.types.cardPayment.transactionTypeKey,
        });
        expect(response.status).toBe(201);
        return db.em().findOneOrFail(Transaction, { accountKey: account }, { filters: false, orderBy: { transactionKey: 'DESC' } });
      }

      it.each([
        ['switch it from all to any conditions', {}, { match: 'any' }, 'Pharmacy'],
        ['switch it back on', { active: false }, { active: true }, 'Netflix'],
      ])('does not let the partner %s when it names the owner\'s private account', async (_label, initial, change, merchant) => {
        const { owner, partner, privateAccount } = await households();
        const rule = await privateRule(owner.appuser, privateAccount, initial);

        const response = await rules.as(partner).patch(`/v1/rule/${rule.ruleKey}`).send(change);

        expect(response.status).toBe(400);
        expect(response.body.message).toContain('conditions[0]');
        const stored = await db.em().findOneOrFail(Rule, { ruleKey: rule.ruleKey }, { filters: false });
        expect(stored).toMatchObject({ active: rule.active, match: 'all', ownerAppuserKey: expect.objectContaining({ appuserKey: owner.appuser.appuserKey }), stopProcessing: false });

        const entered = await enter(owner, privateAccount, merchant);
        expect(entered).toMatchObject({ hidden: false });
      });

      it.each([
        ['renames it', { name: 'Streaming' }],
        ['switches it off', { active: false }],
        ['changes its stop setting', { stopProcessing: true }],
        ['sends what it already has', { active: true, match: 'all', stopProcessing: false }],
      ])('keeps the owner when the partner %s', async (_label, change) => {
        const { owner, partner, privateAccount } = await households();
        const rule = await privateRule(owner.appuser, privateAccount);

        const response = await rules.as(partner).patch(`/v1/rule/${rule.ruleKey}`).send(change);

        expect(response.status).toBe(200);
        expect(response.body.rule).toMatchObject({ ...change, ownerAppuserKey: owner.appuser.appuserKey });
      });

      it.each([
        ['switch it from all to any conditions', {}, { match: 'any' }],
        ['switch it back on', { active: false }, { active: true }],
      ])('makes the partner the owner when they %s and can see everything it names', async (_label, initial, change) => {
        const { owner, partner } = await households();
        const rule = await create(owner.appuser, { conditions: [onPrivate(owner.account), netflix], ...initial });

        const response = await rules.as(partner).patch(`/v1/rule/${rule.ruleKey}`).send(change);

        expect(response.status).toBe(200);
        expect(response.body.rule).toMatchObject({ ...change, ownerAppuserKey: partner.appuserKey });
      });

      it.each([
        ['switch it from all to any conditions', {}, { match: 'any' }],
        ['switch it back on', { active: false }, { active: true }],
      ])('does not let a partner who can only view the owner\'s private account %s when it names that account', async (_label, initial, change) => {
        const { owner, partner, privateAccount } = await households();
        await addShare(db.em(), owner, privateAccount, partner, 'read');
        const rule = await privateRule(owner.appuser, privateAccount, initial);

        const response = await rules.as(partner).patch(`/v1/rule/${rule.ruleKey}`).send(change);

        expect(response.status).toBe(400);
        expect(response.body.message).toContain('conditions[0]');
        const stored = await db.em().findOneOrFail(Rule, { ruleKey: rule.ruleKey }, { filters: false });
        expect(stored).toMatchObject({ active: rule.active, match: 'all', ownerAppuserKey: expect.objectContaining({ appuserKey: owner.appuser.appuserKey }) });
      });

      it('leaves the owner\'s private transactions alone once the partner has taken over a rule they can see', async () => {
        const { owner, partner, privateAccount } = await households();
        const rule = await create(owner.appuser, { actions: [hide], active: false });

        const response = await rules.as(partner).patch(`/v1/rule/${rule.ruleKey}`).send({ active: true });

        expect(response.status).toBe(200);
        expect(await enter(owner, privateAccount, 'Netflix')).toMatchObject({ hidden: false });
        expect(await enter(owner, owner.account, 'Netflix')).toMatchObject({ hidden: true });
      });
    });

    it('refuses a deleted tag', async () => {
      const { owner } = await households();
      const tag = await addTag(owner, 'Old');
      tag.deletedAt = new Date();
      await db.em().upsert(tag);

      const response = await rules.as(owner.appuser).post('/v1/rule').send({ actions: [{ tagIds: [tag.tagKey], type: 'add_tags' }], conditions: [netflix], name: 'Old tag' });

      expect(response.status).toBe(400);
    });
  });

  describe('previewing a draft', () => {
    const draft = { actions: [hide], conditions: [{ field: 'description', operator: 'contains', value: 'netflix' }], match: 'all' };

    async function netflixRows() {
      const { neighbour, owner, partner, privateAccount } = await households();
      const netflixMerchant = await addMerchant(db.em(), owner, 'Netflix');
      const at = new Date('2026-07-10T12:00:00Z');
      const shared = await addTransaction(db.em(), owner, { amount: -12.99, date: at, merchant: netflixMerchant, status: 'BOOKED' });
      const ownersPrivate = await addTransaction(db.em(), owner, { account: privateAccount, amount: -12.99, date: at, merchant: netflixMerchant, status: 'BOOKED' });
      await addTransaction(db.em(), neighbour, { amount: -12.99, date: at, merchant: await addMerchant(db.em(), neighbour, 'Netflix'), status: 'BOOKED' });
      return { neighbour, owner, ownersPrivate, partner, shared };
    }

    const keys = (body: { transactions: { transactionKey: number }[] }) => body.transactions.map((row) => row.transactionKey).sort();

    it('shows the partner the household\'s rows but not the owner\'s private-account rows', async () => {
      const { owner, ownersPrivate, partner, shared } = await netflixRows();

      const asPartner = await rules.as(partner).post('/v1/rule/preview').send(draft);
      const asOwner = await rules.as(owner.appuser).post('/v1/rule/preview').send(draft);

      expect(asPartner.status).toBe(200);
      expect(asPartner.body).toMatchObject({ changeCount: 1, matchCount: 1 });
      expect(keys(asPartner.body)).toEqual([shared.transactionKey]);
      expect(asOwner.body).toMatchObject({ changeCount: 2, matchCount: 2 });
      expect(keys(asOwner.body)).toEqual([shared.transactionKey, ownersPrivate.transactionKey].sort());
    });

    it('shows another household nothing of ours', async () => {
      const { neighbour, shared } = await netflixRows();

      const response = await rules.as(neighbour.appuser).post('/v1/rule/preview').send(draft);

      expect(response.status).toBe(200);
      expect(response.body.matchCount).toBe(1);
      expect(keys(response.body)).not.toContain(shared.transactionKey);
    });

    it('refuses a draft naming what the previewer cannot see, as saving would', async () => {
      const { partner, privateAccount } = await households();

      const response = await rules.as(partner).post('/v1/rule/preview').send({ ...draft, conditions: [{ field: 'account', operator: 'in', values: [privateAccount.accountKey] }] });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('conditions[0]');
    });

    it('validates the draft like a rule and caps the sample', async () => {
      const { owner } = await households();

      expect((await rules.as(owner.appuser).post('/v1/rule/preview').send({ ...draft, conditions: [] })).status).toBe(400);
      expect((await rules.as(owner.appuser).post('/v1/rule/preview').send({ ...draft, limit: 1000 })).status).toBe(400);
      expect(await db.em().count(Rule, {}, { filters: false })).toBe(0);
    });
  });

  describe('validation', () => {
    it('names the failing condition', async () => {
      const { owner } = await households();

      const response = await rules.as(owner.appuser).post('/v1/rule').send({ actions: [hide], conditions: [netflix, { field: 'amount', max: 5, min: 10, operator: 'between' }], name: 'Bad' });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('conditions[1]');
    });

    it('names the failing action', async () => {
      const { owner } = await households();

      const response = await rules.as(owner.appuser).post('/v1/rule').send({ actions: [hide, { type: 'set_description', value: '  ' }], conditions: [netflix], name: 'Bad' });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('actions[1]');
    });

    it.each(['TRANSFER_IN', 'TRANSFER_OUT'])('cannot set the transaction type to %s', async (type) => {
      const { owner } = await households();

      const response = await rules.as(owner.appuser).post('/v1/rule').send({ actions: [{ type: 'set_transaction_type', value: type }], conditions: [netflix], name: 'Transfer' });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('actions[0]');
      expect(await db.em().count(Rule, {}, { filters: false })).toBe(0);
    });

    it.each([
      ['a negative amount', { field: 'amount', operator: 'lt', value: -20 }],
      ['an amount with more than four decimals', { field: 'amount', operator: 'eq', value: 1.00001 }],
      ['a regular expression operator', { field: 'description', operator: 'matches', value: '.*' }],
      ['an unknown field', { field: 'balance', operator: 'gt', value: 1 }],
    ])('refuses %s', async (_label, condition) => {
      const { owner } = await households();

      const response = await rules.as(owner.appuser).post('/v1/rule').send({ actions: [hide], conditions: [condition], name: 'Bad' });

      expect(response.status).toBe(400);
    });

    it('refuses a rule without conditions or actions, or with the same action twice', async () => {
      const { owner } = await households();
      const post = (body: Record<string, unknown>) => rules.as(owner.appuser).post('/v1/rule').send({ actions: [hide], conditions: [netflix], name: 'Bad', ...body });

      expect((await post({ conditions: [] })).status).toBe(400);
      expect((await post({ actions: [] })).status).toBe(400);
      expect((await post({ actions: [hide, hide] })).status).toBe(400);
    });
  });
});

interface Refs { account: number; category: number; merchant: number; tag: number }
