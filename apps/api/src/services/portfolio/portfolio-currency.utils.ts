import type { Big } from 'big.js';

import { big, DISPLAY_SCALE, roundDisplay, toNumber } from '@utils/money';

/** What a price under 0.1 keeps at least, and what the clients show of one (`unitPriceDigits`). */
const SMALL_PRICE_DIGITS = 4;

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
  const quote = big(effectiveRawPrice);
  const convertedPrice = quote.times(big(conversionRate));
  const currentValue = roundDisplay(convertedPrice.times(units));
  const initialInvestment = big(averageBuyPrice).times(units);
  const unrealizedGains = roundDisplay(big(currentValue).minus(initialInvestment));

  return {
    currentPrice: toNumber(convertedPrice, unitPriceScale(quote, convertedPrice)),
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

/**
 * The decimals a price per unit is given with: as many as the market quotes it in, two at least. A
 * price under 0.1 keeps at least four significant digits, or converting a small quote (5 IDR, or a
 * coin at 0.000012) would leave nothing of it. Past those the product only holds the exchange
 * rate's decimals, which no market quoted. For a price per unit only: values round to cents.
 */
function unitPriceScale(quote: Big, price: Big): number {
  const quotedDecimals = quote.c.length - 1 - quote.e;
  const smallPriceDecimals = price.e < -1 ? SMALL_PRICE_DIGITS - 1 - price.e : 0;
  return Math.max(DISPLAY_SCALE, quotedDecimals, smallPriceDecimals);
}
