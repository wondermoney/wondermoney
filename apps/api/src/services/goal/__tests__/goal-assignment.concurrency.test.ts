import { expect, it, vi } from 'vitest';

import { addPartner, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { ExchangeRate } from '@entity/ExchangeRate';
import { BadRequestError } from '@utils/errors';

import { GoalService } from '../goal.service';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

it.runIf(process.env['TEST_POSTGRES_URL'])('keeps two goals from assigning the same available money at once', async () => {
  const em = db.em();
  const household = await seedHousehold(em);
  const usd = await currencyFor(em, 'USD');
  const partner = await addPartner(em, household, { currency: usd });
  const date = new Date(Date.now() - 86_400_000);
  em.create(ExchangeRate, { date, fromCurrency: usd, rate: 1, toCurrency: household.currency }, { partial: true });
  em.create(ExchangeRate, { date, fromCurrency: household.currency, rate: 1, toCurrency: usd }, { partial: true });
  await em.flush();
  const service = new GoalService(em);
  const context = {
    appuserKey: household.appuser.appuserKey,
    currencyKey: household.currency.currencyKey,
    tenantKey: household.tenant.tenantKey,
  };
  const trip = await service.createGoal({ ...context, name: 'Trip', targetAmount: 1000 });
  const partnerContext = { ...context, appuserKey: partner.appuserKey, currencyKey: usd.currencyKey };
  const repairs = await service.createGoal({ ...partnerContext, name: 'Repairs', targetAmount: 1000 });
  const saved = Promise.withResolvers<void>();
  const canCommit = Promise.withResolvers<void>();
  const first = db.em().transactional(async (tx) => {
    await new GoalService(tx).assignMoneyToGoal({ ...context, amount: 700, goalKey: trip.goalKey });
    saved.resolve();
    await canCommit.promise;
  });
  let secondFinished = false;
  const second = Promise.race([saved.promise, first])
    .then(() => new GoalService(db.em()).assignMoneyToGoal({ ...partnerContext, amount: 700, goalKey: repairs.goalKey }))
    .then(() => null, (error: unknown) => error)
    .finally(() => { secondFinished = true; });

  try {
    await vi.waitFor(async () => {
      if (secondFinished) return;
      const [row] = await db.em().getConnection().execute<{ waiting: boolean }[]>(
        `select exists (
           select from pg_stat_activity where datname = current_database() and wait_event = 'advisory'
             and query like '%pg_advisory_xact_lock%'
         ) as waiting`,
      );
      expect(row?.waiting).toBe(true);
    });
  } finally {
    canCommit.resolve();
  }

  await first;
  expect(await second).toBeInstanceOf(BadRequestError);
  await expect(service.getAvailableToAssignSummary(context)).resolves.toMatchObject({ availableToAssign: 300 });
});
