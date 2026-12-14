import { randomUUID } from 'node:crypto';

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

  function trade(em: typeof setup.em, input: { asset: FinancialAsset; date: string; owner: Appuser; portfolio: Portfolio; quantity?: number; tenant: Household['tenant']; type?: number; }) {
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
      transactionDate: new Date(input.date),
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

  it('answers an exactly full last page with a cursor, then an empty page with none', async () => {
    await trades([{ date: '2026-03-01T10:00:00Z' }, { date: '2026-03-02T10:00:00Z' }]);
    asMember(viewer, household.tenant.tenantKey);

    const pages = await allPages({ limit: 2, portfolioId: setup.portfolio.portfolioKey });

    expect(pages.map((page) => page.transactions.length)).toEqual([2, 0]);
    expect(pages[1]?.nextCursor).toBeNull();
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
    expect((theirsAggregate.transactions as { portfolioKey: { portfolioKey: number } }[]).map((row) => row.portfolioKey.portfolioKey)).toEqual([otherPortfolio.portfolioKey]);
    expect(oursAsThem).toMatchObject({ nextCursor: null, total: 0, transactions: [] });
    expect(oursAsThemByTicker).toMatchObject({ nextCursor: null, total: 0, transactions: [] });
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
});
