import { describe, expect, it } from 'vitest';

import { getPortfoliosTransactionRequestSchema, getPortfolioTransactionRequestSchema } from '../portfolio';

describe('portfolio transaction list filters', () => {
  it('accepts asset and portfolio IDs and all activity types, including offers and splits', () => {
    const result = getPortfoliosTransactionRequestSchema.parse({ query: { assetId: ['7,8', '9'], portfolio: '3,4', type: 'BUY,OFFER,STOCK_SPLIT' } });
    expect(result.query).toMatchObject({ assetId: [7, 8, 9], portfolio: [3, 4], type: ['BUY', 'OFFER', 'STOCK_SPLIT'] });
  });

  it('accepts a legacy undated page cursor on both list endpoints', () => {
    const query = { cursor: 'undated_14' };
    expect(getPortfoliosTransactionRequestSchema.parse({ query }).query.cursor).toBe(query.cursor);
    expect(getPortfolioTransactionRequestSchema.parse({ params: { portfolioId: '3' }, query }).query.cursor).toBe(query.cursor);
  });

  it('rejects reversed date ranges on both activity routes', () => {
    const query = { fromDate: '2026-03-01T10:00:00.500Z', toDate: '2026-03-01T10:00:00Z' };
    expect(getPortfoliosTransactionRequestSchema.safeParse({ query }).success).toBe(false);
    expect(getPortfolioTransactionRequestSchema.safeParse({ params: { portfolioId: '3' }, query }).success).toBe(false);
  });

  it.each([{ assetId: '0' }, { assetId: '1,bad' }, { portfolio: '-1' }, { type: 'UNKNOWN' }, { assetId: Array(51).fill('1') }])('refuses invalid filters %j', (query) => {
    expect(getPortfolioTransactionRequestSchema.safeParse({ params: { portfolioId: '3' }, query }).success).toBe(false);
  });
});
