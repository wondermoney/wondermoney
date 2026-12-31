import { expect, it, vi } from 'vitest';

import { currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { GoalService } from '../goal.service';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

it.runIf(process.env['TEST_POSTGRES_URL']).each([
  { code: 'JPY', required: 334 },
  { code: 'EUR', required: 333.34 },
  { code: 'KWD', required: 333.334 },
])('puts a $code goal back on track once the month\'s amount is assigned', async ({ code, required }) => {
  const em = db.em();
  const currency = await currencyFor(em, code);
  const household = await seedHousehold(em);
  household.appuser.currencyKey = currency;
  household.account.currencyKey = currency;
  await em.flush();
  const service = new GoalService(em);
  const context = { appuserKey: household.appuser.appuserKey, currencyKey: currency.currencyKey, tenantKey: household.tenant.tenantKey };
  const now = new Date();
  const targetDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 3, 1));
  const { goalKey } = await service.createGoal({ ...context, name: 'Trip', targetAmount: 1000, targetDate });

  const before = await service.getGoal({ ...context, goalKey });
  expect(before.summary).toMatchObject({ monthlyShortfall: required, requiredMonthlyContribution: required, status: 'behind' });
  const after = await service.assignMoneyToGoal({ ...context, amount: required, goalKey });
  expect(after.summary).toMatchObject({ availableAmount: required, monthlyShortfall: 0, status: 'on_track' });
  expect((await service.listGoals(context)).find((goal) => goal.goalKey === goalKey)?.summary.status).toBe('on_track');
});
