import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addMerchant, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { Rule } from '@entity/Rule';
import { Transaction } from '@entity/Transaction';
import type { TransactionMerchant } from '@entity/TransactionMerchant';
import ruleRoutes from '@route/rule';
import type { RulesExportFile } from '@service/rules/rule-export.schema';

/*
 * A rule names only merchants the member is shown. In a new rule, a preview, an edit or a rules file,
 * a merchant the merchant list leaves out answers like one that does not exist. A rule already there
 * keeps its merchant, whoever opens and saves it, and names it only to the members who know it.
 */
describe('the merchant a rule names', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const rules = tenantHttp('/v1/rule', ruleRoutes);

  const UNKNOWN_KEY = 2_000_000_000;
  const conditions = [{ field: 'description', operator: 'contains', value: 'groceries' }];
  const setMerchant = (merchantId: number) => ({ merchantId, type: 'set_merchant' });

  interface RuleDto { actions: Record<string, unknown>[]; name: string; ownerAppuserKey: number; ruleKey: number }

  const spend = (household: Household, merchant: TransactionMerchant, account?: Account) =>
    addTransaction(db.em(), household, { account, amount: -20, date: new Date('2026-07-10T12:00:00Z'), merchant, status: 'BOOKED' });

  /** Two members: a merchant used only on the owner's private account, one on a shared account, and a neighbour's. */
  async function world() {
    const em = db.em();
    const household = await seedHousehold(em);
    const owner = household.appuser;
    const partner = await addPartner(em, household);
    const privateAccount = await addAccount(em, household, { isPrivate: true });
    const neighbour = await seedHousehold(em);
    const clinic = await addMerchant(em, household, 'Private Clinic');
    const bakery = await addMerchant(em, household, 'Bakery');
    const theirs = await addMerchant(em, neighbour, 'Their Pharmacy');
    await spend(household, clinic, privateAccount);
    await spend(household, bakery);
    await spend(neighbour, theirs);
    // What the rules below match: a shared transaction both members see.
    const groceries = await addTransaction(em, household, { amount: -5, date: new Date('2026-07-11T12:00:00Z'), status: 'BOOKED' });
    groceries.description = 'Groceries';
    await em.flush();
    return { bakery, clinic, groceries, household, neighbour, owner, partner, privateAccount, theirs };
  }

  const keyOf = (merchant: TransactionMerchant) => merchant.transactionMerchantKey;
  const preview = (user: Appuser, merchantId: number) => rules.as(user).post('/v1/rule/preview').send({ actions: [setMerchant(merchantId)], conditions });
  const post = (user: Appuser, merchantId: number, name = 'Groceries') => rules.as(user).post('/v1/rule').send({ actions: [setMerchant(merchantId)], conditions, name });
  const patch = (user: Appuser, ruleKey: number, body: Record<string, unknown>) => rules.as(user).patch(`/v1/rule/${ruleKey}`).send(body);
  const liveRules = () => db.em().fork().find(Rule, { deletedAt: null }, { filters: false, orderBy: { ruleKey: 'asc' } });
  const deleteAccount = (account: Account) => db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { deletedAt: new Date() }, { filters: false });
  const answer = ({ body, status }: { body: unknown; status: number }) => ({ body, status });

  async function create(user: Appuser, merchantId: number): Promise<RuleDto> {
    const response = await post(user, merchantId);
    expect(response.status).toBe(201);
    return response.body.rule as RuleDto;
  }

  const listed = async (user: Appuser) => (await rules.as(user).get('/v1/rule')).body.rules as RuleDto[];
  const exported = async (user: Appuser) => ((await rules.as(user).get('/v1/rule/export')).body as RulesExportFile).rules;
  const importFile = (user: Appuser, merchant: string) => rules.as(user).post('/v1/rule/import').send({
    dryRun: false,
    file: { exportedAt: '2026-07-01T00:00:00Z', format: 'wondermoney-rules', rules: [{ actions: [{ merchant, type: 'set_merchant' }], active: true, conditions: [{ ...conditions[0], source: 'cleaned' }], match: 'all', name: merchant, stopProcessing: false }], version: 1 },
  });

  describe('in a new rule', () => {
    it('answers a merchant left out of the member\'s list, or another household\'s, like an unknown one, in a preview and on create', async () => {
      const { clinic, partner, theirs } = await world();
      const unknown = { create: answer(await post(partner, UNKNOWN_KEY)), preview: answer(await preview(partner, UNKNOWN_KEY)) };
      expect(unknown).toMatchObject({ create: { status: 400 }, preview: { status: 400 } });

      for (const merchant of [clinic, theirs]) {
        expect({ create: answer(await post(partner, keyOf(merchant))), preview: answer(await preview(partner, keyOf(merchant))) }).toEqual(unknown);
      }
      expect(await liveRules()).toEqual([]);
    });

    it('takes a merchant from the member\'s own private account, one shared with them, or a shared account', async () => {
      const { bakery, clinic, household, owner, partner, privateAccount } = await world();

      for (const [user, merchant] of [[owner, clinic], [owner, bakery], [partner, bakery]] as const) {
        expect((await preview(user, keyOf(merchant))).body).toMatchObject({ changeCount: 1, transactions: [{ changes: { merchant: { merchantKey: keyOf(merchant), name: merchant.name } } }] });
        expect((await post(user, keyOf(merchant))).status).toBe(201);
      }

      await addShare(db.em(), household, privateAccount, partner, 'read');
      expect((await preview(partner, keyOf(clinic))).body).toMatchObject({ transactions: [{ changes: { merchant: { name: 'Private Clinic' } } }] });
      expect((await post(partner, keyOf(clinic))).status).toBe(201);
    });

    it('answers a merchant known only from a deleted account like an unknown one', async () => {
      const { bakery, household, owner } = await world();
      await deleteAccount(household.account);

      expect(answer(await post(owner, keyOf(bakery)))).toEqual(answer(await post(owner, UNKNOWN_KEY)));
    });
  });

  describe('in a rule already there', () => {
    it('stays when another member opens, previews and saves the rule, and the preview leaves its name out', async () => {
      const { clinic, owner, partner } = await world();
      const rule = await create(owner, keyOf(clinic));

      const opened = (await listed(partner))[0]!;
      const previewed = await preview(partner, keyOf(clinic));
      const saved = await patch(partner, rule.ruleKey, { actions: opened.actions, conditions, match: 'all', name: 'Renamed' });
      const switchedOff = await patch(partner, rule.ruleKey, { active: false });
      const switchedOn = await patch(partner, rule.ruleKey, { active: true });

      expect(previewed.status).toBe(200);
      expect(previewed.body).toMatchObject({ changeCount: 1, matchCount: 1, transactions: [{ changes: { merchant: { merchantKey: keyOf(clinic), name: '' } } }] });
      expect([saved.status, switchedOff.status, switchedOn.status]).toEqual([200, 200, 200]);
      expect(switchedOn.body.rule).toMatchObject({ actions: [setMerchant(keyOf(clinic))], active: true, name: 'Renamed' });
      for (const response of [opened, previewed.body, saved.body, switchedOn.body]) expect(JSON.stringify(response)).not.toContain('Clinic');
      // The owner of the private account goes on as before.
      expect((await preview(owner, keyOf(clinic))).body).toMatchObject({ transactions: [{ changes: { merchant: { name: 'Private Clinic' } } }] });
      expect((await patch(owner, rule.ruleKey, { actions: [setMerchant(keyOf(clinic))] })).status).toBe(200);
    });

    const elsewhere = [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'bakery' }];

    it.each<[string, Record<string, unknown>]>([
      ['the conditions', { conditions: elsewhere }],
      ['the match mode', { match: 'any' }],
      ['the conditions, switching the rule on', { active: true, conditions: elsewhere }],
      ['one of two conditions, and the name', { conditions: [...conditions, ...elsewhere], name: 'Wider' }],
      ['the conditions, sending the actions along', { actions: [{ type: 'mark_reviewed' }], conditions: elsewhere }],
    ])('is not found when a member who is not shown it changes %s', async (_label, body) => {
      const { clinic, owner, partner } = await world();
      const rule = await create(owner, keyOf(clinic));
      await patch(owner, rule.ruleKey, { active: false }).expect(200);
      const before = (await listed(owner))[0]!;
      const unknown = answer(await post(partner, UNKNOWN_KEY));

      const sent = body['actions'] ? { ...body, actions: [setMerchant(keyOf(clinic)), { type: 'mark_reviewed' }] } : body;
      expect(answer(await patch(partner, rule.ruleKey, sent))).toEqual(unknown);
      expect((await listed(owner))[0]).toEqual(before);

      // A member who is shown the merchant changes the same.
      expect((await patch(owner, rule.ruleKey, sent)).status).toBe(200);
    });

    it('does not come back to a rule that a member who is not shown it changed without it', async () => {
      const { clinic, owner, partner } = await world();
      const rule = await create(owner, keyOf(clinic));
      const unknown = answer(await post(partner, UNKNOWN_KEY));

      await patch(partner, rule.ruleKey, { actions: [{ type: 'mark_reviewed' }], conditions: elsewhere }).expect(200);

      expect(answer(await patch(partner, rule.ruleKey, { actions: [setMerchant(keyOf(clinic))] }))).toEqual(unknown);
      expect((await listed(owner))[0]).toMatchObject({ actions: [{ type: 'mark_reviewed' }], conditions: elsewhere });
    });

    it('stays when the same rule is sent back, whatever it matches on, and when its other actions change', async () => {
      const { clinic, household, owner, partner } = await world();
      const everyKind = [
        { field: 'description', operator: 'contains', value: ' Groceries ' },
        { field: 'merchant', operator: 'equals', value: 'Shop' },
        { field: 'amount', max: 20.5, min: 1, operator: 'between' },
        { field: 'direction', operator: 'is', value: 'out' },
        { field: 'account', operator: 'in', values: [household.account.accountKey, household.account.accountKey] },
        { field: 'category', operator: 'not_in', values: ['uncategorized'] },
        { field: 'currency', operator: 'in', values: ['eur'] },
      ];
      const { body } = await rules.as(owner).post('/v1/rule').send({ actions: [setMerchant(keyOf(clinic))], conditions: everyKind, match: 'any', name: 'Every kind' }).expect(201);
      const { ruleKey } = body.rule as RuleDto;
      const opened = (await rules.as(partner).get('/v1/rule')).body.rules[0] as Record<string, unknown>;

      for (const sent of [everyKind, opened['conditions']]) {
        expect((await patch(partner, ruleKey, { actions: opened['actions'], conditions: sent, match: 'any', name: 'Same' })).status).toBe(200);
      }
      const added = await patch(partner, ruleKey, { actions: [setMerchant(keyOf(clinic)), { type: 'mark_reviewed' }] });
      expect(added.status).toBe(200);
      expect((await rules.as(partner).put('/v1/rule/order').send({ ruleIds: [ruleKey] })).status).toBe(200);
      expect((await listed(owner))[0]).toMatchObject({ actions: [setMerchant(keyOf(clinic)), { type: 'mark_reviewed' }], conditions: opened['conditions'] });
    });

    it('is previewed as it would be saved: not found once the draft matches something else', async () => {
      const { clinic, owner, partner } = await world();
      await create(owner, keyOf(clinic));
      const draft = (merchantId: number, changes: Record<string, unknown>) => ({ actions: [setMerchant(merchantId)], conditions, ...changes });
      const send = (user: Appuser, merchantId: number, changes: Record<string, unknown>) => rules.as(user).post('/v1/rule/preview').send(draft(merchantId, changes));

      for (const changes of [{ conditions: elsewhere }, { match: 'any' }]) {
        expect(answer(await send(partner, keyOf(clinic), changes))).toEqual(answer(await send(partner, UNKNOWN_KEY, changes)));
        expect((await send(owner, keyOf(clinic), changes)).status).toBe(200);
      }
    });

    it('lets a member who knows it from a deleted account change what the rule matches', async () => {
      const { bakery, household, owner, partner } = await world();
      const rule = await create(owner, keyOf(bakery));
      await deleteAccount(household.account);

      expect((await rules.as(partner).post('/v1/rule/preview').send({ actions: [setMerchant(keyOf(bakery))], conditions: elsewhere })).status).toBe(200);
      expect((await patch(partner, rule.ruleKey, { conditions: elsewhere, match: 'any' })).body.rule).toMatchObject({ actions: [setMerchant(keyOf(bakery))], conditions: elsewhere, match: 'any' });
    });

    it('is applied only to what the rule matches, whatever else the request asks for', async () => {
      const { bakery, groceries, owner, partner } = await world();
      const rule = await create(owner, keyOf(bakery));

      const applied = await rules.as(partner).post(`/v1/rule/${rule.ruleKey}/apply`).send({ conditions: elsewhere, dryRun: true, match: 'any' });

      expect(applied.body).toEqual({ changeCount: 1 });
      expect((await preview(partner, keyOf(bakery))).body).toMatchObject({ transactions: [{ transactionKey: groceries.transactionKey }] });
    });

    it('is replaced only by a merchant the member is shown, whatever another rule names', async () => {
      const { bakery, clinic, owner, partner, theirs } = await world();
      const rule = await create(owner, keyOf(bakery));
      await create(owner, keyOf(clinic));
      const change = (merchantId: number) => patch(partner, rule.ruleKey, { actions: [setMerchant(merchantId)] });
      const unknown = answer(await change(UNKNOWN_KEY));
      expect(unknown.status).toBe(400);

      expect(answer(await change(keyOf(clinic)))).toEqual(unknown);
      expect(answer(await change(keyOf(theirs)))).toEqual(unknown);
      expect(answer(await post(partner, keyOf(clinic)))).toEqual(unknown);
      expect((await liveRules())[0]).toMatchObject({ actions: [setMerchant(keyOf(bakery))], ownerAppuserKey: { appuserKey: owner.appuserKey } });
      expect((await patch(owner, rule.ruleKey, { actions: [setMerchant(keyOf(clinic))] })).status).toBe(200);
    });

    it('does not let another household\'s rule open its merchant to a preview', async () => {
      const { neighbour, partner, theirs } = await world();
      await create(neighbour.appuser, keyOf(theirs));

      expect(answer(await preview(partner, keyOf(theirs)))).toEqual(answer(await preview(partner, UNKNOWN_KEY)));
    });

    it('keeps its name in a preview and in the exported rules when its account was deleted', async () => {
      const { bakery, groceries, household, owner, partner } = await world();
      await create(owner, keyOf(bakery));
      const elsewhere = await addAccount(db.em(), household);
      await db.em().nativeUpdate(Transaction, { transactionKey: groceries.transactionKey }, { accountKey: elsewhere }, { filters: false });
      await deleteAccount(household.account);

      for (const user of [owner, partner]) {
        expect((await preview(user, keyOf(bakery))).body).toMatchObject({ transactions: [{ changes: { merchant: { name: 'Bakery' } } }] });
        expect(answer(await post(user, keyOf(bakery)))).toEqual(answer(await post(user, UNKNOWN_KEY)));
        expect(await exported(user)).toEqual([expect.objectContaining({ actions: [{ merchant: 'Bakery', type: 'set_merchant' }] })]);
      }
    });
  });

  describe('in a rules file', () => {
    it('is exported to the members who know it, and left out of the rule for the others', async () => {
      const { clinic, neighbour, owner, partner } = await world();
      await rules.as(owner).post('/v1/rule').send({ actions: [setMerchant(keyOf(clinic)), { type: 'mark_reviewed' }], conditions, name: 'Visits' }).expect(201);
      await create(owner, keyOf(clinic));

      expect((await exported(owner)).map((rule) => rule.actions)).toEqual([[{ merchant: 'Private Clinic', type: 'set_merchant' }, { type: 'mark_reviewed' }], [{ merchant: 'Private Clinic', type: 'set_merchant' }]]);
      expect((await exported(partner)).map((rule) => rule.actions)).toEqual([[{ type: 'mark_reviewed' }]]);
      expect(await exported(neighbour.appuser)).toEqual([]);
    });

    it('is imported by name, as an unknown one is, when the member is not shown it, and by key when they are', async () => {
      const { bakery, clinic, owner, partner } = await world();
      const imported = async (user: Appuser, name: string) => {
        const { body } = await importFile(user, name).expect(200);
        const [rule] = (await listed(user)).slice(-1);
        await rules.as(user).delete(`/v1/rule/${rule!.ruleKey}`).expect(200);
        return { actions: rule!.actions, body: { ...body, creates: undefined } };
      };
      const unknown = await imported(partner, 'Nowhere');
      expect(unknown).toMatchObject({ actions: [{ merchantName: 'Nowhere', type: 'set_merchant' }], body: { imported: 1, unresolved: [] } });

      expect(await imported(partner, 'Private Clinic')).toEqual({ ...unknown, actions: [{ merchantName: 'Private Clinic', type: 'set_merchant' }] });
      expect(await imported(partner, 'Their Pharmacy')).toEqual({ ...unknown, actions: [{ merchantName: 'Their Pharmacy', type: 'set_merchant' }] });
      expect(await imported(partner, 'Bakery')).toEqual({ ...unknown, actions: [setMerchant(keyOf(bakery))] });
      expect(await imported(owner, 'Private Clinic')).toEqual({ ...unknown, actions: [setMerchant(keyOf(clinic))] });
    });
  });
});
