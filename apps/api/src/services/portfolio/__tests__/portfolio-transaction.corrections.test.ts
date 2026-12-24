import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import type { Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES as TYPES } from '@app/constants/financial-transaction-types';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import type { Enqueue } from '@service/queue/enqueue';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('../portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('../asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import portfolioTransactionService from '../portfolio-transaction.service';

type CreateParams = Parameters<typeof portfolioTransactionService.createPortfolioTransaction>[1];
type UpdateParams = Parameters<typeof portfolioTransactionService.updatePortfolioTransaction>[3];

const at = (day: string) => new Date(`${day}T12:00:00.000Z`);
const enqueue: Enqueue = { send: () => Promise.resolve(null), sendAfter: () => Promise.resolve(null) };
const REFUSED = 'Sell quantity exceeds available holdings for this portfolio';

describe('correcting the trades of a portfolio', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
  });

  const trade = async (type: number, day: string, quantity: number, extra: Partial<CreateParams> = {}) =>
    (await portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      assetSymbol: setup.asset.symbol,
      financialAsset: setup.asset,
      financialTransactionTypeId: type,
      portfolioId: setup.portfolio.portfolioKey,
      quantity,
      settlementCurrencyId: setup.usd.currencyKey,
      skipMaintenance: true,
      tenantId: household.tenant.tenantKey,
      transactionDate: at(day),
      unitPrice: 100,
      ...extra,
    }, setup.em)).transactionKey;

  const edit = (transactionKey: number, params: UpdateParams) =>
    portfolioTransactionService.updatePortfolioTransaction(setup.appuser, setup.portfolio.portfolioKey, transactionKey, params, { enqueue }, household.tenant.tenantKey);
  const remove = (transactionKey: number) =>
    portfolioTransactionService.deletePortfolioTransaction(setup.appuser, setup.portfolio.portfolioKey, transactionKey, household.tenant.tenantKey);
  const read = (transactionKey: number) => db.em().findOneOrFail(FinancialTransaction, { transactionKey }, { filters: false, populate: ['feeCurrencyKey', 'originalCurrencyKey'] });

  describe('of an oversold position', () => {
    let buy: number;
    let firstSell: number;
    let secondSell: number;
    let dividend: number;

    /** 10 bought and 8 sold; a 1:5 reverse split found later leaves 2 to sell, so 6 are oversold. */
    beforeEach(async () => {
      buy = await trade(TYPES.BUY, '2026-01-05', 10);
      firstSell = await trade(TYPES.SELL, '2026-03-02', 4);
      secondSell = await trade(TYPES.SELL, '2026-03-16', 4);
      dividend = await trade(TYPES.DIVIDEND, '2026-04-01', 1);
      const { em } = setup;
      em.create(FinancialAssetStockAdjustment, {
        adjustmentType: 'SPLIT', date: new Date('2026-02-02T00:00:00Z'), denominator: 5, financialAssetKey: setup.asset, name: 'split', numerator: 1, splitRatio: 0.2,
      }, { partial: true });
      await em.flush();
    });

    it('lets a sale or a dividend be deleted', async () => {
      await remove(dividend);
      await remove(firstSell);
      expect((await read(dividend)).deletedAt).toBeTruthy();
      expect((await read(firstSell)).deletedAt).toBeTruthy();
    });

    it('lets an edit through that leaves it as oversold as it was, or less', async () => {
      await edit(firstSell, { notes: 'checked' });
      await edit(firstSell, { quantity: 1 });
      await edit(secondSell, { transactionDate: at('2026-03-20') });
      await edit(buy, { quantity: 20 });
      expect(await read(firstSell)).toMatchObject({ notes: 'checked', quantity: -1 });
      expect((await read(secondSell)).transactionDate).toEqual(at('2026-03-20'));
    });

    it('refuses a change that makes it more oversold', async () => {
      await expect(remove(buy)).rejects.toThrow(REFUSED);
      await expect(edit(buy, { quantity: 5 })).rejects.toThrow(REFUSED);
      await expect(edit(secondSell, { quantity: 5 })).rejects.toThrow(REFUSED);
      await expect(trade(TYPES.SELL, '2026-05-04', 1)).rejects.toThrow(REFUSED);
      expect((await read(buy)).quantity).toBe(10);
      expect((await read(secondSell)).quantity).toBe(-4);
    });

    it('refuses a change that makes it more oversold at an earlier date only', async () => {
      // The total stays 6 oversold; from 1 to 15 March it would be 2 more than it was.
      await expect(edit(secondSell, { transactionDate: at('2026-03-01') })).rejects.toThrow(REFUSED);
    });

    it('lets what was bought afterwards be sold, and no more', async () => {
      await trade(TYPES.BUY, '2026-05-01', 3);
      await trade(TYPES.SELL, '2026-05-04', 3);
      await expect(trade(TYPES.SELL, '2026-05-05', 1)).rejects.toThrow(REFUSED);
    });

    it('does not hold up the trades of another asset', async () => {
      const em = setup.em;
      const other = em.create(FinancialAsset, { currencyKey: setup.usd, financialAssetTypeKey: setup.asset.financialAssetTypeKey, name: 'Other', symbol: 'OTHR' }, { partial: true });
      await em.flush();
      const extra = { assetSymbol: other.symbol, financialAsset: other };
      await trade(TYPES.BUY, '2026-01-05', 5, extra);
      const sell = await trade(TYPES.SELL, '2026-03-02', 5, extra);
      await edit(sell, { quantity: 2 });
      await remove(sell);
      await expect(trade(TYPES.SELL, '2026-03-02', 6, extra)).rejects.toThrow(REFUSED);
    });
  });

  it('still refuses the change that would first oversell a position', async () => {
    const buy = await trade(TYPES.BUY, '2026-01-05', 10);
    await trade(TYPES.SELL, '2026-03-02', 8);
    await expect(remove(buy)).rejects.toThrow(REFUSED);
    await expect(edit(buy, { transactionDate: at('2026-03-03') })).rejects.toThrow(REFUSED);
    await expect(trade(TYPES.SELL, '2026-03-03', 3)).rejects.toThrow(REFUSED);
  });

  describe('keeping the amounts of an edited trade in step', () => {
    const inEuros = () => ({ originalCurrencyId: household.currency.currencyKey, originalUnitPrice: 100, unitPrice: 90 });

    it('recomputes the original-currency total when the quantity changes', async () => {
      const key = await trade(TYPES.BUY, '2026-01-05', 10, inEuros());
      await edit(key, { quantity: 20 });
      expect(await read(key)).toMatchObject({ originalAmount: 2000, originalUnitAmount: 100, quantity: 20, settlementAmount: 1800 });
    });

    it('turns the original-currency total round with the side of the trade', async () => {
      await trade(TYPES.BUY, '2026-01-01', 10);
      const key = await trade(TYPES.BUY, '2026-01-05', 10, inEuros());
      await edit(key, { financialTransactionTypeId: TYPES.SELL });
      expect(await read(key)).toMatchObject({ originalAmount: -1000, quantity: -10, settlementAmount: -900 });
    });

    it('takes the original price the request states', async () => {
      const key = await trade(TYPES.BUY, '2026-01-05', 10, inEuros());
      await edit(key, { originalUnitPrice: 50, quantity: 4 });
      expect(await read(key)).toMatchObject({ originalAmount: 200, settlementExchangeRate: 1.8 });
    });

    it('drops the whole original side, or the whole fee, when either part is cleared', async () => {
      const key = await trade(TYPES.BUY, '2026-01-05', 10, { ...inEuros(), feeAmount: 2 });
      await edit(key, { feeAmount: null, originalUnitPrice: null });
      const row = await read(key);
      expect(row.originalAmount ?? null).toBeNull();
      expect(row.originalCurrencyKey ?? null).toBeNull();
      expect(row.settlementExchangeRate ?? null).toBeNull();
      expect(row.feeAmount ?? null).toBeNull();
      expect(row.feeCurrencyKey ?? null).toBeNull();
    });
  });
});
