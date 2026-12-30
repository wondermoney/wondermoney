import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addMerchant, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Rule } from '@entity/Rule';
import ruleRoutes from '@route/rule';

const POLL_MS = 20;

/** Two edits of one rule at once: the second is judged against the rule the first one left. */
describe.skipIf(!process.env['TEST_POSTGRES_URL'])('editing a rule while another edit of it is saved', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const rules = tenantHttp('/v1/rule', ruleRoutes);

  it('does not put back the merchant the first edit took out', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const clinic = await addMerchant(em, household, 'Private Clinic');
    await addTransaction(em, household, { account: await addAccount(em, household, { isPrivate: true }), amount: -20, date: new Date('2026-07-10T12:00:00Z'), merchant: clinic, status: 'BOOKED' });
    const actions = [{ merchantId: clinic.transactionMerchantKey, type: 'set_merchant' as const }];
    const { body } = await rules.as(household.appuser).post('/v1/rule').send({ actions, conditions: [{ field: 'description', operator: 'contains', value: 'visit' }], name: 'Visits' }).expect(201);
    const { ruleKey } = body.rule as { ruleKey: number };
    const changed = { actions: [{ type: 'mark_reviewed' as const }], conditions: [{ field: 'description' as const, operator: 'contains' as const, source: 'cleaned' as const, value: 'groceries' }] };

    // Not `transactional`: the request would join its transaction.
    const first = db.em().fork();
    await first.begin();
    await first.nativeUpdate(Rule, { ruleKey }, changed, { filters: false });
    const second = rules.as(partner).patch(`/v1/rule/${ruleKey}`).send({ actions: [...actions, { type: 'mark_reviewed' }] }).then((response) => response);
    try {
      await vi.waitFor(async () => {
        const [row] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
        expect(row?.waiting).toBe(1);
      }, { interval: POLL_MS, timeout: 5000 });
    } finally {
      await first.commit();
    }

    expect((await second).status).toBe(400);
    expect(await db.em().fork().findOneOrFail(Rule, { ruleKey }, { filters: false })).toMatchObject(changed);
  });
});
