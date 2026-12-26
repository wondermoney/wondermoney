import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { DI } from '@app/database/di';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Portfolio } from '@entity/Portfolio';
import { getRef } from '@utils/em-helpers';
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
import portfolioTransactionService, { type PortfolioTransactionListRequest } from '../portfolio-transaction.service';

describe('portfolio transaction split ownership', () => {
  const db = useTestDatabase();
  const asset = entityFixture(FinancialAsset, { financialAssetKey: 7, symbol: 'AAPL' });
  const portfolio = entityFixture(Portfolio, { name: 'Shares', portfolioKey: 11 });
  const buyType = entityFixture(FinancialTransactionType, { financialTransactionTypeKey: 1, name: 'BUY' });
  const sellType = entityFixture(FinancialTransactionType, { financialTransactionTypeKey: 2, name: 'SELL' });
  interface Trade {
    financialAssetKey: FinancialAsset;
    financialTransactionTypeKey: FinancialTransactionType;
    portfolioKey: Portfolio;
    quantity: number;
    transactionDate: Date;
    transactionKey: number;
  }
  const transaction = (input: Partial<Trade>): Trade => ({ financialAssetKey: asset, financialTransactionTypeKey: buyType, portfolioKey: portfolio, quantity: 10, transactionDate: new Date('2026-01-01'), transactionKey: 1, ...input });
  let scenario: { findRows?: Trade[]; splitRows?: Partial<FinancialAssetStockAdjustment>[] };
  beforeEach(() => { scenario = {}; });
  const givenHistory = (input: typeof scenario) => { scenario = input; };
  async function listRows(request: Partial<PortfolioTransactionListRequest> = {}) {
    const household = await seedHousehold(db.em());
    const setup = await seedPortfolio(db.em(), household);
    // These fixtures retain their keys so synthetic row identity is asserted literally.
    setup.asset.symbol = 'BASE';
    await setup.em.flush();
    const allAssets = new Map<number, FinancialAsset>();
    const allPortfolios = new Map<number, Portfolio>();
    for (const value of [...(scenario.findRows ?? []).map((row) => row.financialAssetKey), ...(scenario.splitRows ?? []).flatMap((row) => row.financialAssetKey ? [row.financialAssetKey] : [])]) {
      if (!allAssets.has(value.financialAssetKey)) allAssets.set(value.financialAssetKey, setup.em.create(FinancialAsset, { currencyKey: setup.usd, esgScore: value.esgScore, financialAssetKey: value.financialAssetKey, financialAssetTypeKey: setup.asset.financialAssetTypeKey, logoUrl: value.logoUrl, name: value.name ?? value.symbol, symbol: value.symbol }, { partial: true }));
    }
    for (const row of scenario.findRows ?? []) {
      const value = row.portfolioKey;
      if (!allPortfolios.has(value.portfolioKey)) allPortfolios.set(value.portfolioKey, setup.em.create(Portfolio, { currencyKey: setup.usd, name: value.name, portfolioKey: value.portfolioKey, portfolioOwnerAppuserKey: setup.appuser, tenantKey: household.tenant }, { partial: true }));
      setup.em.create(FinancialTransaction, { ...row, appuserKey: setup.appuser, financialAssetKey: getRef(setup.em, FinancialAsset, row.financialAssetKey.financialAssetKey), financialTransactionTypeKey: getRef(setup.em, FinancialTransactionType, row.financialTransactionTypeKey.financialTransactionTypeKey), internalTransactionId: randomUUID(), portfolioKey: allPortfolios.get(value.portfolioKey), settlementAmount: 100, settlementCurrencyKey: household.currency, settlementUnitAmount: 100, tenantKey: household.tenant }, { partial: true });
    }
    for (const row of scenario.splitRows ?? []) {
      if (!row.financialAssetKey) throw new Error('Split fixture needs an asset');
      setup.em.create(FinancialAssetStockAdjustment, { ...row, adjustmentType: 'SPLIT', financialAssetKey: getRef(setup.em, FinancialAsset, row.financialAssetKey.financialAssetKey), name: randomUUID() }, { partial: true });
    }
    await setup.em.flush();
    DI.em = db.em();
    setTenantContext(DI.em, { appuserKey: setup.appuser.appuserKey, tenantKey: household.tenant.tenantKey });
    return (await portfolioTransactionService.listPortfolioTransactions(setup.appuser, { limit: 100, ...request })).transactions;
  }
  it('returns real transactions plus a split row for a held asset', async () => {
    const heldAsset = entityFixture(FinancialAsset, { esgScore: 88, financialAssetKey: 7, logoUrl: 'logo', name: 'Apple', symbol: 'AAPL' });
    const split = entityFixture(FinancialAssetStockAdjustment, {
      date: new Date('2026-01-03T00:00:00Z'),
      denominator: 1,
      financialAssetKey: heldAsset,
      financialAssetStockAdjustmentKey: 1,
      numerator: 2,
      splitRatio: 2,
    });
    const buy = transaction({ financialAssetKey: heldAsset, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionKey: 10 });

    givenHistory({ findRows: [buy], splitRows: [split] });

    const rows = await listRows({ portfolioId: portfolio.portfolioKey });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      denominator: 1,
      editable: false,
      financialAssetKey: { financialAssetKey: 7 },
      id: 'stock-split:1:11:7',
      itemType: 'STOCK_SPLIT',
      numerator: 2,
      portfolioKey: { portfolioKey: portfolio.portfolioKey },
      splitRatio: 2,
      transactionDate: split.date,
    });
    expect(rows[1]).toMatchObject({ transactionKey: 10 });
  });

  it('keeps real transaction row shape unchanged', async () => {
    givenHistory({ findRows: [transaction({ transactionKey: 10 })] });

    const rows = await listRows({ portfolioId: portfolio.portfolioKey });

    expect(rows[0]).toMatchObject({
      financialAssetKey: { financialAssetKey: 7, symbol: 'AAPL' },
      financialTransactionTypeKey: { name: 'BUY' },
      portfolioKey: { portfolioKey: 11 },
      settlementCurrencyKey: { code: 'EUR' },
      transactionKey: 10,
    });
    expect((rows[0] as { itemType?: string }).itemType).toBeUndefined();
  });

  it('returns a split row even when no real transactions are in the date range', async () => {
    const heldAsset = entityFixture(FinancialAsset, { esgScore: 88, financialAssetKey: 7, logoUrl: 'logo', name: 'Apple', symbol: 'AAPL' });
    const split = entityFixture(FinancialAssetStockAdjustment, {
      date: new Date('2026-01-03T00:00:00Z'),
      denominator: 1,
      financialAssetKey: heldAsset,
      financialAssetStockAdjustmentKey: 1,
      numerator: 2,
      splitRatio: 2,
    });
    const buy = transaction({ financialAssetKey: heldAsset, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionKey: 10 });
    givenHistory({ findRows: [buy], splitRows: [split] });

    const rows = (await listRows({ fromDate: new Date('2026-01-02T00:00:00Z'), portfolioId: portfolio.portfolioKey, toDate: new Date('2026-01-04T00:00:00Z') })) as { id: string; itemType: string }[];

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'stock-split:1:11:7', itemType: 'STOCK_SPLIT' });
  });

  it('does not emit a split row after the position was fully sold before the split', async () => {
    const heldAsset = entityFixture(FinancialAsset, { esgScore: 88, financialAssetKey: 7, logoUrl: 'logo', name: 'Apple', symbol: 'AAPL' });
    const split = entityFixture(FinancialAssetStockAdjustment, {
      date: new Date('2026-01-03T00:00:00Z'),
      denominator: 1,
      financialAssetKey: heldAsset,
      financialAssetStockAdjustmentKey: 1,
      numerator: 2,
      splitRatio: 2,
    });
    givenHistory({
      findRows: [
        transaction({ financialAssetKey: heldAsset, quantity: 10, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionKey: 10 }),
        transaction({ financialAssetKey: heldAsset, financialTransactionTypeKey: sellType, quantity: -10, transactionDate: new Date('2026-01-02T00:00:00Z'), transactionKey: 11 }),
      ],
      splitRows: [split],
    });

    const rows = (await listRows({ portfolioId: portfolio.portfolioKey })) as { itemType?: string }[];

    expect(rows.some((row) => row.itemType === 'STOCK_SPLIT')).toBe(false);
  });

  it('does not emit a later split when a prior split-adjusted sell closes the position', async () => {
    const heldAsset = entityFixture(FinancialAsset, { esgScore: 88, financialAssetKey: 7, logoUrl: 'logo', name: 'Apple', symbol: 'AAPL' });
    const reverseSplit = entityFixture(FinancialAssetStockAdjustment, { date: new Date('2026-01-02T00:00:00Z'), denominator: 10, financialAssetKey: heldAsset, financialAssetStockAdjustmentKey: 1, numerator: 1, splitRatio: 0.1 });
    const laterSplit = entityFixture(FinancialAssetStockAdjustment, { date: new Date('2026-01-04T00:00:00Z'), denominator: 1, financialAssetKey: heldAsset, financialAssetStockAdjustmentKey: 2, numerator: 2, splitRatio: 2 });
    givenHistory({
      findRows: [
        transaction({ financialAssetKey: heldAsset, quantity: 100, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionKey: 10 }),
        transaction({ financialAssetKey: heldAsset, financialTransactionTypeKey: sellType, quantity: -10, transactionDate: new Date('2026-01-03T00:00:00Z'), transactionKey: 11 }),
      ],
      splitRows: [reverseSplit, laterSplit],
    });

    const rows = (await listRows({ fromDate: new Date('2026-01-04T00:00:00Z'), portfolioId: portfolio.portfolioKey, toDate: new Date('2026-01-04T00:00:00Z') })) as { itemType?: string }[];

    expect(rows.some((row) => row.itemType === 'STOCK_SPLIT')).toBe(false);
  });

  it('emits a split row when same-day sell closes the position after the split', async () => {
    const heldAsset = entityFixture(FinancialAsset, { esgScore: 88, financialAssetKey: 7, logoUrl: 'logo', name: 'Apple', symbol: 'AAPL' });
    const split = entityFixture(FinancialAssetStockAdjustment, {
      date: new Date('2026-01-03T00:00:00Z'),
      denominator: 1,
      financialAssetKey: heldAsset,
      financialAssetStockAdjustmentKey: 1,
      numerator: 2,
      splitRatio: 2,
    });
    givenHistory({
      findRows: [
        transaction({ financialAssetKey: heldAsset, quantity: 10, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionKey: 10 }),
        transaction({ financialAssetKey: heldAsset, financialTransactionTypeKey: sellType, quantity: -20, transactionDate: new Date('2026-01-03T00:00:00Z'), transactionKey: 11 }),
      ],
      splitRows: [split],
    });

    const rows = (await listRows({ fromDate: new Date('2026-01-03T00:00:00Z'), portfolioId: portfolio.portfolioKey, toDate: new Date('2026-01-03T00:00:00Z') })) as { itemType?: string }[];

    expect(rows.some((row) => row.itemType === 'STOCK_SPLIT')).toBe(true);
  });

  it('emits unique split ids per portfolio in the all-portfolios timeline', async () => {
    const portfolioTwo = entityFixture(Portfolio, { name: 'Growth', portfolioKey: 12 });
    const heldAsset = entityFixture(FinancialAsset, { esgScore: 88, financialAssetKey: 7, logoUrl: 'logo', name: 'Apple', symbol: 'AAPL' });
    const split = entityFixture(FinancialAssetStockAdjustment, {
      date: new Date('2026-01-03T00:00:00Z'),
      denominator: 1,
      financialAssetKey: heldAsset,
      financialAssetStockAdjustmentKey: 1,
      numerator: 2,
      splitRatio: 2,
    });
    givenHistory({
      findRows: [
        transaction({ financialAssetKey: heldAsset, portfolioKey: portfolio, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionKey: 10 }),
        transaction({ financialAssetKey: heldAsset, portfolioKey: portfolioTwo, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionKey: 11 }),
      ],
      splitRows: [split],
    });

    const rows = (await listRows()) as { id: string; itemType?: string }[];
    const splitRows = rows.filter((row) => row.itemType === 'STOCK_SPLIT');

    expect(splitRows.map((row) => row.id).sort()).toEqual(['stock-split:1:11:7', 'stock-split:1:12:7']);
  });

  it('clamps a legacy oversale before a later purchase instead of hiding its split', async () => {
    givenHistory({
      findRows: [
        transaction({ quantity: 10, transactionDate: new Date('2026-01-01') }),
        transaction({ financialTransactionTypeKey: sellType, quantity: -20, transactionDate: new Date('2026-01-02'), transactionKey: 2 }),
        transaction({ quantity: 5, transactionDate: new Date('2026-01-03'), transactionKey: 3 }),
      ],
      splitRows: [{ date: new Date('2026-01-04'), denominator: 1, financialAssetKey: asset, financialAssetStockAdjustmentKey: 1, numerator: 2 }],
    });
    const rows = await listRows({ types: ['STOCK_SPLIT'] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ itemType: 'STOCK_SPLIT' });
  });

  it('keeps multi-split replay row ids stable across portfolios', async () => {
    const portfolioTwo = entityFixture(Portfolio, { name: 'Growth', portfolioKey: 12 });
    const heldAsset = entityFixture(FinancialAsset, { esgScore: 88, financialAssetKey: 7, logoUrl: 'logo', name: 'Apple', symbol: 'AAPL' });
    const firstSplit = entityFixture(FinancialAssetStockAdjustment, {
      date: new Date('2026-01-03T00:00:00Z'),
      denominator: 1,
      financialAssetKey: heldAsset,
      financialAssetStockAdjustmentKey: 1,
      numerator: 2,
      splitRatio: 2,
    });
    const secondSplit = entityFixture(FinancialAssetStockAdjustment, {
      date: new Date('2026-01-05T00:00:00Z'),
      denominator: 1,
      financialAssetKey: heldAsset,
      financialAssetStockAdjustmentKey: 2,
      numerator: 3,
      splitRatio: 3,
    });

    givenHistory({
      findRows: [
        transaction({ financialAssetKey: heldAsset, portfolioKey: portfolio, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionKey: 10 }),
        transaction({ financialAssetKey: heldAsset, portfolioKey: portfolioTwo, transactionDate: new Date('2026-01-02T00:00:00Z'), transactionKey: 11 }),
      ],
      splitRows: [firstSplit, secondSplit],
    });

    const rows = (await listRows()) as { id: string; itemType?: string }[];
    const splitRows = rows.filter((row) => row.itemType === 'STOCK_SPLIT');

    expect(splitRows.map((row) => row.id)).toEqual([
      'stock-split:2:11:7',
      'stock-split:2:12:7',
      'stock-split:1:11:7',
      'stock-split:1:12:7',
    ]);
  });

  it('does not include unrelated asset split ids when ticker filtering', async () => {
    const otherAsset = entityFixture(FinancialAsset, { financialAssetKey: 8, logoUrl: 'logo2', name: 'MSFT', symbol: 'MSFT' });
    const matchingSplit = entityFixture(FinancialAssetStockAdjustment, { date: new Date('2026-01-03T00:00:00Z'), denominator: 1, financialAssetKey: asset, financialAssetStockAdjustmentKey: 1, numerator: 2, splitRatio: 2 });
    const otherSplit = entityFixture(FinancialAssetStockAdjustment, { date: new Date('2026-01-03T00:00:00Z'), denominator: 1, financialAssetKey: otherAsset, financialAssetStockAdjustmentKey: 2, numerator: 3, splitRatio: 3 });
    givenHistory({
      findRows: [transaction({ financialAssetKey: asset, portfolioKey: portfolio, transactionDate: new Date('2026-01-01T00:00:00Z') })],
      splitRows: [matchingSplit, otherSplit],
    });

    const rows = (await listRows({ tickers: ['AAPL'] })) as { financialAssetKey?: { financialAssetKey?: number }; id: string; itemType?: string }[];

    expect(rows.some((row) => row.financialAssetKey?.financialAssetKey === 8)).toBe(false);
    expect(rows.some((row) => row.id === 'stock-split:2:11:8')).toBe(false);
  });

  it('excludes split rows outside the requested date range', async () => {
    const split = entityFixture(FinancialAssetStockAdjustment, {
      date: new Date('2026-01-03T00:00:00Z'),
      denominator: 1,
      financialAssetKey: asset,
      financialAssetStockAdjustmentKey: 1,
      numerator: 2,
      splitRatio: 2,
    });
    givenHistory({ findRows: [transaction({ transactionDate: new Date('2026-01-01T00:00:00Z') })], splitRows: [split] });

    const rows = await listRows({ fromDate: new Date('2026-01-04T00:00:00Z'), portfolioId: portfolio.portfolioKey, toDate: new Date('2026-01-05T00:00:00Z') });

    expect(rows).toHaveLength(0);
  });

  it('includes only ticker-matching split rows across portfolios', async () => {
    const otherAsset = entityFixture(FinancialAsset, { financialAssetKey: 8, logoUrl: 'logo2', name: 'MSFT', symbol: 'MSFT' });
    const matchingSplit = entityFixture(FinancialAssetStockAdjustment, { date: new Date('2026-01-03T00:00:00Z'), denominator: 1, financialAssetKey: asset, financialAssetStockAdjustmentKey: 1, numerator: 2, splitRatio: 2 });
    const otherSplit = entityFixture(FinancialAssetStockAdjustment, { date: new Date('2026-01-03T00:00:00Z'), denominator: 1, financialAssetKey: otherAsset, financialAssetStockAdjustmentKey: 2, numerator: 3, splitRatio: 3 });
    givenHistory({
      findRows: [transaction({ financialAssetKey: asset, portfolioKey: portfolio, transactionDate: new Date('2026-01-01T00:00:00Z') })],
      splitRows: [matchingSplit, otherSplit],
    });

    const rows = (await listRows({ tickers: ['AAPL'] })) as { id: string; itemType?: string }[];

    expect(rows.some((row) => row.itemType === 'STOCK_SPLIT' && row.id === 'stock-split:1:11:7')).toBe(true);
    expect(rows.some((row) => row.itemType === 'STOCK_SPLIT' && row.id === 'stock-split:2:11:8')).toBe(false);
  });

  it('does not include split rows when the first buy is after the split date', async () => {
    const split = entityFixture(FinancialAssetStockAdjustment, { date: new Date('2026-01-03T00:00:00Z'), denominator: 1, financialAssetKey: asset, financialAssetStockAdjustmentKey: 1, numerator: 2, splitRatio: 2 });
    const lateBuy = transaction({ financialAssetKey: asset, transactionDate: new Date('2026-01-04T00:00:00Z'), transactionKey: 10 });
    givenHistory({ findRows: [lateBuy], splitRows: [split] });

    const rows = (await listRows({ portfolioId: portfolio.portfolioKey })) as { itemType?: string }[];

    expect(rows.some((row) => row.itemType === 'STOCK_SPLIT')).toBe(false);
  });

});
