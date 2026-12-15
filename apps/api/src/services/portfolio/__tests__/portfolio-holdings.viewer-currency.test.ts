import { beforeEach, describe, expect, it, vi } from 'vitest';

import { addPartner, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { Appuser } from '@entity/Appuser';
import type { Currency } from '@entity/Currency';
import { Portfolio } from '@entity/Portfolio';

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
 * A holding's cost (average buy price, unrealized and realized gains, its lots) is in the
 * currency of whoever reads it: each trade converted into the viewer's currency at the rate of its
 * own day, as the holding totals are. A trade no rate converts makes those figures unknown, and
 * the holding says so in `completeness`; it is never read at face value.
 */
describe('a holding\'s cost in the viewer\'s currency', () => {
  const db = useTestDatabase();

  let household: Household;
  let setup: PortfolioSetup;
  let usd: Currency;
  let partner: Appuser;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    usd = setup.usd;
    partner = await addPartner(db.em(), household, { currency: usd });
    // AAPL is priced in dollars: 150 today, worth €135 at the newest rate.
    await addAssetPrice(db.em(), setup.asset, '2025-06-01', 150);
    await addExchangeRate(db.em(), usd, household.currency, '2025-06-01', 0.9);
  });

  const trade = (type: number, day: string, quantity: number, unitPrice: number, options: { currency?: Currency; fee?: number; target?: PortfolioSetup } = {}) => {
    const target = options.target ?? setup;
    return portfolioTransactionService.createPortfolioTransaction(target.appuser, {
      assetSymbol: target.asset.symbol,
      ...(options.fee == null ? {} : { feeAmount: options.fee, feeCurrencyId: (options.currency ?? household.currency).currencyKey }),
      financialAsset: target.asset,
      financialTransactionTypeId: type,
      portfolioId: target.portfolio.portfolioKey,
      quantity,
      settlementCurrencyId: (options.currency ?? household.currency).currencyKey,
      skipMaintenance: true,
      transactionDate: new Date(`${day}T00:00:00Z`),
      unitPrice,
    }, target.em);
  };

  const holdingFor = async (viewer: Appuser) => {
    const holdings = await portfolioHoldingsService.getPortfolioHoldings(viewer, setup.portfolio.portfolioKey, household.tenant.tenantKey);
    return holdings.find((holding) => holding.financialAssetKey === setup.asset.financialAssetKey);
  };

  it('shows a member with another currency the average buy price and gains in theirs, each trade at its day\'s rate', async () => {
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
    await addExchangeRate(db.em(), household.currency, usd, '2025-02-10', 1.2);
    await addExchangeRate(db.em(), household.currency, usd, '2025-03-10', 1.3);
    // €1,005 with the fee ($1,105.50) and €1,000 ($1,200): 20 shares for $2,305.50.
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100, { fee: 5 });
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-02-10', 10, 100);
    // Sells the first lot (FIFO) for €1,200, $1,560: a $454.50 gain on its $1,105.50.
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-03-10', 10, 120);

    const holding = await holdingFor(partner);

    expect(holding).toMatchObject({
      averageBuyPrice: 120,
      completeness: { currencyCode: 'USD', isComplete: true },
      currency: 'USD',
      currentValue: 1500,
      quantity: 10,
      realizedGains: 454.5,
      unrealizedGains: 300,
      unrealizedGainsPercentage: 25,
    });
  });

  it('shows the owner the same trades in euros', async () => {
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100, { fee: 5 });

    expect(await holdingFor(setup.appuser)).toMatchObject({
      averageBuyPrice: 100.5,
      completeness: { currencyCode: 'EUR', isComplete: true },
      currency: 'EUR',
      currentValue: 1350,
      unrealizedGains: 345,
    });
  });

  it('reads a trade settled in the viewer\'s currency at its exact amount', async () => {
    // No EUR→USD rate at all: the partner needs none for a trade settled in dollars.
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 101, { currency: usd, fee: 2 });

    expect(await holdingFor(partner)).toMatchObject({ averageBuyPrice: 101.2, completeness: { isComplete: true }, unrealizedGains: 488 });
  });

  it('makes the cost unknown, and says why, when a trade has no rate into the viewer\'s currency', async () => {
    const gbp = await currencyFor(db.em(), 'GBP');
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-11', 5, 80, { currency: gbp });

    const holding = await holdingFor(partner);

    expect(holding).toMatchObject({
      completeness: { currencyCode: 'USD', isComplete: false, unconvertedCurrencies: ['GBP'], unconvertedTransactions: 1 },
      currentValue: 2250,
      realizedGains: null,
      unrealizedGains: null,
      unrealizedGainsPercentage: null,
    });
  });

  it('values the combined holdings in the viewer\'s currency too', async () => {
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);

    const holdings = await portfolioHoldingsService.getPortfoliosHoldings(partner, household.tenant.tenantKey);

    expect(holdings.find((holding) => holding.financialAssetKey === setup.asset.financialAssetKey)).toMatchObject({ averageBuyPrice: 110, unrealizedGains: 400 });
  });

  it('leaves another household\'s trades in the same asset out', async () => {
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
    const em = db.em();
    const other = await seedHousehold(em);
    const otherAppuser = await em.findOneOrFail(Appuser, { appuserKey: other.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
    const otherPortfolio = em.create(Portfolio, { currencyKey: other.currency, name: 'Theirs', portfolioOwnerAppuserKey: otherAppuser, tenantKey: other.tenant }, { partial: true });
    await em.flush();
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 90, 1, { target: { ...setup, appuser: otherAppuser, em, portfolio: otherPortfolio } });

    const holdings = await portfolioHoldingsService.getPortfoliosHoldings(partner, household.tenant.tenantKey);

    expect(holdings.find((holding) => holding.financialAssetKey === setup.asset.financialAssetKey)).toMatchObject({ averageBuyPrice: 110, quantity: 10 });
  });

  describe('lots', () => {
    const lotsFor = (viewer: Appuser) => portfolioHoldingsService.getHoldingLots(viewer, setup.portfolio.portfolioKey, setup.asset.financialAssetKey, household.tenant.tenantKey);

    it('prices each lot in the viewer\'s currency at its day\'s rate', async () => {
      await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
      await addExchangeRate(db.em(), household.currency, usd, '2025-02-10', 1.2);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100, { fee: 5 });
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-02-10', 10, 100);
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-02-11', 10, 120);

      const lots = await lotsFor(partner);

      expect(lots).toMatchObject({
        averageUnitCost: 120,
        completeness: { currencyCode: 'USD', isComplete: true },
        currencyCode: 'USD',
        lots: [
          { fees: 5.5, remainingQuantity: 0, status: 'CLOSED', unitCost: 110 },
          { fees: 0, remainingQuantity: 10, status: 'OPEN', unitCost: 120 },
        ],
        openCostBasis: 1200,
        realizedCostBasis: 1105.5,
      });
    });

    it('leaves a lot with no rate unpriced and the position\'s cost unknown', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-11', 5, 80, { currency: gbp });

      const lots = await lotsFor(partner);

      expect(lots).toMatchObject({
        averageUnitCost: null,
        completeness: { isComplete: false, unconvertedCurrencies: ['GBP'], unconvertedTransactions: 1 },
        lots: [{ unitCost: 110 }, { fees: null, unitCost: null }],
        openCostBasis: null,
        realizedCostBasis: null,
      });
    });
  });
});
