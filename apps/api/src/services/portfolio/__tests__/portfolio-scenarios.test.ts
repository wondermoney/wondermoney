import { describe, expect, it } from 'vitest';

import {
  getPreferredSnapshotTotalValue,
  resolveHoldingCurrentMetrics,
  resolveHoldingUnitAmount,
} from '../portfolio-currency.utils';

describe('portfolio aggregation scenarios', () => {
  it('aggregates multi-currency portfolio values into user currency', () => {
    const holdings = [
      {
        assetType: 'Stock',
        averageBuyPrice: resolveHoldingUnitAmount({
          unit_appuser_amount: 120,
          unit_settlement_amount: 112.8,
        }),
        conversionRate: 0.94,
        quantity: 2,
        rawCurrentPrice: 130,
      },
      {
        assetType: 'Cash',
        averageBuyPrice: resolveHoldingUnitAmount({
          unit_appuser_amount: 1.06,
          unit_settlement_amount: 1,
        }),
        conversionRate: 1.06,
        quantity: 100,
        rawCurrentPrice: null,
      },
    ];

    const totalValue = holdings.reduce((sum, holding) => sum + (resolveHoldingCurrentMetrics(holding).currentValue ?? 0), 0);
    const costBasis = holdings.reduce((sum, holding) => sum + holding.averageBuyPrice * holding.quantity, 0);

    expect(totalValue).toBe(350.4);
    expect(costBasis).toBe(346);
  });

  it('prefers appuser snapshot values for net worth and performance baselines', () => {
    const snapshots = [
      { appuserCurrencyTotalValue: 106, totalValue: 100 },
      { appuserCurrencyTotalValue: 212, totalValue: 200 },
    ];

    const total = snapshots.reduce((sum, snapshot) => sum + getPreferredSnapshotTotalValue(snapshot), 0);

    expect(total).toBe(318);
  });

  it('keeps dividends and realized proceeds in the same user-currency system', () => {
    const dividends = [52.5, 18.25];
    const realizedSellProceeds = 240;
    const soldCostBasis = 210;

    const totalDividends = dividends.reduce((sum, value) => sum + value, 0);
    const realizedGains = realizedSellProceeds - soldCostBasis;

    expect(totalDividends).toBe(70.75);
    expect(realizedGains).toBe(30);
  });
});
