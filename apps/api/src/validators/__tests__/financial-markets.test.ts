import { describe, expect, it } from 'vitest';

import { getHistoricalPriceRequestSchema } from '@validators/financial-markets';

describe('market history date range', () => {
  const parse = (query: { from?: string; to?: string }) => getHistoricalPriceRequestSchema.safeParse({ params: { ticker: 'AAPL.US' }, query });

  it('accepts a leap day and rejects nonexistent days at either end of the range', () => {
    expect(parse({ from: '2024-02-29', to: '2024-03-01' }).success).toBe(true);
    expect(parse({ from: '2026-02-29' }).success).toBe(false);
    expect(parse({ to: '2026-04-31' }).success).toBe(false);
  });
});
