import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

const enqueue = vi.hoisted(() => ({ send: vi.fn(() => Promise.resolve('job')), sendAfter: vi.fn(() => Promise.resolve('job')) }));

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addCategory, addPartner, addShare, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import { AccountShare, AccountShareAccess } from '@entity/AccountShare';
import type { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import accountRoutes from '@route/account';
import budgetRoutes from '@route/budget';
import goalRoutes from '@route/goal';
import ruleRoutes from '@route/rule';
import { claimRequestKey, fingerprintOf, releaseRequestKey, saveAnswer } from '@service/request-key/request-key.service';
import logger from '@utils/logger';

/*
 * What an `Idempotency-Key` promises, whichever route it is sent to (every route by itself is in
 * `request-key-routes.http.test.ts`). The two kinds of route are both here: a goal, whose whole
 * request is one transaction, and a hand-typed transaction, whose service saves the answer itself.
 */
describe('a request sent with a key', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const goals = tenantHttp('/v1/goals', goalRoutes);
  const accounts = tenantHttp('/v1/account', accountRoutes, { enqueue });
  const budgets = tenantHttp('/v1/budget', budgetRoutes);
  const rules = tenantHttp('/v1/rule', ruleRoutes);

  const KEY = 'one-saved-form-key';
  const TRIP = { name: 'Trip', targetAmount: 500 };

  const query = <T>(sql: string, params: unknown[] = []) => db.em().execute<T[]>(sql, params);
  const count = async (table: string, where = 'true') => (await query<{ n: number }>(`select count(*)::int as n from "${table}" where ${where}`))[0]?.n;
  const saveGoal = (user: Appuser, body: object = TRIP, key = KEY) => goals.as(user).post('/v1/goals').set('Idempotency-Key', key).send(body);
  const entry = (household: Household, patch: object = {}) => ({ settlementAmount: '12.5', settlementCurrencyId: household.currency.currencyKey, transactionDate: '2026-07-17', transactionMerchantName: 'Corner shop', transactionTypeId: household.types.cardPayment.transactionTypeKey, ...patch });
  const saveEntry = (user: Appuser, account: Account, body: object, key = KEY) => accounts.as(user).post(`/v1/account/${account.accountKey}/transaction`).set('Idempotency-Key', key).send(body);

  describe('the key itself', () => {
    it.each([
      ['too short', 'abc'], ['too long', 'a'.repeat(101)], ['empty', ''], ['with other characters', 'form opened once 0001'], ['sent twice', `${KEY}, ${KEY}`],
    ])('is refused when it is %s, and nothing is saved', async (_case, key) => {
      const { appuser } = await seedHousehold(db.em());
      const response = await saveGoal(appuser, TRIP, key);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'request_key_invalid' });
      expect(await count('goal')).toBe(0);
    });

    it('is optional: without one the same request twice adds two, and nothing is kept', async () => {
      const { appuser } = await seedHousehold(db.em());
      await goals.as(appuser).post('/v1/goals').send(TRIP).expect(201);
      await goals.as(appuser).post('/v1/goals').send(TRIP).expect(201);
      expect(await count('goal')).toBe(2);
      expect(await count('keyed_request')).toBe(0);
    });

    it('is never stored as it was sent', async () => {
      const { appuser } = await seedHousehold(db.em());
      await saveGoal(appuser).expect(201);
      const [row] = await query<{ row: string }>('select k::text as row from keyed_request k');
      expect(row?.row).not.toContain(KEY);
    });

    it('belongs to one request: another body or another route is refused, and the first answer still stands', async () => {
      const household = await seedHousehold(db.em());
      const first = await saveGoal(household.appuser).expect(201);
      const changed = await saveGoal(household.appuser, { ...TRIP, targetAmount: 600 });
      expect(changed.status).toBe(422);
      expect(changed.body).toMatchObject({ code: 'request_key_reused' });
      const elsewhere = await saveEntry(household.appuser, household.account, entry(household));
      expect(elsewhere.status).toBe(422);
      expect(elsewhere.body).toMatchObject({ code: 'request_key_reused' });
      expect(await count('goal')).toBe(1);
      expect(await count('transaction')).toBe(0);
      expect((await saveGoal(household.appuser, { targetAmount: 500, name: 'Trip' }).expect(201)).text).toBe(first.text); // eslint-disable-line perfectionist/sort-objects -- the same body in another order
    });

    it('is one person\'s in one household: the same key elsewhere adds its own', async () => {
      const ours = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), ours);
      const theirs = await seedHousehold(db.em());
      const answers = [await saveGoal(ours.appuser), await saveGoal(partner), await saveGoal(theirs.appuser)];
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(new Set(answers.map(({ body }) => (body as { goal: { goalKey: number } }).goal.goalKey)).size).toBe(3);

      // The partner moves to the other household: what the key answered in the first stays there.
      const em = db.em();
      await em.nativeDelete(AppuserTenant, { appuserKey: partner });
      em.create(AppuserTenant, { appuserKey: partner, recordActive: true, tenantKey: theirs.tenant }, { partial: true });
      await em.flush();
      const moved = await saveGoal(partner).expect(201);
      expect(answers.map(({ text }) => text)).not.toContain(moved.text);
      expect(await count('goal', `tenant_key = ${theirs.tenant.tenantKey}`)).toBe(2);
    });

    it('is forgotten after a day', async () => {
      const { appuser } = await seedHousehold(db.em());
      await saveGoal(appuser).expect(201);
      await query("update keyed_request set expires_at = now() - interval '1 second' returning 1");
      await saveGoal(appuser, { ...TRIP, name: 'Car' }).expect(201);
      expect(await count('goal')).toBe(2);
      expect(await count('keyed_request', "expires_at > now() + interval '23 hours'")).toBe(1);
    });
  });

  describe('when the first request did not save', () => {
    it('a refused one can be corrected and sent again with the same key', async () => {
      const household = await seedHousehold(db.em());
      await saveGoal(household.appuser, { name: '' }).expect(400);
      await saveGoal(household.appuser).expect(201);

      const key = 'another-form-0001';
      await saveEntry(household.appuser, household.account, entry(household, { categoryId: '999999' }), key).expect(404);
      await saveEntry(household.appuser, household.account, entry(household), key).expect(201);
      expect([await count('goal'), await count('transaction')]).toEqual([1, 1]);
    });

    it.each([
      ['a goal', 'goal_activity', 'goal', async (household: Household) => saveGoal(household.appuser)],
      ['a hand-typed transaction', 'transaction_audit_log', 'transaction', async (household: Household) => saveEntry(household.appuser, household.account, entry(household))],
    ])('a failure while saving the answer of %s undoes the change, and the next one goes through', async (_name, _last, table, send) => {
      const household = await seedHousehold(db.em());
      await query("create or replace function wm_refuse_answer() returns trigger language plpgsql as $$ begin raise exception 'no answer'; end $$");
      await query('create trigger wm_refuse_answer before update on keyed_request for each row execute function wm_refuse_answer()');
      const logged = [vi.spyOn(logger, 'error'), vi.spyOn(logger, 'warn')];
      try {
        expect((await send(household)).status).toBe(500);
        // The failure is logged, without the key it was sent with or the answer that could not be saved.
        const text = JSON.stringify(logged.flatMap((spy) => spy.mock.calls), (_name, value: unknown) => (value instanceof Error ? { message: value.message, stack: value.stack } : value));
        expect(text).toContain('Something went wrong');
        for (const secret of [KEY, 'possibleDuplicate', 'Trip']) expect(text).not.toContain(secret);
      } finally {
        for (const spy of logged) spy.mockRestore();
        await query('drop trigger wm_refuse_answer on keyed_request');
      }
      expect([await count(table), await count('keyed_request')]).toEqual([0, 0]);
      expect((await send(household)).status).toBe(201);
      expect(await count(table)).toBe(1);
      expect((await query<{ balance: number }>('select balance from account where account_key = ?', [household.account.accountKey]))[0]?.balance).toBe(table === 'transaction' ? 987.5 : 1000);
    });

    it.each([
      ['the merchant\'s category', 'appuser_merchant_category'],
      ['the AI outcome', 'transaction_enrichment'],
      ['the audit entry', 'transaction_audit_log'],
    ])('a hand-typed transaction is saved without %s when that fails, with a key as without', async (_name, table) => {
      const saved: unknown[] = [];
      for (const key of [undefined, KEY]) {
        const household = await seedHousehold(db.em());
        const category = await addCategory(db.em(), household, 'Groceries');
        const body = entry(household, { categoryId: String(category.categoryKey) });
        // Away, so that the statement itself fails, a read or a write.
        await query(`alter table "${table}" rename to wm_away`);
        try {
          const sent = key ? saveEntry(household.appuser, household.account, body, key) : accounts.as(household.appuser).post(`/v1/account/${household.account.accountKey}/transaction`).send(body);
          expect((await sent).status).toBe(201);
        } finally {
          await query(`alter table wm_away rename to "${table}"`);
        }
        const mine = `tenant_key = ${household.tenant.tenantKey}`;
        const appuser = `appuser_key = ${household.appuser.appuserKey}`;
        saved.push({
          audited: await count('transaction_audit_log', mine),
          balance: (await query<{ balance: number }>('select balance from account where account_key = ?', [household.account.accountKey]))[0]?.balance,
          categorized: await count('appuser_transaction_category', appuser),
          learned: await count('appuser_merchant_category', appuser),
          transactions: await count('transaction', mine),
          votes: await count('transaction_category_stats', appuser),
        });
      }
      const expected = { audited: table === 'transaction_audit_log' ? 0 : 1, balance: 987.5, categorized: 1, learned: table === 'appuser_merchant_category' ? 0 : 1, transactions: 1, votes: 1 };
      expect(saved).toEqual([expected, expected]);
    });

    it('a process that died takes its change with it, and the next one takes the key over once the claim has run out', async () => {
      const { appuser, tenant } = await seedHousehold(db.em());
      const request = { appuserKey: appuser.appuserKey, fingerprint: fingerprintOf({ body: TRIP, method: 'POST', path: '/v1/goals' }), key: KEY, tenantKey: tenant.tenantKey };
      // All that such a process leaves: the key was taken, and nothing was committed after it.
      await claimRequestKey(db.em(), request);
      await expect(claimRequestKey(db.em(), request, { waitMs: 0 })).rejects.toMatchObject({ code: 'request_key_in_progress' });
      await query("update keyed_request set claimed_until = now() - interval '1 second' returning 1");
      await saveGoal(appuser).expect(201);
      expect(await count('goal')).toBe(1);
    });

    it('an answer that never arrived is given again', async () => {
      const household = await seedHousehold(db.em());
      const first = await saveEntry(household.appuser, household.account, entry(household)).expect(201);
      const again = await saveEntry(household.appuser, household.account, entry(household)).expect(201);
      expect(again.text).toBe(first.text);
      expect(again.headers['content-type']).toBe(first.headers['content-type']);
      expect(await count('transaction')).toBe(1);
      // The second look finds no duplicate of itself: the answer is the first one's.
      expect(again.body).toEqual({ possibleDuplicate: false });
    });
  });

  describe('two at the same time', () => {
    it('add one thing and get one answer, though both bodies are checked against the key', async () => {
      const household = await seedHousehold(db.em());
      const sent = await Promise.all(Array.from({ length: 5 }, () => saveEntry(household.appuser, household.account, entry(household))));
      expect(new Set(sent.map(({ status, text }) => `${status} ${text}`))).toEqual(new Set(['201 {"possibleDuplicate":false}']));
      expect(await count('transaction')).toBe(1);

      const key = 'another-form-0002';
      const [one, other] = await Promise.all([saveGoal(household.appuser, TRIP, key), saveGoal(household.appuser, { ...TRIP, name: 'Car' }, key)]);
      expect([one.status, other.status].sort()).toEqual([201, 422]);
      expect(await count('goal')).toBe(1);
    });

    it('the second is told to come back when the first is still working after the wait', async () => {
      const { appuser, tenant } = await seedHousehold(db.em());
      await claimRequestKey(db.em(), { appuserKey: appuser.appuserKey, fingerprint: 'x', key: KEY, tenantKey: tenant.tenantKey });
      const waiting = await saveGoal(appuser);
      expect(waiting.status).toBe(409);
      expect(waiting.body).toMatchObject({ code: 'request_key_in_progress' });
      expect(Number(waiting.headers['retry-after'])).toBeGreaterThan(0);
      expect(await count('goal')).toBe(0);
    }, 30_000);

    it('the second goes ahead as soon as the first is refused', async () => {
      const { appuser, tenant } = await seedHousehold(db.em());
      const held = await claimRequestKey(db.em(), { appuserKey: appuser.appuserKey, fingerprint: 'x', key: KEY, tenantKey: tenant.tenantKey });
      if (held.status !== 'claimed') throw new Error('The key was not free');
      const second = saveGoal(appuser).then((response) => response);
      await releaseRequestKey(db.em(), held.claim);
      expect((await second).status).toBe(201);
      expect(await count('goal')).toBe(1);
    });

    it('an attempt that lost the key to another can no longer save', async () => {
      const { appuser, tenant } = await seedHousehold(db.em());
      const request = { appuserKey: appuser.appuserKey, fingerprint: 'x', key: KEY, tenantKey: tenant.tenantKey };
      const slow = await claimRequestKey(db.em(), request, { claimSeconds: 0 });
      const next = await claimRequestKey(db.em(), request);
      if (slow.status !== 'claimed' || next.status !== 'claimed') throw new Error('The key was not taken');
      await expect(db.em().transactional((em) => saveAnswer(em, slow.claim, { body: null, status: 201 }))).rejects.toMatchObject({ code: 'request_key_in_progress' });
      // Nor can it give away the key that is now the other's.
      await releaseRequestKey(db.em(), slow.claim);
      await db.em().transactional((em) => saveAnswer(em, next.claim, { body: null, status: 201 }));
      await expect(claimRequestKey(db.em(), request)).resolves.toMatchObject({ answer: { status: 201 }, status: 'answered' });
    });

    it('two rules created at once with different keys still both find a place', async () => {
      const { appuser } = await seedHousehold(db.em());
      const rule = (name: string) => rules.as(appuser).post('/v1/rule').set('Idempotency-Key', `rule-form-${name}-0001`).send({ actions: [{ type: 'hide' }], conditions: [{ field: 'description', operator: 'contains', value: name }], name });
      const sent = await Promise.all([rule('gym-pass'), rule('car-wash'), rule('cinemas')]);
      expect(sent.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(await count('rule')).toBe(3);
    });
  });

  describe('access is checked again on a repeat', () => {
    it('someone who became a viewer is refused as on any write', async () => {
      const household = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      await saveGoal(partner).expect(201);
      await db.em().nativeUpdate(AppuserTenant, { appuserKey: partner }, { role: HouseholdRole.VIEWER });
      const again = await saveGoal(partner);
      expect(again.status).toBe(403);
      expect(again.body).toMatchObject({ code: 'household_read_only' });
    });

    it('someone who can no longer write to the account is refused, and one who no longer sees it does not find it', async () => {
      const household = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const account = await addAccount(db.em(), household, { isPrivate: true });
      await addShare(db.em(), household, account, partner, 'write');
      const plan = (key: string) => accounts.as(partner).post(`/v1/account/${account.accountKey}/transaction`).set('Idempotency-Key', key).send(entry(household));
      await plan(KEY).expect(201);
      await db.em().nativeUpdate(AccountShare, { accountKey: account }, { access: AccountShareAccess.READ });
      expect((await plan(KEY)).body).toMatchObject({ code: 'account_read_only' });
      await db.em().nativeUpdate(AccountShare, { accountKey: account }, { deletedAt: new Date() });
      expect((await plan(KEY)).status).toBe(404);
    });

    it('a budget that became another member\'s own is not found', async () => {
      const household = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const { budgetKey } = (await budgets.as(household.appuser).post('/v1/budget').send({ incomes: [] }).expect(201)).body as { budgetKey: number };
      const add = () => budgets.as(partner).post(`/v1/budget/${budgetKey}/incomes`).set('Idempotency-Key', KEY).send({ incomes: [{ amount: 100, isRecurrent: false, name: 'Gift' }] });
      await add().expect(200);
      await add().expect(200);
      await query('update budget set owner_appuser_key = ? where budget_key = ? returning 1', [household.appuser.appuserKey, budgetKey]);
      expect((await add()).status).toBe(404);
    });

    it('the goal a repeat answers is read again, for what the person may see now', async () => {
      const household = await seedHousehold(db.em());
      const { goal: { goalKey } } = (await saveGoal(household.appuser)).body as { goal: { goalKey: number } };
      const assign = () => goals.as(household.appuser).post(`/v1/goals/${goalKey}/assign`).set('Idempotency-Key', randomKey).send({ amount: 100 });
      const randomKey = randomUUID();
      const first = await assign().expect(200);
      expect((await assign().expect(200)).text).toBe(first.text);
      expect(await count('keyed_request', 'answer_body is null and answer_status = 200')).toBe(1);
    });
  });

  it('a failed event or job after the change does not undo it', async () => {
    const { appuser } = await seedHousehold(db.em());
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    await query('alter table analytics_outbox rename to analytics_outbox_away');
    try {
      await saveGoal(appuser).expect(201);
    } finally {
      await query('alter table analytics_outbox_away rename to analytics_outbox');
      vi.unstubAllEnvs();
    }
    expect(await count('goal')).toBe(1);
  });
});
