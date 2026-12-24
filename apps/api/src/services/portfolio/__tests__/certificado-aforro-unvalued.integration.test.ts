import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { ensureCertificadoAforroReferenceData } from '@app/database/seeders/CertificadoAforroReferenceSeeder';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import netWorthService from '@service/net-worth/net-worth.service';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import portfolioDashboardService from '../portfolio-dashboard.service';
import portfolioHoldingsService from '../portfolio-holdings.service';
import portfolioTransactionService from '../portfolio-transaction.service';

/** Série C has no published terms left to value it by; its money is still the person's. */
describe('a portfolio holding a certificate the app cannot value', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;
  let eur: Currency;

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T21:30:00Z'), toFake: ['Date'] });
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    eur = await setup.em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    await ensureCertificadoAforroReferenceData(setup.em);
    await addExchangeRate(setup.em, setup.usd, eur, '2026-12-18', 0.8);
    await addAssetPrice(setup.em, setup.asset, '2026-12-18', 100);
  });
  afterEach(() => { vi.useRealTimers(); });

  async function buy(financialAsset: FinancialAsset, currency: Currency, quantity: number, unitPrice: number) {
    await portfolioTransactionService.createPortfolioTransaction(setup.appuser, { assetSymbol: financialAsset.symbol, financialAsset, financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY, portfolioId: setup.portfolio.portfolioKey, quantity, settlementCurrencyId: currency.currencyKey, skipMaintenance: true, transactionDate: new Date('2026-12-18T12:00:00Z'), unitPrice }, setup.em);
  }

  it('lists it without a value, and says the totals that leave it out are not whole', async () => {
    const type = await setup.em.findOne(FinancialAssetType, { name: 'Savings Certificate' }) ?? setup.em.create(FinancialAssetType, { name: 'Savings Certificate' }, { partial: true });
    const serieC = await setup.em.findOne(FinancialAsset, { symbol: 'CA-SERIE-C' }) ?? setup.em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: type, name: 'Certificado de Aforro — Série C', symbol: 'CA-SERIE-C' }, { partial: true });
    await setup.em.flush();
    await buy(setup.asset, setup.usd, 5, 100);
    const read = async () => {
      const holdings = await portfolioHoldingsService.getPortfolioHoldings(setup.appuser, setup.portfolio.portfolioKey, household.tenant.tenantKey);
      const { summary } = await portfolioDashboardService.getPortfolioDashboard(setup.appuser, setup.portfolio.portfolioKey, 'ALL', household.tenant.tenantKey, { includeCompleteness: true, includePeriodReturns: true });
      const netWorth = await netWorthService.getNetWorth(setup.appuser);
      return { holdings: holdings.map((holding) => [holding.financialAssetSymbol, holding.currentValue]), isGainKnown: summary.isComplete, isNetWorthComplete: netWorth.isComplete, periodReturn: summary.periodReturn, totalValue: summary.totalValue };
    };
    await expect(read()).resolves.toEqual({ holdings: [['AAPL', 400]], isGainKnown: true, isNetWorthComplete: true, periodReturn: 0, totalValue: 400 });

    await buy(serieC, eur, 3000, 1);

    await expect(read()).resolves.toEqual({ holdings: [['AAPL', 400], ['CA-SERIE-C', null]], isGainKnown: false, isNetWorthComplete: false, periodReturn: null, totalValue: 400 });
  });
});
