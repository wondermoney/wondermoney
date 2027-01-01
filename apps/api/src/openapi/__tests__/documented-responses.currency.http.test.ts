import { describe, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Currency } from '@entity/Currency';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import currencyRoutes from '@route/currency';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

describe('the currency responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const currencies = tenantHttp('/v1/currency', currencyRoutes);

  const cases: DocumentedCase[] = [
    {
      call: async (household) => {
        const em = db.em();
        const dollar = (await em.findOne(Currency, { code: 'USD' })) ?? em.create(Currency, { code: 'USD', num: '840' }, { partial: true });
        em.create(ExchangeRateOverride, { createdByAppuserKey: household.appuser, date: new Date('2026-12-01'), fromCurrency: dollar, rate: 0.9, tenantKey: household.tenant, toCurrency: household.currency }, { partial: true });
        await em.flush();
        return currencies.as(household.appuser).get('/v1/currency/rates');
      },
      route: 'GET /v1/currency/rates',
    },
  ];

  itAnswersAsDocumented(db, cases);
});
