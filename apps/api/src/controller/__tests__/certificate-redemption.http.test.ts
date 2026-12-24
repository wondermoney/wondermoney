import express from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/portfolio/portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('@service/portfolio/historical-asset-price-backfill-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: { trigger: vi.fn() },
}));
vi.mock('@service/portfolio/asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { FINANCIAL_TRANSACTION_TYPES as TYPES } from '@app/constants/financial-transaction-types';
import { ensureCertificadoAforroReferenceData } from '@app/database/seeders/CertificadoAforroReferenceSeeder';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { Portfolio } from '@entity/Portfolio';
import portfolioRoutes from '@route/portfolio';

describe('recording a savings certificate redemption over HTTP', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const withEnqueue = express.Router();
  withEnqueue.use((req, _res, next) => {
    req.enqueue = { send: vi.fn().mockResolvedValue('job'), sendAfter: vi.fn().mockResolvedValue('job') };
    next();
  });
  withEnqueue.use(portfolioRoutes);
  const http = tenantHttp('/v1/portfolio', withEnqueue);

  let household: Household;
  let portfolioKey: number;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    const { em, portfolio } = await seedPortfolio(db.em(), household);
    portfolioKey = portfolio.portfolioKey;
    const eur = await em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    const type = em.create(FinancialAssetType, { name: 'Savings Certificate' }, { partial: true });
    em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: type, name: 'Série F', symbol: 'CA-SERIE-F' }, { partial: true });
    await em.flush();
    await ensureCertificadoAforroReferenceData(em);
    await record({ financialTransactionTypeId: TYPES.BUY, transactionDate: '2024-01-10T12:00:00.000Z' }).expect(201);
  });

  const record = (trade: object) => http.as(household.appuser).post(`/v1/portfolio/${portfolioKey}/transaction`).send({
    assetSymbol: 'CA-SERIE-F', financialTransactionTypeId: TYPES.SELL, quantity: 10_000, settlementCurrencyId: household.currency.currencyKey, transactionDate: '2026-01-15T12:00:00.000Z', unitPrice: 1, ...trade,
  });
  const estimate = (portfolio = portfolioKey) => http.as(household.appuser).get(`/v1/portfolio/${portfolio}/redemption-estimate`).query({ assetSymbol: 'CA-SERIE-F', quantity: 10_000, transactionDate: '2026-01-15T12:00:00.000Z' });

  it('estimates it, records what was received, and lists that as its amount', async () => {
    const { body } = await estimate().expect(200);
    expect(body).toEqual({ currencyCode: 'EUR', estimatedAmount: expect.any(Number) });
    expect(body.estimatedAmount).toBeGreaterThan(10_000);

    await record({ amountReceived: '10500.50' }).expect(201);

    const list = await http.as(household.appuser).get(`/v1/portfolio/${portfolioKey}/transactions`).expect(200);
    expect(list.body.transactions).toMatchObject([{ quantity: -10_000, settlementAmount: -10_500.5, settlementUnitAmount: 1 }, { quantity: 10_000, settlementAmount: 10_000 }]);
    const gains = await http.as(household.appuser).get('/v1/portfolio/realized-gains').expect(200);
    expect(gains.body.disposals).toMatchObject([{ costBasis: 10_000, proceeds: 10_500.5, realizedGain: 500.5 }]);
  });

  it.each([0, -5, 'ten', 0.00001, 1e14])('refuses %s as the amount received', async (amountReceived) => {
    expect((await record({ amountReceived })).status).toBe(400);
  });

  it('gives no estimate on another household’s portfolio', async () => {
    const other = await seedHousehold(db.em());
    const theirs = db.em().create(Portfolio, { currencyKey: other.currency, name: 'Theirs', portfolioOwnerAppuserKey: other.appuser, tenantKey: other.tenant }, { partial: true });
    await db.em().persist(theirs).flush();
    expect((await estimate(theirs.portfolioKey)).status).toBe(404);
  });
});
