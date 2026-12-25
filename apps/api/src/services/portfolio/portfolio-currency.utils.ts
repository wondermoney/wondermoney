import { big, roundDisplay } from '@utils/money';

interface HoldingCurrentMetricsInput {
  assetType: string;
  averageBuyPrice: number;
  /** 1 in the asset's own currency; null or undefined when no rate exists, leaving the holding unvalued. */
  conversionRate?: null | number;
  quantity: number;
  rawCurrentPrice: null | number;
}

interface HoldingUnitAmountLike {
  unit_appuser_amount?: null | number;
  unit_settlement_amount: number;
}

interface SnapshotLike {
  appuserCurrencyTotalValue?: null | number;
  totalValue?: null | number;
}

export function getPreferredSnapshotTotalValue(snapshot: SnapshotLike): number {
  return snapshot.appuserCurrencyTotalValue ?? snapshot.totalValue ?? 0;
}

/** Cash has no market price: a unit is always worth one of its currency. */
export function isCashAssetType(assetType: string): boolean {
  return assetType.toLowerCase() === 'cash';
}

export function resolveHoldingCurrentMetrics({
  assetType,
  averageBuyPrice,
  conversionRate,
  quantity,
  rawCurrentPrice,
}: HoldingCurrentMetricsInput) {
  const effectiveRawPrice = isCashAssetType(assetType) ? 1 : rawCurrentPrice;
  // No rate means no price in the target currency: never an implied rate of 1.
  if (effectiveRawPrice === null || conversionRate == null) {
    return {
      currentPrice: null,
      currentPriceInAssetCurrency: effectiveRawPrice,
      currentValue: null,
      unrealizedGains: null,
      unrealizedGainsPercentage: null,
    };
  }

  const units = big(quantity);
  const convertedPrice = big(effectiveRawPrice).times(big(conversionRate));
  const currentValue = roundDisplay(convertedPrice.times(units));
  const initialInvestment = big(averageBuyPrice).times(units);
  const unrealizedGains = roundDisplay(big(currentValue).minus(initialInvestment));

  return {
    // Not rounded: each client rounds it once, to what it shows (`unitPriceDigits`).
    currentPrice: Number(convertedPrice),
    currentPriceInAssetCurrency: effectiveRawPrice,
    currentValue,
    unrealizedGains,
    unrealizedGainsPercentage: initialInvestment.eq(0) ? null : Number(big(unrealizedGains).times(100).div(initialInvestment)),
  };
}

export function resolveHoldingUnitAmount(holding: HoldingUnitAmountLike): number {
  return holding.unit_appuser_amount ?? holding.unit_settlement_amount;
}

export function roundCurrency(value: number): number {
  // Not `Math.round(value * 100) / 100`, which rounds toward +Infinity for negatives: expenses
  // are stored negative, so income and expenses would round in opposite directions. Delegates
  // to the shared half-even helper.
  return roundDisplay(value);
}
