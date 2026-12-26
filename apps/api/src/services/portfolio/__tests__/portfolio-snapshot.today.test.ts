import { describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { ensureCertificadoAforroReferenceData } from '@app/database/seeders/CertificadoAforroReferenceSeeder';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('../asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import { NetWorthService } from '@service/net-worth/net-worth.service';

import { SAVINGS_CERTIFICATE_TYPE_NAME } from '../certificado-aforro-holdings.service';
import portfolioHoldingsService from '../portfolio-holdings.service';
import portfolioSnapshotService from '../portfolio-snapshot.service';
import portfolioTransactionService from '../portfolio-transaction.service';

/*
 * The daily snapshot is what net worth reads for a portfolio. A dollar portfolio held by a euro
 * user is worth its dollar value at the latest dollar-to-euro rate, converted once.
 */
describe('today\'s portfolio snapshot in net worth', () => {
  const db = useTestDatabase();
  const ymd = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

  async function dollarPortfolio(rateDay: string, price = 110) {
    const household = await seedHousehold(db.em());
    const { appuser, asset, em, portfolio, usd } = await seedPortfolio(DI.em, household, { portfolioCurrency: 'USD' });
    await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 0, balance: 0 });
    await addExchangeRate(em, usd, household.currency, '2026-07-17', 0.9);
    if (rateDay !== '2026-07-17') await addExchangeRate(em, usd, household.currency, rateDay, 0.9);
    await addAssetPrice(em, asset, ymd(-1), price);
    await portfolioTransactionService.createPortfolioTransaction(appuser, {
      assetSymbol: asset.symbol, financialAsset: asset, financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY, portfolioId: portfolio.portfolioKey,
      quantity: 10, settlementCurrencyId: usd.currencyKey, skipMaintenance: true, transactionDate: new Date('2026-07-17T00:00:00Z'), unitPrice: 100,
    }, em);
    return { household, portfolio };
  }

  async function netWorthPortfolios(appuserKey: number) {
    const appuser = await DI.em.findOneOrFail(Appuser, { appuserKey }, { filters: false });
    return (await new NetWorthService().getNetWorth(appuser)).assets.portfolios;
  }

  it('converts the portfolio value to the user currency once', async () => {
    const { household, portfolio } = await dollarPortfolio(ymd(0));

    await portfolioSnapshotService.updateSnapshotForToday(portfolio.portfolioKey);

    // 10 shares at $110 is $1,100, which is €990 at 0.9.
    await expect(netWorthPortfolios(household.appuser.appuserKey)).resolves.toBe(990);
  });

  it('values the portfolio on a day with no new exchange rate', async () => {
    const { household, portfolio } = await dollarPortfolio(ymd(-3));

    await portfolioSnapshotService.updateSnapshotForToday(portfolio.portfolioKey);

    await expect(netWorthPortfolios(household.appuser.appuserKey)).resolves.toBe(990);
  });

  it('uses the full converted unit quote in the snapshot read by net worth', async () => {
    const { household, portfolio } = await dollarPortfolio(ymd(0), 1.0049);

    const snapshot = await portfolioSnapshotService.updateSnapshotForToday(portfolio.portfolioKey);

    // Ten shares at $1.0049 and a rate of 0.9 are worth €9.0441 before rounding.
    expect(Number(snapshot.appuserCurrencyTotalValue)).toBe(9.04);
    await expect(netWorthPortfolios(household.appuser.appuserKey)).resolves.toBe(9.04);
  });

  /*
   * The update reads every holding inside its one transaction, on one connection, and some of
   * those reads run side by side: a savings certificate's rates, premiums and subscription details,
   * and each fee's exchange rate when the fee is in a third currency.
   */
  it('values a savings certificate lot and fees in a third currency', async () => {
    const household = await seedHousehold(db.em());
    const { appuser, asset, em, portfolio, usd } = await seedPortfolio(DI.em, household);
    await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 0, balance: 0 });
    const eur = await em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    const gbp = em.create(Currency, { code: 'GBP', num: '826' }, { partial: true });
    const savingsCertificate = em.create(FinancialAssetType, { name: SAVINGS_CERTIFICATE_TYPE_NAME }, { partial: true });
    const serieF = em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: savingsCertificate, name: 'Certificado de Aforro — Série F', symbol: 'CA-SERIE-F' }, { partial: true });
    await em.flush();
    await ensureCertificadoAforroReferenceData(em);
    await addExchangeRate(em, usd, eur, '2026-07-01', 0.9);
    await addExchangeRate(em, gbp, eur, '2026-07-01', 1.2);
    await addAssetPrice(em, asset, ymd(-1), 110);

    const trade = { financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY, portfolioId: portfolio.portfolioKey, skipMaintenance: true };
    for (const transactionDate of ['2026-07-17', '2026-07-20']) {
      await portfolioTransactionService.createPortfolioTransaction(appuser, {
        ...trade, assetSymbol: asset.symbol, feeAmount: 5, feeCurrencyId: gbp.currencyKey, financialAsset: asset,
        quantity: 5, settlementCurrencyId: usd.currencyKey, transactionDate: new Date(`${transactionDate}T00:00:00Z`), unitPrice: 100,
      }, em);
    }
    await portfolioTransactionService.createPortfolioTransaction(appuser, {
      ...trade, assetSymbol: serieF.symbol, financialAsset: serieF,
      quantity: 1000, settlementCurrencyId: eur.currencyKey, transactionDate: new Date('2024-01-15T00:00:00Z'), unitPrice: 1,
    }, em);

    const snapshot = await portfolioSnapshotService.updateSnapshotForToday(portfolio.portfolioKey);

    // The same holdings read outside any transaction: the update values them the same way.
    const holdings = await portfolioHoldingsService.getPortfolioHoldings(appuser, portfolio.portfolioKey, undefined, { priceTenantKey: household.tenant.tenantKey });
    const certificate = holdings.find((holding) => holding.financialAssetSymbol === 'CA-SERIE-F');
    const shares = holdings.find((holding) => holding.financialAssetSymbol === asset.symbol);
    // Série F accrues from its subscription: worth more than the €1,000 paid nearly three years on.
    expect(certificate?.currentValue).toBeGreaterThan(1000);
    // 10 shares at $110 is $1,100, €990 at 0.9; each £5 fee adds €6 to their cost.
    expect(shares?.currentValue).toBe(990);
    expect(shares?.feeConversionIncomplete).toBeFalsy();
    expect(shares && shares.averageBuyPrice * shares.quantity).toBeCloseTo(10 * 100 * 0.9 + 2 * 5 * 1.2, 6);
    expect(Number(snapshot.appuserCurrencyTotalValue)).toBeCloseTo(990 + (certificate?.currentValue ?? 0), 2);

    const stored = await db.em().findOneOrFail(PortfolioSnapshot, { portfolioKey: { portfolioKey: portfolio.portfolioKey } }, { filters: false });
    expect(Number(stored.totalValue)).toBeCloseTo(990 + (certificate?.currentValue ?? 0), 2);
  });
});
