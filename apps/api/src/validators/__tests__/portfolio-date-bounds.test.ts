import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  confirmPortfolioImportColumnMappingRequestSchema,
  createPortfolioTransactionRequestSchema,
  getPortfoliosMetricsRequestSchema,
  putAssetPriceOverrideRequestSchema,
  updatePortfolioTransactionRequestSchema,
} from '../portfolio';

/*
 * A portfolio's history is one snapshot a day from its first trade, so its trades and manual
 * prices start at 1900-01-01.
 */
describe('portfolio date bounds', () => {
  const trade = { assetSymbol: 'ABC', financialTransactionTypeId: 1, quantity: 1, settlementCurrencyId: 1, unitPrice: 1 };
  const createTrade = (transactionDate: string) => createPortfolioTransactionRequestSchema.safeParse({ body: { ...trade, transactionDate }, params: { portfolioId: 1 } });
  const updateTrade = (transactionDate: string) => updatePortfolioTransactionRequestSchema.safeParse({ body: { transactionDate }, params: { portfolioId: 1, transactionId: 2 } });
  const setPrice = (date: string) => putAssetPriceOverrideRequestSchema.safeParse({ body: { currency: 'EUR', price: 1 }, params: { date, financialAssetKey: 7 } });

  it.each(['0001-01-01', '0100-01-01', '1899-12-31', '1899-12-31T23:59:59.999Z'])('refuses a trade dated %s, created or edited', (date) => {
    for (const result of [createTrade(date), updateTrade(date)]) {
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe('Date cannot be before 1900-01-01');
    }
  });

  it('refuses a trade dated before 1900 as epoch milliseconds too', () => {
    expect(createTrade(String(Date.UTC(1899, 11, 31))).success).toBe(false);
  });

  it.each(['1900-01-01', '1900-01-01T00:00:00.000Z', '2026-03-31'])('accepts a trade dated %s, created or edited', (date) => {
    expect(createTrade(date).success).toBe(true);
    expect(updateTrade(date).success).toBe(true);
  });

  describe('today', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    // [now, the latest day it is anywhere on Earth (UTC+14), the day after it]
    it.each([
      ['2026-12-23T09:59:59.999Z', '2026-12-23', '2026-12-24'],
      ['2026-12-23T10:00:00.000Z', '2026-12-24', '2026-12-25'],
      ['2026-12-23T23:30:00.000Z', '2026-12-24', '2026-12-25'],
      ['2026-12-24T00:30:00.000Z', '2026-12-24', '2026-12-25'],
    ])('at %s accepts %s and refuses %s, created or edited', (now, today, future) => {
      vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
      for (const send of [createTrade, updateTrade]) {
        expect(send(`${today}T12:00:00.000Z`).success).toBe(true);
        const refused = send(`${future}T12:00:00.000Z`);
        expect(refused.success).toBe(false);
        expect(refused.error?.issues[0]?.message).toBe('Date cannot be in the future');
      }
    });
  });

  it('still accepts an edit that leaves the date alone', () => {
    expect(updatePortfolioTransactionRequestSchema.safeParse({ body: { notes: 'kept' }, params: { portfolioId: 1, transactionId: 2 } }).success).toBe(true);
  });

  it.each(['0001-01-01', '0100-01-01', '1899-12-31'])('refuses a manual price for %s', (date) => {
    const result = setPrice(date);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Date cannot be before 1900-01-01');
  });

  it('accepts a manual price from 1900-01-01 to tomorrow', () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    expect(setPrice('1900-01-01').success).toBe(true);
    expect(setPrice(tomorrow).success).toBe(true);
  });

  it('refuses a positions file held as of a day before 1900', () => {
    const confirm = (asOfDate: string) => confirmPortfolioImportColumnMappingRequestSchema.safeParse({ body: { asOfDate, columnMapping: {} }, params: { importSessionId: 1 } });
    expect(confirm('1900-01-01').success).toBe(true);
    expect(confirm('1899-12-31').success).toBe(false);
  });
});

describe('portfolio metrics date', () => {
  it('rejects a nonexistent from day before computing portfolio metrics', () => {
    expect(getPortfoliosMetricsRequestSchema.safeParse({ query: { fromDate: '2026-02-31' } }).error?.issues[0]?.path).toEqual(['query', 'fromDate']);
    expect(getPortfoliosMetricsRequestSchema.parse({ query: { fromDate: '2024-02-29T10:00:00+01:00' } }).query.fromDate).toEqual(new Date('2024-02-29T09:00:00Z'));
  });
});
