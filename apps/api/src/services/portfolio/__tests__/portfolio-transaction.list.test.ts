import { randomUUID } from 'node:crypto';

import { fromZonedTime } from 'date-fns-tz';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetExchange } from '@entity/FinancialAssetExchange';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Portfolio } from '@entity/Portfolio';
import { Tenant } from '@entity/Tenant';
import { getRef } from '@utils/em-helpers';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import portfolioTransactionService, { type PortfolioTransactionListRequest } from '../portfolio-transaction.service';

/*
 * The portfolio transaction lists page with a keyset cursor over (date, key), newest first, so
 * every trade can be reached however many there are. Reads run as a household member, with the
 * tenant filter armed as a request arms it.
 */
describe('portfolio transaction list paging', () => {
  const db = useTestDatabase();

  let household: Household;
  let setup: PortfolioSetup;
  let msft: FinancialAsset;
  let viewer: Appuser;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    msft = setup.em.create(FinancialAsset, { currencyKey: setup.usd, financialAssetTypeKey: setup.asset.financialAssetTypeKey, name: 'Microsoft', symbol: 'MSFT' }, { partial: true });
    await setup.em.flush();
    viewer = setup.appuser;
  });

  function trade(em: typeof setup.em, input: { asset: FinancialAsset; date?: string; owner: Appuser; portfolio: Portfolio; quantity?: number; tenant: Household['tenant']; type?: number; }) {
    return em.create(FinancialTransaction, {
      appuserKey: input.owner,
      financialAssetKey: input.asset,
      financialTransactionTypeKey: getRef(em, FinancialTransactionType, input.type ?? FINANCIAL_TRANSACTION_TYPES.BUY),
      internalTransactionId: `test:${randomUUID()}`,
      portfolioKey: input.portfolio,
      quantity: input.quantity ?? 1,
      settlementAmount: 100,
      settlementCurrencyKey: getRef(em, Currency, household.currency.currencyKey),
      settlementUnitAmount: 100,
      tenantKey: getRef(em, Tenant, input.tenant.tenantKey),
      transactionDate: input.date === undefined ? undefined : new Date(input.date),
    }, { partial: true });
  }

  /** Trades on the household's portfolio, flushed in order (so keys rise with the list). */
  async function trades(rows: readonly { asset?: FinancialAsset; date: string }[]): Promise<void> {
    for (const row of rows) trade(setup.em, { asset: row.asset ?? setup.asset, date: row.date, owner: setup.appuser, portfolio: setup.portfolio, tenant: household.tenant });
    await setup.em.flush();
  }

  /** Reads as `appuser` of `tenantKey`, the way an authed request does. */
  function asMember(appuser: Appuser, tenantKey: number) {
    DI.em = db.em();
    setTenantContext(DI.em, { appuserKey: appuser.appuserKey, tenantKey });
  }

  async function allPages(request: Omit<PortfolioTransactionListRequest, 'cursor'>) {
    const pages = [];
    let cursor: string | undefined;
    do {
      const page = await portfolioTransactionService.listPortfolioTransactions(viewer, { ...request, cursor });
      pages.push(page);
      cursor = page.nextCursor ?? undefined;
    } while (cursor && pages.length < 20);
    return pages;
  }

  const keysOf = (rows: readonly unknown[]) => rows.map((row) => (row as { id?: string; transactionKey?: number }).transactionKey ?? (row as { id: string }).id);

  it('reaches every trade of a portfolio across pages, newest first, with the total on the first page', async () => {
    // Seven trades, three of them at the same instant, so the cursor must break ties by key.
    await trades([
      { date: '2026-01-01T10:00:00Z' },
      { date: '2026-01-02T10:00:00Z' },
      { date: '2026-01-03T10:00:00Z' },
      { date: '2026-01-03T10:00:00Z' },
      { date: '2026-01-03T10:00:00Z' },
      { date: '2026-01-04T10:00:00Z' },
      { date: '2026-01-05T10:00:00Z' },
    ]);
    asMember(viewer, household.tenant.tenantKey);

    const pages = await allPages({ limit: 3, portfolioId: setup.portfolio.portfolioKey });

    expect(pages.map((page) => page.transactions.length)).toEqual([3, 3, 1]);
    expect(pages.map((page) => page.total)).toEqual([7, null, null]);
    expect(pages.at(-1)?.nextCursor).toBeNull();
    const all = await db.em().find(FinancialTransaction, {}, { filters: false, orderBy: { transactionDate: 'DESC', transactionKey: 'DESC' } });
    expect(pages.flatMap((page) => keysOf(page.transactions))).toEqual(all.map((row) => row.transactionKey));
  });

  it('pages the all-portfolios list the same way', async () => {
    await trades(Array.from({ length: 5 }, (_, index) => ({ date: `2026-02-0${index + 1}T10:00:00Z` })));
    asMember(viewer, household.tenant.tenantKey);

    const pages = await allPages({ limit: 2 });

    expect(pages.map((page) => page.transactions.length)).toEqual([2, 2, 1]);
    expect(pages[0]?.total).toBe(5);
    expect(new Set(pages.flatMap((page) => keysOf(page.transactions))).size).toBe(5);
  });

  it('pages dated and legacy undated trades and shows each split once', async () => {
    const together = { asset: setup.asset, owner: setup.appuser, portfolio: setup.portfolio, tenant: household.tenant };
    const dated = trade(setup.em, { ...together, date: '1969-12-30' });
    const first = trade(setup.em, together);
    const second = trade(setup.em, together);
    setup.em.create(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', date: new Date('2026-01-03'), denominator: 1, financialAssetKey: setup.asset, name: `split-${randomUUID()}`, numerator: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);

    const pages = await allPages({ limit: 1, portfolioId: setup.portfolio.portfolioKey });
    const rows = pages.flatMap((page) => page.transactions);

    expect(pages).toHaveLength(3);
    expect(pages[0]?.total).toBe(4);
    expect(keysOf(rows.filter((row) => !('itemType' in row)))).toEqual([dated.transactionKey, second.transactionKey, first.transactionKey]);
    expect(rows.filter((row) => 'itemType' in row)).toHaveLength(1);
    const singlePage = await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 10, portfolioId: setup.portfolio.portfolioKey });
    expect(keysOf(singlePage.transactions)).toEqual(keysOf(rows));
  });

  it('ends an exactly full last page without offering an empty next page', async () => {
    await trades([{ date: '2026-03-01T10:00:00Z' }, { date: '2026-03-02T10:00:00Z' }]);
    asMember(viewer, household.tenant.tenantKey);

    const pages = await allPages({ limit: 2, portfolioId: setup.portfolio.portfolioKey });

    expect(pages.map((page) => page.transactions.length)).toEqual([2]);
    expect(pages[0]?.nextCursor).toBeNull();
  });

  it('keeps older splits on a full final page even when their buys are filtered out', async () => {
    const scoped = { asset: setup.asset, owner: setup.appuser, portfolio: setup.portfolio, tenant: household.tenant };
    trade(setup.em, { ...scoped, date: '2026-01-03T10:00:00Z' });
    const sale = trade(setup.em, { ...scoped, date: '2026-03-03T10:00:00Z', quantity: -1, type: FINANCIAL_TRANSACTION_TYPES.SELL });
    setup.em.create(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', date: new Date('2026-02-01'), denominator: 1, financialAssetKey: setup.asset, name: randomUUID(), numerator: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);

    const page = await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 1, types: ['SELL', 'STOCK_SPLIT'] });

    expect(page).toMatchObject({ nextCursor: null, total: 2, transactions: [{ transactionKey: sale.transactionKey }, { itemType: 'STOCK_SPLIT' }] });
  });

  it('reads a cursor no date can hold as the first page, total included, rather than failing', async () => {
    await trades([{ date: '2026-03-01T10:00:00Z' }, { date: '2026-03-02T10:00:00Z' }]);
    asMember(viewer, household.tenant.tenantKey);

    const page = await portfolioTransactionService.listPortfolioTransactions(viewer, { cursor: '9000000000000000_1', limit: 10, portfolioId: setup.portfolio.portfolioKey });

    expect(page).toMatchObject({ nextCursor: null, total: 2 });
    expect(page.transactions).toHaveLength(2);
  });

  it('filters one portfolio by ticker, in the rows and in the total', async () => {
    await trades([
      { date: '2026-04-01T10:00:00Z' },
      { asset: msft, date: '2026-04-02T10:00:00Z' },
      { date: '2026-04-03T10:00:00Z' },
      { asset: msft, date: '2026-04-04T10:00:00Z' },
      { date: '2026-04-05T10:00:00Z' },
    ]);
    asMember(viewer, household.tenant.tenantKey);

    const pages = await allPages({ limit: 2, portfolioId: setup.portfolio.portfolioKey, tickers: ['AAPL'] });

    expect(pages[0]?.total).toBe(3);
    const rows = pages.flatMap((page) => page.transactions) as { financialAssetKey: { symbol: string } }[];
    expect(rows.map((row) => row.financialAssetKey.symbol)).toEqual(['AAPL', 'AAPL', 'AAPL']);
  });

  it('filters type and portfolio before paging and counts only matching rows', async () => {
    await trades([{ date: '2026-04-01T10:00:00Z' }]);
    const second = setup.em.create(Portfolio, { currencyKey: setup.usd, name: 'Second', portfolioOwnerAppuserKey: setup.appuser, tenantKey: household.tenant }, { partial: true });
    await setup.em.flush();
    trade(setup.em, { asset: msft, date: '2026-04-06', owner: setup.appuser, portfolio: second, tenant: household.tenant });
    trade(setup.em, { asset: msft, date: '2026-04-07', owner: setup.appuser, portfolio: setup.portfolio, tenant: household.tenant, type: FINANCIAL_TRANSACTION_TYPES.DIVIDEND });
    for (const date of ['2026-04-02', '2026-04-03', '2026-04-04']) {
      trade(setup.em, { asset: msft, date, owner: setup.appuser, portfolio: second, tenant: household.tenant, type: FINANCIAL_TRANSACTION_TYPES.DIVIDEND });
    }
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);

    const pages = await allPages({ limit: 2, portfolioIds: [second.portfolioKey], types: ['DIVIDEND'] });

    expect(pages.map((page) => page.transactions.length)).toEqual([2, 1]);
    expect(pages[0]?.total).toBe(3);
    const outsidePath = await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 10, portfolioId: setup.portfolio.portfolioKey, portfolioIds: [second.portfolioKey] });
    expect(outsidePath).toMatchObject({ total: 0, transactions: [] });
    expect(pages.flatMap((page) => page.transactions).map((row) => row.portfolioKey?.portfolioKey)).toEqual([second.portfolioKey, second.portfolioKey, second.portfolioKey]);
  });

  it('filters offer transactions without treating them as split ownership', async () => {
    setup.em.create(FinancialTransactionType, { financialTransactionTypeKey: 6, name: 'OFFER' }, { partial: true });
    await setup.em.flush();
    trade(setup.em, { asset: msft, date: '2026-01-01', owner: setup.appuser, portfolio: setup.portfolio, tenant: household.tenant, type: 6 });
    setup.em.create(FinancialAssetStockAdjustment, { date: new Date('2026-02-01'), denominator: 1, financialAssetKey: msft, name: randomUUID(), numerator: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);
    const page = await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 10, types: ['OFFER', 'STOCK_SPLIT'] });
    expect(page.total).toBe(1);
    expect(page.transactions).toHaveLength(1);
  });

  it('offers every traded asset even when sold, outside the date window or filtered out', async () => {
    setup.asset.financialAssetExchangeKey = setup.em.create(FinancialAssetExchange, { acronym: 'XNAS', name: 'Example Exchange' }, { partial: true });
    await trades([{ date: '2026-04-01' }, { asset: msft, date: '2026-01-01' }]);
    trade(setup.em, { asset: msft, date: '2026-01-02', owner: setup.appuser, portfolio: setup.portfolio, quantity: -1, tenant: household.tenant, type: FINANCIAL_TRANSACTION_TYPES.SELL });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);

    const page = await portfolioTransactionService.listPortfolioTransactions(viewer, { assetIds: [msft.financialAssetKey], fromDate: new Date('2026-04-01'), limit: 1, types: ['BUY'] });

    expect(page.transactions).toEqual([]);
    expect(page.total).toBe(0);
    expect(page.assets?.map((asset) => asset.financialAssetKey).sort()).toEqual([setup.asset.financialAssetKey, msft.financialAssetKey].sort());
    expect(page.assets?.find((asset) => asset.financialAssetKey === setup.asset.financialAssetKey)?.exchange).toBe('XNAS');
  });

  it('takes several tickers at once', async () => {
    await trades([{ date: '2026-04-01T10:00:00Z' }, { asset: msft, date: '2026-04-02T10:00:00Z' }]);
    asMember(viewer, household.tenant.tenantKey);

    const page = await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 10, tickers: ['AAPL', 'MSFT'] });

    expect(page.total).toBe(2);
  });

  it("keeps another household's trades out of both lists, the ticker filter and the total", async () => {
    await trades([{ date: '2026-05-01T10:00:00Z' }, { date: '2026-05-02T10:00:00Z' }]);
    // A second household trading the same (global) asset.
    const other = await seedHousehold(db.em());
    const em = db.em();
    const otherOwner = await em.findOneOrFail(Appuser, { appuserKey: other.appuser.appuserKey }, { filters: false });
    const otherPortfolio = em.create(Portfolio, { currencyKey: getRef(em, Currency, household.currency.currencyKey), name: 'Theirs', portfolioOwnerAppuserKey: otherOwner, tenantKey: getRef(em, Tenant, other.tenant.tenantKey) }, { partial: true });
    await em.flush();
    trade(em, { asset: await em.findOneOrFail(FinancialAsset, { financialAssetKey: setup.asset.financialAssetKey }), date: '2026-05-03T10:00:00Z', owner: otherOwner, portfolio: otherPortfolio, tenant: other.tenant });
    await em.flush();

    asMember(otherOwner, other.tenant.tenantKey);
    const theirsAggregate = await portfolioTransactionService.listPortfolioTransactions(otherOwner, { limit: 10, tickers: ['AAPL'] });
    const oursAsThem = await portfolioTransactionService.listPortfolioTransactions(otherOwner, { limit: 10, portfolioId: setup.portfolio.portfolioKey });
    const oursAsThemByTicker = await portfolioTransactionService.listPortfolioTransactions(otherOwner, { limit: 10, portfolioId: setup.portfolio.portfolioKey, tickers: ['AAPL'] });

    expect(theirsAggregate.total).toBe(1);
    expect(theirsAggregate.assets?.map((asset) => asset.financialAssetKey)).toEqual([setup.asset.financialAssetKey]);
    expect(oursAsThem.assets).toEqual([]);
    expect((theirsAggregate.transactions as { portfolioKey: { portfolioKey: number } }[]).map((row) => row.portfolioKey.portfolioKey)).toEqual([otherPortfolio.portfolioKey]);
    expect(oursAsThem).toMatchObject({ nextCursor: null, total: 0, transactions: [] });
    expect(oursAsThemByTicker).toMatchObject({ nextCursor: null, total: 0, transactions: [] });
    // Their unique symbol cannot enter our unfiltered catalog, split rows or counts.
    trade(em, { asset: await em.findOneOrFail(FinancialAsset, { financialAssetKey: msft.financialAssetKey }), date: '2026-05-04', owner: otherOwner, portfolio: otherPortfolio, tenant: other.tenant });
    em.create(FinancialAssetStockAdjustment, { date: new Date('2026-05-05'), denominator: 1, financialAssetKey: getRef(em, FinancialAsset, msft.financialAssetKey), name: randomUUID(), numerator: 2 }, { partial: true });
    // A corrupt/stale transaction tenant cannot expose another household's portfolio either.
    trade(em, { asset: await em.findOneOrFail(FinancialAsset, { financialAssetKey: msft.financialAssetKey }), date: '2026-05-04', owner: setup.appuser, portfolio: otherPortfolio, tenant: household.tenant });
    await em.flush();
    asMember(viewer, household.tenant.tenantKey);
    const ours = await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 10 });
    expect(ours.total).toBe(2);
    expect(ours.assets?.map((asset) => asset.symbol)).toEqual(['AAPL']);
    const intersected = await portfolioTransactionService.listPortfolioTransactions(viewer, { assetIds: [setup.asset.financialAssetKey], limit: 10, tickers: ['MSFT'] });
    expect(intersected).toMatchObject({ total: 0, transactions: [] });

  });

  it('keeps deleted portfolios and trades out of rows, counts and asset choices', async () => {
    await trades([{ date: '2026-01-01' }]);
    const removed = trade(setup.em, { asset: msft, date: '2026-01-01', owner: setup.appuser, portfolio: setup.portfolio, tenant: household.tenant });
    removed.deletedAt = new Date();
    setup.em.create(FinancialAssetStockAdjustment, { date: new Date('2026-02-01'), denominator: 1, financialAssetKey: msft, name: randomUUID(), numerator: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);
    expect(await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 10 })).toMatchObject({ assets: [{ symbol: 'AAPL' }], total: 1 });
    setup.portfolio.deletedAt = new Date();
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);
    expect(await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 10 })).toMatchObject({ assets: [], total: 0, transactions: [] });
  });

  it('counts split ownership across a large trade interval without hydrating its trades', async () => {
    await trades(Array.from({ length: 1000 }, (_, index) => ({ date: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString() })));
    trade(setup.em, { asset: setup.asset, date: '2026-03-01', owner: setup.appuser, portfolio: setup.portfolio, quantity: -2000, tenant: household.tenant, type: FINANCIAL_TRANSACTION_TYPES.SELL });
    for (const date of ['2026-02-01', '2026-04-01']) setup.em.create(FinancialAssetStockAdjustment, { date: new Date(date), denominator: 1, financialAssetKey: setup.asset, name: randomUUID(), numerator: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);
    const find = vi.spyOn(DI.em, 'find');
    const first = await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 1 });
    const loadedTrades = await Promise.all(find.mock.calls.flatMap(([entity], index) => entity === FinancialTransaction ? [find.mock.results[index]?.value as Promise<FinancialTransaction[]>] : []));
    find.mockRestore();
    expect(first.total).toBe(1002); // 1001 real rows and the first split, before the sale closed it.
    expect(loadedTrades.flat()).toHaveLength(2); // One visible trade and its lookahead.
    expect(first.transactions).toHaveLength(1);
    const second = await portfolioTransactionService.listPortfolioTransactions(viewer, { cursor: first.nextCursor ?? undefined, limit: 1 });
    expect(second.transactions.filter((row) => 'itemType' in row)).toHaveLength(1);
  });

  it('places a midnight split once when equal-time trades span several pages', async () => {
    await trades([{ date: '2026-01-01' }, ...Array.from({ length: 4 }, () => ({ date: '2026-02-01' }))]);
    setup.em.create(FinancialAssetStockAdjustment, { date: new Date('2026-02-01'), denominator: 1, financialAssetKey: setup.asset, name: randomUUID(), numerator: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);
    const pages = await allPages({ limit: 1 });
    expect(pages.flatMap((page) => page.transactions).filter((row) => 'itemType' in row)).toHaveLength(1);
    expect(pages[0]?.transactions[0]).toMatchObject({ itemType: 'STOCK_SPLIT' });
    expect(pages[0]?.total).toBe(6);
  });

  it('loads no ownership history for a later page with no splits in its date window', async () => {
    await trades(Array.from({ length: 60 }, (_, index) => ({ asset: msft, date: new Date(Date.UTC(2025, 0, index + 1)).toISOString() })));
    await trades([{ date: '2026-06-01' }, { date: '2026-06-02' }, { date: '2026-06-04' }, { date: '2026-06-05' }]);
    setup.em.create(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', date: new Date('2026-06-04'), denominator: 1, financialAssetKey: setup.asset, name: `split-${randomUUID()}`, numerator: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);
    const first = await portfolioTransactionService.listPortfolioTransactions(viewer, { limit: 2 });
    const find = vi.spyOn(DI.em, 'find');
    const second = await portfolioTransactionService.listPortfolioTransactions(viewer, { cursor: first.nextCursor ?? undefined, limit: 2 });
    // Observe rows crossing the database boundary, not the shape/order of queries.
    const loadedTrades = await Promise.all(find.mock.calls.flatMap(([entity], index) => entity === FinancialTransaction ? [find.mock.results[index]?.value as Promise<FinancialTransaction[]>] : []));
    find.mockRestore();
    expect(loadedTrades.flat()).toHaveLength(3); // Two visible trades and their lookahead.
    expect(second.transactions).toHaveLength(2);
  });

  it('filters splits by portfolio and asset ID, using history before the displayed date range', async () => {
    await trades([{ date: '2026-01-01' }]);
    setup.em.create(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', date: new Date('2026-06-03'), denominator: 1, financialAssetKey: setup.asset, name: `split-${randomUUID()}`, numerator: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);
    const request = { fromDate: new Date('2026-06-01'), limit: 1, types: ['STOCK_SPLIT'] };
    const page = await portfolioTransactionService.listPortfolioTransactions(viewer, { ...request, assetIds: [msft.financialAssetKey] });
    expect(page).toMatchObject({ total: 0, transactions: [] });
    const ours = await portfolioTransactionService.listPortfolioTransactions(viewer, { ...request, assetIds: [setup.asset.financialAssetKey], portfolioIds: [setup.portfolio.portfolioKey] });
    expect(ours.total).toBe(1);
    expect(ours.transactions).toHaveLength(1);
    const absent = await portfolioTransactionService.listPortfolioTransactions(viewer, { ...request, portfolioIds: [999999] });
    expect(absent).toMatchObject({ total: 0, transactions: [] });
  });

  it('puts a stock split on exactly one page, between the trades it falls between', async () => {
    await trades([
      { date: '2026-06-01T10:00:00Z' },
      { date: '2026-06-02T10:00:00Z' },
      { date: '2026-06-04T10:00:00Z' },
      { date: '2026-06-05T10:00:00Z' },
    ]);
    setup.em.create(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', date: new Date('2026-06-03T00:00:00Z'), denominator: 1, financialAssetKey: setup.asset, name: `split-${randomUUID()}`, numerator: 2, splitRatio: 2 }, { partial: true });
    await setup.em.flush();
    asMember(viewer, household.tenant.tenantKey);

    const pages = await allPages({ limit: 2, portfolioId: setup.portfolio.portfolioKey });

    const timeline = pages.flatMap((page) => page.transactions) as { itemType?: string; transactionDate: Date }[];
    expect(timeline.filter((row) => row.itemType === 'STOCK_SPLIT')).toHaveLength(1);
    expect(timeline.map((row) => row.transactionDate.toISOString().slice(0, 10))).toEqual(['2026-06-05', '2026-06-04', '2026-06-03', '2026-06-02', '2026-06-01']);
    // The split is counted in the first page's total, as the list shows it.
    expect(pages[0]?.total).toBe(5);
  });

  describe('of a range of days', () => {
    /** The days `from` to `to` on the calendar of `timeZone`, as a client sends them. */
    const days = (from: string, to: string, timeZone: string) => ({
      fromDate: fromZonedTime(`${from}T00:00:00.000`, timeZone),
      toDate: fromZonedTime(`${to}T23:59:59.999`, timeZone),
    });
    const listed = async (request: Partial<PortfolioTransactionListRequest>) => {
      asMember(viewer, household.tenant.tenantKey);
      const pages = await allPages({ limit: 2, portfolioId: setup.portfolio.portfolioKey, ...request });
      const rows = pages.flatMap((page) => page.transactions) as { transactionDate: Date }[];
      expect(pages[0]?.total).toBe(rows.length);
      return rows.map((row) => row.transactionDate.toISOString());
    };
    /** Trades dated by day around December, at midnight UTC (imports) and noon UTC (the clients). */
    const DECEMBER = ['2026-12-31T12:00:00.000Z', '2026-12-31T00:00:00.000Z', '2026-12-01T12:00:00.000Z', '2026-12-01T00:00:00.000Z'];
    const AROUND = ['2027-01-01T12:00:00.000Z', '2027-01-01T00:00:00.000Z', ...DECEMBER, '2026-11-30T12:00:00.000Z', '2026-11-30T00:00:00.000Z'];

    it.each(['Pacific/Auckland', 'Pacific/Kiritimati', 'Europe/Madrid', 'UTC', 'America/Sao_Paulo', 'Pacific/Pago_Pago'])('lists the trades of its days, page by page, in %s', async (timeZone) => {
      await trades(AROUND.map((date) => ({ date })));
      expect(await listed({ ...days('2026-12-01', '2026-12-31', timeZone), timeZone })).toEqual(DECEMBER);
      expect(await listed({ fromDate: days('2026-12-31', '2026-12-31', timeZone).fromDate, timeZone })).toEqual([...AROUND.slice(0, 2), ...DECEMBER.slice(0, 2)]);
      expect(await listed({ timeZone, toDate: days('2026-12-01', '2026-12-01', timeZone).toDate })).toEqual([...DECEMBER.slice(2), ...AROUND.slice(-2)]);
    });

    it('compares a trade with a time by its instant', async () => {
      // 23:30 on 30 November and 00:30 on 1 December in Auckland.
      await trades([{ date: '2026-11-30T10:30:00Z' }, { date: '2026-11-30T11:30:00Z' }]);
      const timeZone = 'Pacific/Auckland';
      expect(await listed({ ...days('2026-12-01', '2026-12-31', timeZone), timeZone })).toEqual(['2026-11-30T11:30:00.000Z']);
    });

    it('lists a split on its own day', async () => {
      await trades([{ date: '2026-06-01T12:00:00Z' }]);
      setup.em.create(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', date: new Date('2026-12-01T00:00:00Z'), denominator: 1, financialAssetKey: setup.asset, name: 'split', numerator: 2, splitRatio: 2 }, { partial: true });
      await setup.em.flush();
      const timeZone = 'America/Sao_Paulo';
      expect(await listed({ ...days('2026-12-01', '2026-12-31', timeZone), timeZone })).toEqual(['2026-12-01T00:00:00.000Z']);
      expect(await listed({ ...days('2026-11-01', '2026-11-30', timeZone), timeZone })).toEqual([]);
    });

    it('lists the whole last day when it is sent as a date', async () => {
      await trades(AROUND.map((date) => ({ date })));
      expect(await listed({ fromDate: new Date('2026-12-01'), timeZone: 'UTC', toDate: new Date('2026-12-31') })).toEqual(DECEMBER);
    });

    describe('sent without a time zone', () => {
      it.each([
        { fromDate: new Date('2026-12-01T12:00:00.000Z') },
        { fromDate: new Date('2026-12-01T03:00:00.000Z') },
        { toDate: new Date('2026-12-31T23:59:59.999Z') },
        { toDate: new Date('2026-12-31T05:59:59.999Z') },
        { toDate: new Date('2026-12-31T11:59:59.999Z') },
        // Days start at these ends in Los Angeles and in Karachi.
        { fromDate: new Date('2026-12-01T08:00:00.000Z'), toDate: new Date('2026-12-31T18:59:59.999Z') },
      ])('compares instants when one end is open or the ends disagree: %o', async ({ fromDate, toDate }) => {
        await trades(AROUND.map((date) => ({ date })));
        const inside = (date: string) => (!fromDate || new Date(date) >= fromDate) && (!toDate || new Date(date) <= toDate);
        expect(await listed({ fromDate, toDate })).toEqual(AROUND.filter(inside));
      });

      // The offset a day starts at names the calendar, unless places on either side of the date line share it.
      it.each(['Pacific/Fiji', 'Australia/Sydney', 'Asia/Kolkata', 'Europe/Madrid', 'UTC', 'America/Sao_Paulo', 'America/Los_Angeles'])("reads the days from the range's own ends in %s", async (timeZone) => {
        await trades(AROUND.map((date) => ({ date })));
        expect(await listed(days('2026-12-01', '2026-12-31', timeZone))).toEqual(DECEMBER);
      });

      it('lets one end settle the other across a clock change', async () => {
        await trades(AROUND.map((date) => ({ date })));
        // From UTC+12 in September to UTC+13 in December.
        expect(await listed(days('2026-09-01', '2026-12-31', 'Pacific/Auckland'))).toEqual(AROUND.slice(2));
      });

      it('keeps comparing instants when the ends fit two calendars, or are not whole days', async () => {
        await trades(AROUND.map((date) => ({ date })));
        // Midnight at UTC+13 is midnight at UTC-11 the day before.
        const range = days('2026-12-01', '2026-12-31', 'Pacific/Auckland');
        expect(await listed(range)).toEqual(AROUND.filter((date) => date >= range.fromDate.toISOString() && date <= range.toDate.toISOString()));
        expect(await listed({ fromDate: new Date('2026-12-01T00:00:00Z'), toDate: new Date('2026-12-31T00:00:00Z') })).toEqual(DECEMBER.slice(1));
      });
    });
  });
});
