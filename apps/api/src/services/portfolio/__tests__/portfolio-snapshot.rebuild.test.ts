import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES as T } from '@app/constants/financial-transaction-types';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetPriceOverride } from '@entity/FinancialAssetPriceOverride';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));

import portfolioSnapshotService from '../portfolio-snapshot.service';
import portfolioTransactionService from '../portfolio-transaction.service';

const at = (day: string) => new Date(`${day}T00:00:00Z`);

/* The figures a rebuild writes for trades with fees, foreign currencies, splits and partial sales. */
describe('portfolio snapshot rebuild', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;
  let eur: Currency;
  let gbp: Currency;
  /** Priced in the owner's euros. */
  let share: FinancialAsset;

  async function seed(portfolioCurrency: 'EUR' | 'USD' = 'EUR') {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household, { portfolioCurrency });
    const { em } = setup;
    eur = await em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    gbp = em.create(Currency, { code: 'GBP', num: '826' }, { partial: true });
    share = em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: setup.asset.financialAssetTypeKey, name: 'Euro share', symbol: 'EUS' }, { partial: true });
    await em.flush();
  }

  beforeEach(() => { vi.useFakeTimers({ now: new Date('2024-01-04T12:00:00Z'), toFake: ['Date'] }); });

  const trade = (type: number, day: string, quantity: number, unitPrice: number, asset = share, fee: { feeAmount?: number; feeCurrencyId?: number } = {}) =>
    portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      assetSymbol: asset.symbol, financialAsset: asset, financialTransactionTypeId: type, portfolioId: setup.portfolio.portfolioKey,
      quantity, settlementCurrencyId: asset.currencyKey?.currencyKey ?? eur.currencyKey, skipMaintenance: true, transactionDate: at(day), unitPrice, ...fee,
    }, setup.em);

  const rebuild = (from?: string) => portfolioSnapshotService.backfillSnapshotsForPortfolio(setup.portfolio.portfolioKey, from ? at(from) : undefined, undefined, db.em());
  const rows = () => db.em().find(PortfolioSnapshot, { portfolioKey: { portfolioKey: setup.portfolio.portfolioKey } }, { filters: false, orderBy: { snapshotDate: 'asc' } });
  const costs = async () => (await rows()).map((row) => row.costBasis);

  it('writes every day from the first trade to today in both currencies, at the latest rate before each day', async () => {
    await seed('USD');
    await addExchangeRate(setup.em, setup.usd, eur, '2024-01-01', 0.9);
    for (const [day, price] of [['2024-01-02', 100], ['2024-01-03', 110], ['2024-01-04', 120]] as const) await addAssetPrice(setup.em, setup.asset, day, price);
    await trade(T.BUY, '2024-01-02', 2, 100, setup.asset);
    await rebuild();
    expect((await rows()).map((row) => [row.snapshotDate, row.totalValue, row.costBasis, row.appuserCurrencyTotalValue, row.appuserCurrencyCostBasis])).toEqual([
      [at('2024-01-02'), 200, 200, 180, 180],
      [at('2024-01-03'), 220, 200, 198, 180],
      [at('2024-01-04'), 240, 200, 216, 180],
    ]);
  });

  it('includes fees in the cost, and relieves them with a partial sale', async () => {
    await seed();
    await addAssetPrice(setup.em, share, '2024-01-02', 20);
    await trade(T.BUY, '2024-01-02', 10, 10, share, { feeAmount: 2, feeCurrencyId: eur.currencyKey });
    await trade(T.SELL, '2024-01-03', 4, 15, share, { feeAmount: 1, feeCurrencyId: eur.currencyKey });
    await rebuild();
    expect(await costs()).toEqual([102, 61.2, 61.2]);
  });

  it('keeps sub-cent remaining fees until the figure is rounded', async () => {
    await seed();
    await addAssetPrice(setup.em, share, '2024-01-02', 120);
    await trade(T.BUY, '2024-01-02', 2, 99.99, share, { feeAmount: 0.01, feeCurrencyId: eur.currencyKey });
    await trade(T.SELL, '2024-01-03', 1, 120);
    await rebuild();
    expect(await costs()).toEqual([199.99, 100, 100]);
  });

  it.each([{ rate: null }, { rate: '0' }, { rate: '-0.5' }, { rate: 'NaN' }])('counts a fee as zero when its rate is $rate', async ({ rate }) => {
    await seed();
    await addAssetPrice(setup.em, share, '2024-01-02', 20);
    await addExchangeRate(setup.em, gbp, eur, '2024-01-01', 1.2);
    await trade(T.BUY, '2024-01-02', 10, 10, share, { feeAmount: 2, feeCurrencyId: gbp.currencyKey });
    await db.em().getConnection().execute(rate === null ? 'delete from exchange_rate' : `update exchange_rate set rate = '${rate}'`);
    await rebuild();
    expect(await costs()).toEqual([100, 100, 100]);
  });

  it('counts a fee with no currency as zero', async () => {
    await seed();
    await addAssetPrice(setup.em, share, '2024-01-02', 20);
    const { transactionKey } = await trade(T.BUY, '2024-01-02', 10, 10, share, { feeAmount: 2, feeCurrencyId: eur.currencyKey });
    await db.em().nativeUpdate(FinancialTransaction, { transactionKey }, { feeCurrencyKey: null }, { filters: false });
    await rebuild();
    expect(await costs()).toEqual([100, 100, 100]);
  });

  it('takes a trade and its fee at the rate of the trade date, not a later one', async () => {
    await seed();
    await addExchangeRate(setup.em, setup.usd, eur, '2024-01-01', 0.7);
    await addExchangeRate(setup.em, setup.usd, eur, '2024-01-03', 0.99);
    await addAssetPrice(setup.em, setup.asset, '2024-01-02', 100);
    await trade(T.BUY, '2024-01-02', 2, 100, setup.asset, { feeAmount: 10, feeCurrencyId: setup.usd.currencyKey });
    await rebuild();
    expect((await rows()).map((row) => [row.costBasis, row.totalValue])).toEqual([[147, 140], [147, 198], [147, 198]]);
  });

  it('adjusts the units for a split and leaves the cost unchanged', async () => {
    await seed();
    await addAssetPrice(setup.em, share, '2024-01-02', 100);
    await addAssetPrice(setup.em, share, '2024-01-03', 10);
    await trade(T.BUY, '2024-01-02', 2, 100);
    setup.em.create(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', date: at('2024-01-03'), denominator: 1, financialAssetKey: share, name: 'Split', numerator: 4, splitRatio: 4 }, { partial: true });
    await setup.em.flush();
    await rebuild();
    expect((await rows()).map((row) => [row.costBasis, row.totalValue])).toEqual([[200, 200], [200, 80], [200, 80]]);
  });

  it('counts the units of a sale once whatever the sign it is stored with', async () => {
    await seed();
    await addAssetPrice(setup.em, share, '2024-01-01', 120);
    await trade(T.BUY, '2024-01-01', 1, 100);
    await trade(T.BUY, '2024-01-02', 1, 200);
    const { transactionKey } = await trade(T.SELL, '2024-01-03', 1, 150);
    for (const quantity of [1, -1]) {
      await db.em().nativeUpdate(FinancialTransaction, { transactionKey }, { quantity }, { filters: false });
      await rebuild();
      expect((await rows()).at(-1)).toMatchObject({ costBasis: 200, totalValue: 120 });
    }
  });

  it('writes no row, rather than failing, while no rate leads to the owner\'s currency', async () => {
    await seed('USD');
    await addAssetPrice(setup.em, setup.asset, '2024-01-02', 100);
    await addExchangeRate(setup.em, setup.usd, eur, '2024-01-01', 0.9);
    await trade(T.BUY, '2024-01-02', 1, 100, setup.asset);
    await db.em().getConnection().execute('update exchange_rate set date = ?', [at('2024-01-04')]);
    await rebuild();
    expect((await rows()).map((row) => [row.snapshotDate, row.totalValue, row.appuserCurrencyTotalValue])).toEqual([[at('2024-01-04'), 100, 90]]);
  });

  it('leaves out another household\'s trades and price overrides', async () => {
    await seed();
    const { em } = setup;
    await addAssetPrice(em, share, '2024-01-02', 100);
    await trade(T.BUY, '2024-01-02', 1, 100);
    const { transactionKey } = await trade(T.BUY, '2024-01-02', 5, 100);
    const other = await seedHousehold(db.em());
    await db.em().nativeUpdate(FinancialTransaction, { transactionKey }, { tenantKey: other.tenant }, { filters: false });
    em.create(FinancialAssetPriceOverride, { currencyKey: eur, date: at('2024-01-03'), financialAssetKey: share, price: 999, tenantKey: other.tenant }, { partial: true });
    await em.flush();
    await rebuild();
    expect((await rows()).map((row) => row.totalValue)).toEqual([100, 100, 100]);

    em.create(FinancialAssetPriceOverride, { currencyKey: eur, date: at('2024-01-03'), financialAssetKey: share, price: 150, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await rebuild();
    expect((await rows()).map((row) => row.totalValue)).toEqual([100, 150, 150]);
  });

  it('removes the rows of a portfolio with no trades left', async () => {
    await seed();
    await addAssetPrice(setup.em, share, '2024-01-02', 100);
    const { transactionKey } = await trade(T.BUY, '2024-01-02', 1, 100);
    await rebuild();
    expect(await rows()).toHaveLength(3);
    await db.em().nativeUpdate(FinancialTransaction, { transactionKey }, { deletedAt: new Date() }, { filters: false });
    await rebuild('2024-01-02');
    expect(await rows()).toEqual([]);
  });
});
