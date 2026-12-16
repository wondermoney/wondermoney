import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addExchangeRate, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import reportRoutes from '@route/reports';

/*
 * Every report names the currency its amounts are in, so a client labels them with it rather than
 * guessing from the household's accounts. Members keep their own currency: the owner EUR, the
 * partner USD, and the partner's account is the household's first. Each viewer is answered in
 * their own currency (budget vs actual in the budget's, which with no budget is the viewer's).
 */
describe('the currency a report names', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  useRequestContextEm(db);
  const reports = tenantHttp('/v1/reports', reportRoutes);

  const now = new Date();
  const monthKey = (offset: number) => {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    return `${month.getUTCFullYear()}-${String(month.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const period = `fromDate=${new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), 1)).toISOString()}&toDate=${now.toISOString()}&timezone=UTC`;

  async function household() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const { portfolio, usd } = await seedPortfolio(em, owner);
    const eur = owner.currency;
    // The owner's euro portfolio: 10 000 EUR when August opens, 12 000 EUR when September closes.
    for (const [day, value] of [['2026-07-31', 10_000], ['2026-09-30', 12_000]] as const) {
      em.create(PortfolioSnapshot, { appuserCurrencyKey: eur, appuserCurrencyTotalValue: value, currencyKey: eur, portfolioKey: portfolio, snapshotDate: new Date(`${day}T00:00:00Z`), totalValue: value }, { partial: true });
    }
    await em.flush();
    // 1 EUR = 1.25 USD from July, 1.5 USD from September.
    await addExchangeRate(em, eur, usd, '2026-07-01', 1.25);
    await addExchangeRate(em, eur, usd, '2026-09-01', 1.5);
    const partner = await addPartner(em, owner, { currency: usd });
    await addAccount(em, owner, { balance: 500, currency: usd, name: 'Checking', owner: partner });
    return { owner: owner.appuser, partner };
  }

  const endpoints = [
    ['spending by category', 'spending-by-category'],
    ['spending vs normal', `spending-vs-normal?month=${monthKey(0)}&`],
    ['cash flow', 'cashflow'],
    ['month comparison', `month-comparison?base=${monthKey(0)}&compare=${monthKey(-1)}&`],
    ['Sankey', 'sankey'],
    ['net worth history', 'net-worth-history'],
    ['budget vs actual', 'budget-vs-actual'],
    ['portfolio performance', 'portfolio-performance'],
  ] as const;

  const currencyOf = (body: { completeness?: { currencyCode?: string }; currencyCode?: string }) => body.completeness?.currencyCode ?? body.currencyCode;

  it.each(endpoints)('%s answers each member in their own currency', async (_name, endpoint) => {
    const { owner, partner } = await household();
    const path = (endpoint.endsWith('&') ? `/v1/reports/${endpoint}` : `/v1/reports/${endpoint}?`) + period;

    const asOwner = await reports.as(owner).get(path);
    const asPartner = await reports.as(partner).get(path);

    expect(asOwner.status).toBe(200);
    expect(asPartner.status).toBe(200);
    expect(currencyOf(asOwner.body)).toBe('EUR');
    expect(currencyOf(asPartner.body)).toBe('USD');
  });

  it('values portfolio performance in the viewer\'s currency, as its rows say', async () => {
    const { owner, partner } = await household();
    const closedPeriod = 'fromDate=2026-08-01T00:00:00Z&toDate=2026-09-30T23:59:59Z&timezone=UTC';

    const asOwner = await reports.as(owner).get(`/v1/reports/portfolio-performance?${closedPeriod}`);
    const asPartner = await reports.as(partner).get(`/v1/reports/portfolio-performance?${closedPeriod}`);

    expect(asOwner.status).toBe(200);
    expect(asOwner.body.data).toEqual([expect.objectContaining({ currency: 'EUR', endValue: 12_000, name: 'Shares', startValue: 10_000 })]);
    // Start 10 000 EUR at 1.25, end 12 000 EUR at 1.5: dollars, not the euro figures relabelled.
    expect(asPartner.status).toBe(200);
    expect(asPartner.body).toMatchObject({ currencyCode: 'USD' });
    expect(asPartner.body.data).toEqual([expect.objectContaining({ currency: 'USD', endValue: 18_000, name: 'Shares', startValue: 12_500 })]);
  });
});
