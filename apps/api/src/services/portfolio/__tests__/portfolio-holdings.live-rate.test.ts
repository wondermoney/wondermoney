import { describe, expect, it, vi } from 'vitest';

import { currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('../portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('../asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import portfolioHoldingsService from '../portfolio-holdings.service';
import portfolioTransactionService from '../portfolio-transaction.service';

/*
 * A holding's current value is its latest price, in the asset's currency, converted into the
 * viewer's currency at the newest stored rate for that pair.
 */
describe('a holding valued in the viewer\'s currency', () => {
  const db = useTestDatabase();

  it('converts at the newest rate into the viewer\'s currency, not an older one or one into another currency', async () => {
    const household = await seedHousehold(db.em());
    const setup = await seedPortfolio(db.em(), household);
    const gbp = await currencyFor(db.em(), 'GBP');
    await addExchangeRate(db.em(), setup.usd, household.currency, '2026-07-17', 0.9);
    await addExchangeRate(db.em(), setup.usd, household.currency, '2026-08-03', 0.8);
    await addExchangeRate(db.em(), setup.usd, gbp, '2026-09-01', 5);
    await addExchangeRate(db.em(), household.currency, setup.usd, '2026-09-01', 7);
    await portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      assetSymbol: setup.asset.symbol,
      financialAsset: setup.asset,
      financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY,
      portfolioId: setup.portfolio.portfolioKey,
      quantity: 2,
      settlementCurrencyId: setup.usd.currencyKey,
      skipMaintenance: true,
      transactionDate: new Date('2026-07-17T00:00:00Z'),
      unitPrice: 100,
    }, setup.em);
    await addAssetPrice(db.em(), setup.asset, '2026-09-01', 150);

    const holdings = await portfolioHoldingsService.getPortfolioHoldings(setup.appuser, setup.portfolio.portfolioKey, household.tenant.tenantKey);

    expect(holdings.find((holding) => holding.financialAssetKey === setup.asset.financialAssetKey)).toMatchObject({ currentPrice: 120, currentValue: 240 });
  });
});
