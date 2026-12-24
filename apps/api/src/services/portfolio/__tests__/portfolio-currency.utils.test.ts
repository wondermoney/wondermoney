import { describe, expect, it } from 'vitest';

import {
  getPreferredSnapshotTotalValue,
  resolveHoldingCurrentMetrics,
  resolveHoldingUnitAmount,
} from '../portfolio-currency.utils';

describe('portfolio currency utils', () => {
  it('prefers appuser snapshot total value when available', () => {
    expect(
      getPreferredSnapshotTotalValue({
        appuserCurrencyTotalValue: 120,
        totalValue: 100,
      }),
    ).toBe(120);
  });

  it('falls back to raw snapshot total value when appuser value is absent', () => {
    expect(
      getPreferredSnapshotTotalValue({
        totalValue: 100,
      }),
    ).toBe(100);
  });

  it('prefers appuser unit amount for holding cost basis when available', () => {
    expect(
      resolveHoldingUnitAmount({
        unit_appuser_amount: 120,
        unit_settlement_amount: 112.8,
      }),
    ).toBe(120);
  });

  it('falls back to settlement unit amount when appuser unit amount is absent', () => {
    expect(
      resolveHoldingUnitAmount({
        unit_settlement_amount: 112.8,
      }),
    ).toBe(112.8);
  });

  it('converts non-cash holding prices to target currency', () => {
    expect(
      resolveHoldingCurrentMetrics({
        assetType: 'Stock',
        averageBuyPrice: 120,
        conversionRate: 0.94,
        quantity: 2,
        rawCurrentPrice: 130,
      }),
    ).toMatchObject({
      currentPrice: 122.2,
      currentPriceInAssetCurrency: 130,
      currentValue: 244.4,
      unrealizedGains: 4.4,
    });
  });

  it('treats cash holdings as one unit of their currency before conversion', () => {
    expect(
      resolveHoldingCurrentMetrics({
        assetType: 'Cash',
        averageBuyPrice: 1,
        conversionRate: 1.06,
        quantity: 100,
        rawCurrentPrice: null,
      }),
    ).toMatchObject({
      currentPrice: 1.06,
      currentValue: 106,
      unrealizedGains: 6,
    });
  });

  it.each([
    { conversionRate: 1, expected: 0.000012, price: 0.000012, what: 'a coin far below a cent' },
    { conversionRate: 0.943217, expected: 0.00001132, price: 0.000012, what: 'a converted coin, to four significant digits' },
    { conversionRate: 0.000061, expected: 0.000305, price: 5, what: 'a small unit of another currency' },
    { conversionRate: 1, expected: 1.234, price: 1.234, what: 'a quote in thousandths' },
    { conversionRate: 0.943217, expected: 1.164, price: 1.234, what: 'a converted quote in thousandths' },
    { conversionRate: 1, expected: 130.25, price: 130.25, what: 'an ordinary quote' },
    { conversionRate: 0.943217, expected: 122.85, price: 130.25, what: 'a converted ordinary quote, without the rate\'s decimals' },
    // As floats, 1.1 * 1.1 is 1.2100000000000002 and 0.07 * 1.1 is 0.07700000000000001.
    { conversionRate: 1.1, expected: 1.21, price: 1.1, what: 'a product floats cannot hold' },
    { conversionRate: 1.1, expected: 0.077, price: 0.07, what: 'a small product floats cannot hold' },
  ])('keeps the decimals the market quotes: $what', ({ conversionRate, expected, price }) => {
    expect(resolveHoldingCurrentMetrics({ assetType: 'Stock', averageBuyPrice: 0, conversionRate, quantity: 1, rawCurrentPrice: price }).currentPrice).toBe(expected);
  });

  it('leaves a holding unvalued when no rate converts its currency, rather than pricing it at 1', () => {
    for (const assetType of ['Stock', 'Cash']) {
      expect(
        resolveHoldingCurrentMetrics({
          assetType,
          averageBuyPrice: 120,
          conversionRate: undefined,
          quantity: 2,
          rawCurrentPrice: 130,
        }),
      ).toMatchObject({ currentPrice: null, currentValue: null, unrealizedGains: null });
    }
  });
});
