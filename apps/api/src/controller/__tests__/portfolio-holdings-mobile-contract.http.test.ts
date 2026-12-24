import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/portfolio/asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { ensureCertificadoAforroReferenceData } from '@app/database/seeders/CertificadoAforroReferenceSeeder';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import portfolioRoutes from '@route/portfolio';
import portfolioTransactionService from '@service/portfolio/portfolio-transaction.service';

/*
 * The holdings the API sends, held to the shape installed mobile apps read them by. It mirrors
 * `apps/mobile/src/features/portfolios/portfolios-contract.ts` as released up to v1.37.0, without
 * importing across apps. Those builds can't be corrected, so it stays as they are even where the
 * app has since become more tolerant: one holding it refuses, and the app shows no holdings at all.
 */
const finite = z.number();
const finiteNullable = finite.nullable();
const currencyCode = z.string().regex(/^[A-Z]{3}$/);
const completeness = z.unknown().optional();
const transactionKeys = z.array(z.number().int().positive());

const releasedHolding = z.object({
  allocation: finiteNullable,
  averageBuyPrice: finite,
  averageUnitCost: finiteNullable.optional(),
  completeness,
  currency: currencyCode,
  currentPrice: finiteNullable,
  currentValue: finiteNullable,
  feeConversionIncomplete: z.boolean().optional(),
  financialAssetCurrencyCode: currencyCode.nullable().optional(),
  financialAssetEsgScore: z.union([finite, z.string()]).nullable().optional(),
  financialAssetKey: z.number().int().positive(),
  financialAssetLogoUrl: z.string().nullable().optional(),
  financialAssetName: z.string(),
  financialAssetSymbol: z.string(),
  financialAssetType: z.string(),
  gainsCompleteness: completeness,
  portfolioKey: z.number().int().positive().optional(),
  portfolioName: z.string().optional(),
  priceStale: z.boolean().optional(),
  quantity: finite,
  realizedCompleteness: completeness,
  realizedGains: finiteNullable.optional(),
  symbolUnrecognised: z.boolean().optional(),
  unrealizedGains: finiteNullable,
  unrealizedGainsPercentage: finiteNullable,
});
const releasedHoldingsResponse = z.object({
  holdings: z.array(z.union([
    releasedHolding.extend({
      allocation: z.null(),
      currentPrice: z.null(),
      currentValue: z.null(),
      invalidReason: z.string().min(1),
      isInvalid: z.literal(true),
      realizedGains: z.null().optional(),
      relatedTransactionKeys: transactionKeys,
      unrealizedGains: z.null(),
      unrealizedGainsPercentage: z.null(),
    }),
    releasedHolding.extend({
      invalidReason: z.never().optional(),
      isInvalid: z.literal(false).optional(),
      relatedTransactionKeys: z.never().optional(),
    }),
  ])),
});

// Valued by accrual (F, E, D), at what was declared (B, A), and with no terms to value it by (C).
const CERTIFICATES = ['CA-SERIE-F', 'CA-SERIE-E', 'CA-SERIE-D', 'CA-SERIE-B', 'CA-SERIE-A', 'CA-SERIE-C'];

describe('the holdings an installed mobile app reads', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/portfolio', portfolioRoutes);

  let household: Household;
  let setup: PortfolioSetup;
  let eur: Currency;

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T21:30:00Z'), toFake: ['Date'] });
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    eur = await setup.em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    // The rates belong to the certificates' assets, so those come first.
    for (const symbol of CERTIFICATES) await assetOf('Savings Certificate', symbol);
    await ensureCertificadoAforroReferenceData(setup.em);
    await addExchangeRate(setup.em, setup.usd, eur, '2024-02-09', 0.8);
    await addAssetPrice(setup.em, setup.asset, '2026-12-18', 100);
  });
  afterEach(() => { vi.useRealTimers(); });

  async function assetOf(typeName: string, symbol: string) {
    const type = await setup.em.findOne(FinancialAssetType, { name: typeName }) ?? setup.em.create(FinancialAssetType, { name: typeName }, { partial: true });
    const asset = await setup.em.findOne(FinancialAsset, { symbol }) ?? setup.em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: type, name: symbol, symbol }, { partial: true });
    await setup.em.flush();
    return asset;
  }
  const trade = (financialAsset: FinancialAsset, currency: Currency, quantity: number, unitPrice: number, financialTransactionTypeId: number = FINANCIAL_TRANSACTION_TYPES.BUY) => portfolioTransactionService.createPortfolioTransaction(setup.appuser, { assetSymbol: financialAsset.symbol, financialAsset, financialTransactionTypeId, portfolioId: setup.portfolio.portfolioKey, quantity, settlementCurrencyId: currency.currencyKey, skipMaintenance: true, transactionDate: new Date('2024-02-10T12:00:00Z'), unitPrice }, setup.em);
  /** Sold beyond what was held, as an edit made before sales were checked left it. */
  async function oversell(asset: FinancialAsset, currency: Currency, quantity: number) {
    await trade(asset, currency, quantity, 1);
    await trade(asset, currency, quantity, 1, FINANCIAL_TRANSACTION_TYPES.SELL);
    await db.em().nativeUpdate(FinancialTransaction, { financialAssetKey: { financialAssetKey: asset.financialAssetKey }, quantity: { $gt: 0 } }, { quantity: quantity / 2 }, { filters: false });
  }

  it.each([['one portfolio', () => `/v1/portfolio/${setup.portfolio.portfolioKey}/holdings`], ['the household', () => '/v1/portfolio/holdings']])('reads every kind of holding of %s', async (_scope, path) => {
    await trade(setup.asset, setup.usd, 5, 100);
    for (const type of ['Crypto', 'Bond', 'ETF', 'Mutual Fund', 'Commodity']) await trade(await assetOf(type, `X-${type.toUpperCase().replace(' ', '-')}`), eur, 2, 10);
    for (const symbol of CERTIFICATES) await trade(await assetOf('Savings Certificate', symbol), eur, 1000, 1);
    await oversell(await assetOf('Stock', 'OVERSOLD'), eur, 10);

    const response = await http.as(household.appuser).get(path());

    expect(response.status).toBe(200);
    const parsed = releasedHoldingsResponse.safeParse(response.body);
    const holdings = (response.body as { holdings: Record<string, unknown>[] }).holdings;
    const refused = parsed.success ? [] : [...new Set(parsed.error.issues.map((issue) => holdings[Number(issue.path[1])]?.['financialAssetSymbol']))];
    expect(refused).toEqual([]);
    expect(holdings).toHaveLength(13);
    const bySymbol = new Map(holdings.map((holding) => [holding['financialAssetSymbol'], holding]));
    expect(CERTIFICATES.map((symbol) => typeof bySymbol.get(symbol)?.['currentValue'])).toEqual(['number', 'number', 'number', 'number', 'number', 'object']);
    expect(bySymbol.get('OVERSOLD')).toMatchObject({ isInvalid: true, relatedTransactionKeys: [expect.any(Number), expect.any(Number)] });
  });

  it('reads an oversold certificate, which names its trades', async () => {
    await oversell(await assetOf('Savings Certificate', 'CA-SERIE-F'), eur, 1000);
    const response = await http.as(household.appuser).get(`/v1/portfolio/${setup.portfolio.portfolioKey}/holdings`);
    const { holdings } = releasedHoldingsResponse.parse(response.body);
    expect(holdings).toEqual([expect.objectContaining({ isInvalid: true, relatedTransactionKeys: [expect.any(Number), expect.any(Number)] })]);
  });
});
