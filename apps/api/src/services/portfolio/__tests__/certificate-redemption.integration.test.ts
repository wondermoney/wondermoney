import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES as TYPES } from '@app/constants/financial-transaction-types';
import { ensureCertificadoAforroReferenceData } from '@app/database/seeders/CertificadoAforroReferenceSeeder';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import type { Enqueue } from '@service/queue/enqueue';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import assetPriceService from '../asset-price.service';
import portfolioDashboardService from '../portfolio-dashboard.service';
import portfolioHoldingsService from '../portfolio-holdings.service';
import portfolioTransactionService from '../portfolio-transaction.service';

type CreateParams = Parameters<typeof portfolioTransactionService.createPortfolioTransaction>[1];
type UpdateParams = Parameters<typeof portfolioTransactionService.updatePortfolioTransaction>[3];

const at = (day: string) => new Date(`${day}T12:00:00.000Z`);
const enqueue: Enqueue = { send: () => Promise.resolve(null), sendAfter: () => Promise.resolve(null) };

/** The principal redeemed and the money paid for it are two figures: the gain is their difference. */
describe('redeeming a savings certificate', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;
  let eur: Currency;
  let serieF: FinancialAsset;

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T21:30:00Z'), toFake: ['Date'] });
    vi.spyOn(assetPriceService, 'ensureRecentAssetPrice').mockResolvedValue(undefined);
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    eur = await setup.em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    serieF = await certificate('CA-SERIE-F');
    await ensureCertificadoAforroReferenceData(setup.em);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  async function certificate(symbol: string): Promise<FinancialAsset> {
    const type = await setup.em.findOne(FinancialAssetType, { name: 'Savings Certificate' }) ?? setup.em.create(FinancialAssetType, { name: 'Savings Certificate' }, { partial: true });
    const asset = await setup.em.findOne(FinancialAsset, { symbol }) ?? setup.em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: type, name: symbol, symbol }, { partial: true });
    await setup.em.flush();
    return asset;
  }

  const trade = async (type: number, day: string, quantity: number, extra: Partial<CreateParams> = {}) =>
    (await portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      assetSymbol: extra.financialAsset?.symbol ?? serieF.symbol,
      financialAsset: serieF,
      financialTransactionTypeId: type,
      portfolioId: setup.portfolio.portfolioKey,
      quantity,
      settlementCurrencyId: eur.currencyKey,
      skipMaintenance: true,
      tenantId: household.tenant.tenantKey,
      transactionDate: at(day),
      unitPrice: 1,
      ...extra,
    }, setup.em)).transactionKey;
  const edit = (transactionKey: number, params: UpdateParams) =>
    portfolioTransactionService.updatePortfolioTransaction(setup.appuser, setup.portfolio.portfolioKey, transactionKey, params, { enqueue }, household.tenant.tenantKey);
  const estimate = (quantity: number, day: string, extra: { assetSymbol?: string; transactionId?: number } = {}, tenantKey = household.tenant.tenantKey) =>
    portfolioTransactionService.estimateCertificateRedemption(setup.appuser, { assetSymbol: serieF.symbol, portfolioId: setup.portfolio.portfolioKey, quantity, transactionDate: at(day), ...extra }, tenantKey);
  const holdings = () => portfolioHoldingsService.getPortfolioHoldings(setup.appuser, setup.portfolio.portfolioKey, household.tenant.tenantKey);
  const sales = async () => {
    const report = await portfolioHoldingsService.getRealizedGainsReport(setup.appuser, { tenantKey: household.tenant.tenantKey });
    return report.disposals.map(({ costBasis, proceeds, quantity, realizedGain }) => ({ costBasis, proceeds, quantity, realizedGain }));
  };
  const stored = async (transactionKey: number) => {
    const { quantity, settlementAmount, settlementUnitAmount } = await db.em().findOneOrFail(FinancialTransaction, { transactionKey }, { filters: false });
    return { quantity, settlementAmount, settlementUnitAmount };
  };

  it('counts what was received less the principal as the gain, on every figure that reads the sale', async () => {
    await trade(TYPES.BUY, '2024-12-10', 10_000);
    await trade(TYPES.SELL, '2026-12-18', 10_000, { amountReceived: 10_500.5 });

    await expect(sales()).resolves.toEqual([{ costBasis: 10_000, proceeds: 10_500.5, quantity: 10_000, realizedGain: 500.5 }]);
    await expect(holdings()).resolves.toEqual([]);
    const flows = await portfolioHoldingsService.getInvestmentCashFlows(setup.appuser, household.tenant.tenantKey);
    expect(flows.map(({ amount, kind }) => [kind, amount])).toEqual([['BUY', -10_000], ['SELL', 10_500.5]]);
    const totals = await portfolioHoldingsService.getHoldingTotals(setup.appuser, serieF.financialAssetKey, { tenantKey: household.tenant.tenantKey });
    expect(totals).toMatchObject({ netInvested: -500.5, totalBought: 10_000, totalSold: 10_500.5 });
    const { summary } = await portfolioDashboardService.getPortfolioDashboard(setup.appuser, setup.portfolio.portfolioKey, 'ALL', household.tenant.tenantKey, { includeCompleteness: true, includePeriodReturns: true });
    expect(summary).toMatchObject({ totalValue: 0 });
  });

  it('leaves the rest of a partial redemption held and accruing', async () => {
    await trade(TYPES.BUY, '2024-12-10', 10_000);
    await trade(TYPES.SELL, '2026-12-18', 4000, { amountReceived: 4200.2 });

    await expect(sales()).resolves.toEqual([{ costBasis: 4000, proceeds: 4200.2, quantity: 4000, realizedGain: 200.2 }]);
    const [held] = await holdings();
    expect(held).toMatchObject({ quantity: 6000, realizedGains: 200.2 });
    await expect(estimate(6000, '2026-12-20')).resolves.toEqual({ currencyCode: 'EUR', estimatedAmount: held?.currentValue });
    expect(held?.currentValue).toBeGreaterThan(6000);
  });

  it('records the principal, and a gain of zero, when the amount received is not given', async () => {
    await trade(TYPES.BUY, '2024-12-10', 10_000);
    const sale = await trade(TYPES.SELL, '2026-12-18', 10_000);

    await expect(stored(sale)).resolves.toEqual({ quantity: -10_000, settlementAmount: -10_000, settlementUnitAmount: 1 });
    await expect(sales()).resolves.toEqual([{ costBasis: 10_000, proceeds: 10_000, quantity: 10_000, realizedGain: 0 }]);
  });

  it('refuses an amount received on anything but a redemption', async () => {
    const buy = await trade(TYPES.BUY, '2024-12-10', 10_000);
    await expect(trade(TYPES.BUY, '2024-12-10', 100, { amountReceived: 105 })).rejects.toThrow(/amountReceived/);
    await expect(edit(buy, { amountReceived: 105 })).rejects.toThrow(/amountReceived/);
    await trade(TYPES.BUY, '2024-12-10', 10, { financialAsset: setup.asset, unitPrice: 5 });
    await expect(trade(TYPES.SELL, '2026-12-18', 10, { amountReceived: 105, financialAsset: setup.asset, unitPrice: 5 })).rejects.toThrow(/amountReceived/);
  });

  describe('edited', () => {
    let sale: number;
    beforeEach(async () => {
      await trade(TYPES.BUY, '2024-12-10', 10_000);
      sale = await trade(TYPES.SELL, '2026-12-18', 10_000, { amountReceived: 10_500.5 });
    });

    it('keeps the amount received when an app that does not know it saves the same trade', async () => {
      await edit(sale, { notes: 'moved to the current account' });
      await edit(sale, { financialTransactionTypeId: TYPES.SELL, quantity: 10_000, settlementCurrencyId: eur.currencyKey, transactionDate: at('2026-12-17'), unitPrice: 1 });
      await expect(stored(sale)).resolves.toEqual({ quantity: -10_000, settlementAmount: -10_500.5, settlementUnitAmount: 1 });
    });

    it('no longer knows the amount once such an app changes the principal it was paid for', async () => {
      await edit(sale, { quantity: 4000 });
      await expect(stored(sale)).resolves.toMatchObject({ quantity: -4000, settlementAmount: -4000 });
    });

    it('takes a new amount, alone or with a new principal, and can forget it', async () => {
      await edit(sale, { amountReceived: 10_499.99 });
      await expect(stored(sale)).resolves.toMatchObject({ quantity: -10_000, settlementAmount: -10_499.99 });
      await edit(sale, { amountReceived: 4200.2, quantity: 4000, unitPrice: 1 });
      await expect(stored(sale)).resolves.toMatchObject({ quantity: -4000, settlementAmount: -4200.2 });
      await edit(sale, { amountReceived: null });
      await expect(stored(sale)).resolves.toMatchObject({ quantity: -4000, settlementAmount: -4000 });
    });

    it('refuses another currency for an amount in euros, given now or before', async () => {
      const before = await stored(sale);
      await expect(edit(sale, { settlementCurrencyId: setup.usd.currencyKey })).rejects.toThrow(/euros/);
      await expect(edit(sale, { amountReceived: 10_400, settlementCurrencyId: setup.usd.currencyKey })).rejects.toThrow(/euros/);
      await expect(stored(sale)).resolves.toEqual(before);
      await expect(trade(TYPES.SELL, '2026-12-18', 10, { amountReceived: 10.5, settlementCurrencyId: setup.usd.currencyKey })).rejects.toThrow(/euros/);
    });

    it('still saves a redemption kept in another currency for an app that gives no amount', async () => {
      await edit(sale, { amountReceived: null, settlementCurrencyId: setup.usd.currencyKey });
      await edit(sale, { financialTransactionTypeId: TYPES.SELL, notes: 'older app', quantity: 4000, settlementCurrencyId: setup.usd.currencyKey, unitPrice: 1 });
      await expect(stored(sale)).resolves.toEqual({ quantity: -4000, settlementAmount: -4000, settlementUnitAmount: 1 });
      await expect(edit(sale, { amountReceived: 4200.2 })).rejects.toThrow(/euros/);
      await edit(sale, { amountReceived: 4200.2, settlementCurrencyId: eur.currencyKey });
      await expect(stored(sale)).resolves.toMatchObject({ settlementAmount: -4200.2 });
    });

    it('is a subscription at its principal when it turns into a purchase', async () => {
      await edit(sale, { financialTransactionTypeId: TYPES.BUY });
      await expect(stored(sale)).resolves.toEqual({ quantity: 10_000, settlementAmount: 10_000, settlementUnitAmount: 1 });
    });

    it('gives the principal back when deleted', async () => {
      await portfolioTransactionService.deletePortfolioTransaction(setup.appuser, setup.portfolio.portfolioKey, sale, household.tenant.tenantKey);
      await expect(sales()).resolves.toEqual([]);
      const [held] = await holdings();
      expect(held).toMatchObject({ quantity: 10_000, realizedGains: 0 });
    });
  });

  describe('estimated', () => {
    it('is worth the oldest subscriptions still held on the day, with their interest', async () => {
      await trade(TYPES.BUY, '2024-12-10', 1000);
      await trade(TYPES.BUY, '2026-11-10', 5000);
      const oldest = (await estimate(1000, '2026-12-18')).estimatedAmount ?? 0;
      expect(oldest).toBeGreaterThan(1000);
      // The second subscription has completed no quarter, so it is worth its principal.
      await expect(estimate(3000, '2026-12-18')).resolves.toEqual({ currencyCode: 'EUR', estimatedAmount: Number((oldest + 2000).toFixed(2)) });
      // A redemption dated earlier has earned less.
      expect((await estimate(1000, '2025-04-01')).estimatedAmount).toBeLessThan(oldest);
    });

    it('leaves out the redemption being edited, and later ones', async () => {
      await trade(TYPES.BUY, '2024-12-10', 10_000);
      const whole = await estimate(10_000, '2026-12-17');
      expect(whole.estimatedAmount).toBeGreaterThan(10_000);
      const sale = await trade(TYPES.SELL, '2026-12-18', 10_000);
      await expect(estimate(10_000, '2026-12-18')).resolves.toMatchObject({ estimatedAmount: null });
      await expect(estimate(10_000, '2026-12-18', { transactionId: sale })).resolves.toEqual(whole);
      await expect(estimate(10_000, '2026-12-17')).resolves.toEqual(whole);
    });

    it.each(['CA-SERIE-A', 'CA-SERIE-B'])('is unknown for %s, whose interest the app does not work out', async (symbol) => {
      await trade(TYPES.BUY, '2008-01-10', 1000, { financialAsset: await certificate(symbol) });
      await expect(estimate(1000, '2026-12-18', { assetSymbol: symbol })).resolves.toEqual({ currencyCode: 'EUR', estimatedAmount: null });
    });

    it('is unknown for a certificate the app cannot value, or one not held', async () => {
      const serieC = await certificate('CA-SERIE-C');
      await trade(TYPES.BUY, '2024-12-10', 1000, { financialAsset: serieC });
      await expect(estimate(1000, '2026-12-18', { assetSymbol: serieC.symbol })).resolves.toEqual({ currencyCode: 'EUR', estimatedAmount: null });
      await expect(estimate(1000, '2026-12-18')).resolves.toEqual({ currencyCode: 'EUR', estimatedAmount: null });
    });

    it('is not given on another household’s portfolio', async () => {
      await trade(TYPES.BUY, '2024-12-10', 1000);
      await expect(estimate(1000, '2026-12-18', {}, household.tenant.tenantKey + 1000)).rejects.toThrow('Portfolio not found');
    });
  });
});
