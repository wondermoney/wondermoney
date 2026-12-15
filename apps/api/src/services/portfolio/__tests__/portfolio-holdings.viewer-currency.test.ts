import { beforeEach, describe, expect, it, vi } from 'vitest';

import { addPartner, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { Appuser } from '@entity/Appuser';
import type { Currency } from '@entity/Currency';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialTransaction } from '@entity/FinancialTransaction';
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

  const trade = (type: number, day: string, quantity: number, unitPrice: number, options: { currency?: Currency; fee?: number; feeCurrency?: Currency; target?: PortfolioSetup } = {}) => {
    const target = options.target ?? setup;
    return portfolioTransactionService.createPortfolioTransaction(target.appuser, {
      assetSymbol: target.asset.symbol,
      ...(options.fee == null ? {} : { feeAmount: options.fee, feeCurrencyId: (options.feeCurrency ?? options.currency ?? household.currency).currencyKey }),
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
      averageUnitCost: 100.5,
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
      // Nothing was sold: the realized gain needs no rate.
      realizedGains: 0,
      unrealizedGains: null,
      unrealizedGainsPercentage: null,
    });
  });

  it.each([PortfolioCostBasisMethod.FIFO, PortfolioCostBasisMethod.AVERAGE])('counts each unconverted trade once across open and realized gains under %s', async (method) => {
    await db.em().nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { costBasisMethod: method });
    const gbp = await currencyFor(db.em(), 'GBP');
    const cad = await currencyFor(db.em(), 'CAD');
    const aud = await currencyFor(db.em(), 'AUD');
    const jpy = await currencyFor(db.em(), 'JPY');
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', 5, 80, { currency: gbp });
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-06', 10, 100, { currency: cad });
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-07', 8, 120, { currency: jpy });
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-08', 2, 90, { currency: aud });

    const holding = await holdingFor(partner);

    expect(holding).toMatchObject({
      averageUnitCost: null,
      completeness: { unconvertedTransactions: method === PortfolioCostBasisMethod.FIFO ? 2 : 3 },
      gainsCompleteness: { currencyCode: 'USD', isComplete: false, unconvertedCurrencies: ['AUD', 'CAD', 'GBP', 'JPY'], unconvertedTransactions: 4 },
      realizedCompleteness: { unconvertedCurrencies: ['CAD', 'GBP', 'JPY'], unconvertedTransactions: 3 },
    });
    const total = await portfolioHoldingsService.getRealizedGains(partner, setup.portfolio.portfolioKey, household.tenant.tenantKey);
    expect(total.gainsCompleteness).toEqual(holding?.gainsCompleteness);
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

  it('keeps the open position\'s cost known when only a sold-out buy has no rate, and the realized gain unknown', async () => {
    const gbp = await currencyFor(db.em(), 'GBP');
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-08', 1.1);
    // Five shares bought in pounds (no rate into dollars), sold in euros, then ten bought in euros.
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', 5, 80, { currency: gbp });
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-08', 5, 120);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);

    const holding = await holdingFor(partner);
    const lots = await portfolioHoldingsService.getHoldingLots(partner, setup.portfolio.portfolioKey, setup.asset.financialAssetKey, household.tenant.tenantKey);

    expect(holding).toMatchObject({
      averageBuyPrice: 110,
      completeness: { isComplete: true },
      realizedCompleteness: { isComplete: false, unconvertedCurrencies: ['GBP'], unconvertedTransactions: 1 },
      realizedGains: null,
      unrealizedGains: 400,
    });
    expect(lots).toMatchObject({ averageUnitCost: 110, lots: [{ unitCost: null }, { unitCost: 110 }], openCostBasis: 1100, realizedCostBasis: null });
  });

  it('clears an average pool’s missing trades when liquidated before a new purchase', async () => {
    await db.em().nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { costBasisMethod: PortfolioCostBasisMethod.AVERAGE });
    const gbp = await currencyFor(db.em(), 'GBP');
    const cad = await currencyFor(db.em(), 'CAD');
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-01', 1.1);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', 5, 80, { currency: gbp });
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-06', 5, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2026-01-05', 10, 90, { currency: cad });
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2026-01-06', 2, 110);

    const report = await portfolioHoldingsService.getRealizedGainsReport(partner, { portfolioId: setup.portfolio.portfolioKey, tenantKey: household.tenant.tenantKey, year: 2026 });
    expect(report.completeness).toMatchObject({ unconvertedCurrencies: ['CAD'], unconvertedTransactions: 1 });
    expect(await holdingFor(partner)).toMatchObject({ completeness: { unconvertedCurrencies: ['CAD'], unconvertedTransactions: 1 } });
  });

  it.each([
    [PortfolioCostBasisMethod.FIFO, [0.1, 0.2], [0.3]],
    [PortfolioCostBasisMethod.AVERAGE, [0.3], [0.1, 0.2]],
  ] as const)('clears fractional positions before reopening under %s', async (method, buys, sales) => {
    await db.em().nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { costBasisMethod: method });
    const gbp = await currencyFor(db.em(), 'GBP');
    const cad = await currencyFor(db.em(), 'CAD');
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-01', 1.1);
    for (const quantity of buys) await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', quantity, 80, { currency: gbp });
    for (const quantity of sales) await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-06', quantity, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2026-01-05', 1, 90, { currency: cad });
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2026-01-06', 0.5, 110);

    const report = await portfolioHoldingsService.getRealizedGainsReport(partner, { portfolioId: setup.portfolio.portfolioKey, tenantKey: household.tenant.tenantKey, year: 2026 });
    expect(report.completeness).toMatchObject({ unconvertedCurrencies: ['CAD'], unconvertedTransactions: 1 });
    expect(await holdingFor(partner)).toMatchObject({ completeness: { unconvertedCurrencies: ['CAD'], unconvertedTransactions: 1 }, quantity: 0.5 });
  });

  it.each([PortfolioCostBasisMethod.FIFO, PortfolioCostBasisMethod.AVERAGE])('clears a fractional position liquidated after a split under %s', async (method) => {
    await db.em().nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { costBasisMethod: method });
    const gbp = await currencyFor(db.em(), 'GBP');
    const cad = await currencyFor(db.em(), 'CAD');
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-01', 1.1);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', 0.1, 80, { currency: gbp });
    const em = db.em();
    em.create(FinancialAssetStockAdjustment, { date: new Date('2025-01-06T00:00:00Z'), denominator: 1, financialAssetKey: setup.asset, name: 'Example 3:1', numerator: 3, splitRatio: 3 }, { partial: true });
    await em.flush();
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-07', 0.3, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2026-01-05', 1, 90, { currency: cad });
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2026-01-06', 0.5, 110);

    const report = await portfolioHoldingsService.getRealizedGainsReport(partner, { portfolioId: setup.portfolio.portfolioKey, tenantKey: household.tenant.tenantKey, year: 2026 });
    expect(report.completeness).toMatchObject({ unconvertedCurrencies: ['CAD'], unconvertedTransactions: 1 });
    expect(await holdingFor(partner)).toMatchObject({ completeness: { unconvertedCurrencies: ['CAD'], unconvertedTransactions: 1 } });
  });

  it('counts a fee paid in the viewer\'s currency even when the recording member\'s currency could not take it', async () => {
    const gbp = await currencyFor(db.em(), 'GBP');
    await addExchangeRate(db.em(), gbp, usd, '2025-01-10', 1.25);
    // Settled in pounds with no rate into euros, the fee in dollars: the owner leaves it out.
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 80, { currency: gbp, fee: 3, feeCurrency: usd });

    const owners = await holdingFor(setup.appuser);
    const partners = await holdingFor(partner);

    expect(owners).toMatchObject({ feeConversionIncomplete: true });
    expect(partners).toMatchObject({ averageBuyPrice: 100.3, completeness: { isComplete: true } });
    expect(partners).not.toHaveProperty('feeConversionIncomplete');
  });

  it('leaves an oversold position in another portfolio out of the combined holding\'s completeness', async () => {
    const gbp = await currencyFor(db.em(), 'GBP');
    await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
    const em = setup.em;
    const other = em.create(Portfolio, { currencyKey: setup.portfolio.currencyKey, name: 'Oversold', portfolioOwnerAppuserKey: setup.appuser, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    // Portfolio B: ten bought and five sold, all in euros.
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-11', 5, 120);
    // Portfolio A: five bought in pounds (no rate), eight sold: oversold, so it has no figures at all.
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', 5, 80, { currency: gbp, target: { ...setup, portfolio: other } });
    await em.getConnection().execute(
      `insert into financial_transaction (created_at, updated_at, appuser_key, tenant_key, portfolio_key, financial_asset_key, financial_transaction_type_key,
         transaction_date, quantity, settlement_unit_amount, settlement_amount, settlement_currency_key, internal_transaction_id)
       values (now(), now(), ?, ?, ?, ?, ?, timestamptz '2025-01-08 00:00:00+00', -8, 100, -800, ?, 'oversell')`,
      [setup.appuser.appuserKey, household.tenant.tenantKey, other.portfolioKey, setup.asset.financialAssetKey, FINANCIAL_TRANSACTION_TYPES.SELL, household.currency.currencyKey],
    );

    const holdings = await portfolioHoldingsService.getPortfoliosHoldings(partner, household.tenant.tenantKey);
    const valid = holdings.find((holding) => holding.financialAssetKey === setup.asset.financialAssetKey && !holding.isInvalid);

    // 5 × 120 × 1.1 less 5 × 100 × 1.1.
    expect(valid).toMatchObject({ realizedCompleteness: { isComplete: true }, realizedGains: 110 });
    // An invalid row for the same asset must not inherit the valid portfolio's trade counts.
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-12', 2, 80, { currency: gbp });
    const withGap = await portfolioHoldingsService.getPortfoliosHoldings(partner, household.tenant.tenantKey);
    expect(withGap.find((holding) => !holding.isInvalid)).toMatchObject({ gainsCompleteness: { unconvertedTransactions: 1 } });
    expect(withGap.find((holding) => holding.isInvalid)?.gainsCompleteness?.unconvertedTransactions ?? 0).toBe(0);
  });

  describe('the realized gains report', () => {
    it.each([PortfolioCostBasisMethod.FIFO, PortfolioCostBasisMethod.AVERAGE])('names exactly the unconverted trades each sale read under %s', async (method) => {
      await db.em().nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { costBasisMethod: method });
      const gbp = await currencyFor(db.em(), 'GBP');
      const cad = await currencyFor(db.em(), 'CAD');
      const aud = await currencyFor(db.em(), 'AUD');
      const jpy = await currencyFor(db.em(), 'JPY');
      await addExchangeRate(db.em(), household.currency, usd, '2025-01-01', 1.1);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', 10, 80, { currency: gbp });
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-06', 10, 100, { currency: cad });
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-07', 5, 120, { currency: jpy });
      // Neither this later purchase nor lots consumed only by this later sale belong to FIFO's first sale.
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2026-01-05', 10, 90, { currency: aud });
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2026-01-06', 10, 120);

      const report = await portfolioHoldingsService.getRealizedGainsReport(partner, { portfolioId: setup.portfolio.portfolioKey, tenantKey: household.tenant.tenantKey, year: 2025 });

      expect(report.completeness).toEqual({
        currencyCode: 'USD', isComplete: false,
        unconvertedCurrencies: method === PortfolioCostBasisMethod.FIFO ? ['GBP', 'JPY'] : ['CAD', 'GBP', 'JPY'],
        unconvertedTransactions: method === PortfolioCostBasisMethod.FIFO ? 2 : 3,
      });
    });

    it('lists an omitted sale with unknown cost and gain when members recorded its lots in different currencies', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', 5, 80, { currency: gbp });
      const partnerBuy = await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-06', 5, 100, { currency: usd });
      // Historic trades can retain their recording member rather than the portfolio owner.
      await db.em().nativeUpdate(FinancialTransaction, { transactionKey: partnerBuy.transactionKey }, { appuserKey: partner });
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-07', 10, 120);

      const report = await portfolioHoldingsService.getRealizedGainsReport(partner, { portfolioId: setup.portfolio.portfolioKey, tenantKey: household.tenant.tenantKey });

      expect(report.disposals).toEqual([expect.objectContaining({ costBasis: null, currencyCode: 'EUR', proceeds: 1200, realizedGain: null })]);
      expect(report.totals).toMatchObject({ costBasis: 0, realizedGain: 0, sales: 0 });
    });

    it('agrees with the holdings and the dashboard total for a member with another currency', async () => {
      await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.1);
      await addExchangeRate(db.em(), household.currency, usd, '2025-02-10', 1.2);
      await addExchangeRate(db.em(), household.currency, usd, '2025-03-10', 1.3);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100, { fee: 5 });
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-02-10', 10, 100);
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-03-10', 10, 120);
      const scope = { portfolioId: setup.portfolio.portfolioKey, tenantKey: household.tenant.tenantKey };

      const report = await portfolioHoldingsService.getRealizedGainsReport(partner, scope);
      const total = await portfolioHoldingsService.getRealizedGains(partner, scope.portfolioId, scope.tenantKey);

      expect(report.disposals).toEqual([expect.objectContaining({ costBasis: 1105.5, currencyCode: 'USD', proceeds: 1560, realizedGain: 454.5 })]);
      expect(report.totals.realizedGain).toBe(454.5);
      expect(total.totalRealizedGains).toBe(report.totals.realizedGain);
      expect((await holdingFor(partner))?.realizedGains).toBe(454.5);
    });

    it('adds up its totals unrounded, so they equal the realized total to the last digit', async () => {
      // Each sale gains 1.234567 dollars: rounded per row first, two would add up to 2.4690.
      await addExchangeRate(db.em(), household.currency, usd, '2025-01-10', 1.234567);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 2, 10);
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-02-10', 1, 11);
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-03-10', 1, 11);
      const scope = { portfolioId: setup.portfolio.portfolioKey, tenantKey: household.tenant.tenantKey };

      const report = await portfolioHoldingsService.getRealizedGainsReport(partner, scope);
      const total = await portfolioHoldingsService.getRealizedGains(partner, scope.portfolioId, scope.tenantKey);

      expect(report.totals.realizedGain).toBe(2.4691);
      expect(report.byYear).toEqual([expect.objectContaining({ realizedGain: 2.4691 })]);
      expect(report.closedPositions).toEqual([expect.objectContaining({ realizedGain: 2.4691 })]);
      expect(total.totalRealizedGains).toBe(report.totals.realizedGain);
    });

    it('lists a sale whose cost has no rate apart from the totals, as the realized total leaves it out', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await addExchangeRate(db.em(), household.currency, usd, '2025-01-08', 1.1);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-05', 5, 80, { currency: gbp });
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-01-08', 5, 120);
      const scope = { portfolioId: setup.portfolio.portfolioKey, tenantKey: household.tenant.tenantKey };

      const report = await portfolioHoldingsService.getRealizedGainsReport(partner, scope);
      const total = await portfolioHoldingsService.getRealizedGains(partner, scope.portfolioId, scope.tenantKey);

      expect(report).toMatchObject({ completeness: { isComplete: false, unconvertedCurrencies: ['GBP'], unconvertedTransactions: 1 }, totals: { realizedGain: 0, sales: 0 } });
      expect(report.disposals).toHaveLength(1);
      expect(total).toMatchObject({ completeness: { isComplete: false, unconvertedCurrencies: ['GBP'] }, totalRealizedGains: 0 });
    });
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
        realizedCostBasis: 0,
      });
    });
  });
});
