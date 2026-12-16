import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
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
    em.create(PortfolioSnapshot, { appuserCurrencyKey: eur, appuserCurrencyTotalValue: 1000, currencyKey: eur, portfolioKey: portfolio, snapshotDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)), totalValue: 1000 }, { partial: true });
    await em.flush();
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
    const { partner } = await household();

    const response = await reports.as(partner).get(`/v1/reports/portfolio-performance?${period}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([expect.objectContaining({ currency: 'USD', name: 'Shares' })]);
  });
});
