/**
 * This oracle owns what a holding is worth now: the price, value and unrealized gain that
 * `resolveHoldingCurrentMetrics` returns.
 *
 * ```ts
 * const shares = { assetType: 'Stock', averageBuyPrice: 1, conversionRate: 1, quantity: 1000, rawCurrentPrice: 1.0049 }
 * resolveHoldingCurrentMetrics(shares).currentValue // → 1004.9: not 1000 shares at 1.00
 * resolveHoldingCurrentMetrics(shares).unrealizedGainsPercentage // → 0.49
 * resolveHoldingCurrentMetrics({ ...shares, quantity: 2, rawCurrentPrice: 1.0025 }).currentValue // → 2: 2.005 is a tie
 * resolveHoldingCurrentMetrics({ ...shares, conversionRate: 0.943217, rawCurrentPrice: 0.000012 }).currentPrice
 * // → 0.000011318604: a coin keeps every decimal
 * const cash = { ...shares, assetType: 'Cash', rawCurrentPrice: null }
 * resolveHoldingCurrentMetrics({ ...cash, conversionRate: 0.006 }).currentValue // → 6: a unit is worth 1, or 0.006 here
 * resolveHoldingCurrentMetrics({ ...shares, conversionRate: null }).currentValue // → null: no rate, no value
 * ```
 *
 * Rounding the price of one unit first loses 4.90 on a thousand shares, and shows a coin worth less than
 * a cent as worth nothing.
 *
 * The laws:
 *
 * - Round only the total. For every valued holding, the quoted price, conversion rate and quantity are
 *   multiplied before the market value rounds to cents, half to even. A unit of cash is worth one in its
 *   own currency, and a missing quote or rate leaves the converted figures unavailable. "Portfolio
 *   metrics explained" defines the value.
 * - The current price is not rounded. It is the quoted price times the conversion rate. Decision by nip10
 *   (GitHub nip10), 2026-12-24 (#1832): a price keeps the decimals the market quotes.
 *
 * The model multiplies integers. Histories reach ties, prices far below a cent, cash worth less than a
 * cent a unit, and missing quotes and rates.
 *
 * Limits. Nonnegative holdings. The gain is the rounded value less the cost, and a zero cost has no
 * percentage.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { resolveHoldingCurrentMetrics } from '../portfolio-currency.utils';

type Metrics = ReturnType<typeof resolveHoldingCurrentMetrics>;

interface Position {
  assetType: 'Cash' | 'cash' | 'Stock';
  averageBuyPrice: number;
  conversionRate: null | number | undefined;
  quantity: number;
  rawCurrentPrice: null | number;
}

const FULL_VALUE = 'market value uses the full quoted price and conversion rate';
const FULL_PRICE = 'the current price is the quoted price times the conversion rate, not rounded';
const UNIT = 1_000_000;
const units = BigInt(UNIT);
const cents = 100n;

const position = (fields: Partial<Position> = {}): Position => ({
  assetType: 'Stock',
  averageBuyPrice: UNIT,
  conversionRate: UNIT,
  quantity: 1000 * UNIT,
  rawCurrentPrice: 1_004_900,
  ...fields,
});

/** `numerator / denominator` in cents, rounded half to even. */
function centsOf(numerator: bigint, denominator: bigint): bigint {
  const magnitude = numerator < 0n ? -numerator : numerator;
  const whole = magnitude * cents / denominator;
  const remainder = magnitude * cents % denominator * 2n;
  const nearest = whole + BigInt(remainder > denominator || (remainder === denominator && whole % 2n !== 0n));
  return numerator < 0n ? -nearest : nearest;
}

const money = (value: bigint): number => Number(value) / Number(cents);
const comparable = (value: null | number): null | number => value === null ? null : Number(value.toPrecision(10));

oracleProperty<Position, Metrics>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'holding metrics'
        ? {
            ...item,
            value: { currentPriceInAssetCurrency: 1.0049, currentValue: 1000, unrealizedGains: 0, unrealizedGainsPercentage: 0 },
          }
        : item),
      history: { constructed: 'a fractional-cent quote on a large stock position' },
      law: FULL_VALUE,
      name: 'values the position using a price per unit rounded to cents',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'current price' ? { ...item, value: 0 } : item),
      history: { constructed: 'a coin quoted far below a cent' },
      law: FULL_PRICE,
      name: 'rounds the price per unit to cents',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'current price' ? { ...item, value: 1.164 } : item),
      history: { constructed: 'a quote in thousandths converted from another currency' },
      law: FULL_PRICE,
      name: 'rounds the converted price to the decimals of the quote',
    },
  ],
  check: (_position, seen, { currentPrice, ...metrics }) => {
    const at = (checkpoint: string) => seen.find((item) => item.checkpoint === checkpoint)?.value;
    return differs('holding metrics', FULL_VALUE, at('holding metrics'), metrics)
      ?? differs('current price', FULL_PRICE, at('current price'), currentPrice)
      ?? pass;
  },
  driver: (position, observe) => {
    try {
      const rate = position.conversionRate;
      const price = position.rawCurrentPrice;
      const { currentPrice, ...metrics } = resolveHoldingCurrentMetrics({
        assetType: position.assetType,
        averageBuyPrice: position.averageBuyPrice / UNIT,
        conversionRate: rate == null ? rate : rate / UNIT,
        quantity: position.quantity / UNIT,
        rawCurrentPrice: price === null ? null : price / UNIT,
      });
      // JSON gives both signs of zero the same representation.
      observe('holding metrics', {
        ...metrics,
        currentValue: metrics.currentValue === null ? null : metrics.currentValue + 0,
        unrealizedGains: metrics.unrealizedGains === null ? null : metrics.unrealizedGains + 0,
        unrealizedGainsPercentage: comparable(metrics.unrealizedGainsPercentage),
      });
      observe('current price', currentPrice === null ? null : currentPrice + 0);
    } catch (error) {
      observe('holding metrics', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      assetType: fc.constantFrom('Cash', 'Stock', 'cash'),
      averageBuyPrice: fc.nat(300 * UNIT),
      conversionRate: fc.oneof(fc.option(fc.integer({ max: 3 * UNIT, min: 1 })), fc.constant(undefined)),
      quantity: fc.nat(10_000 * UNIT),
      // Quotes of any size, of a coin worth less than a tenth, and in whole cents.
      rawCurrentPrice: fc.option(fc.oneof(
        fc.nat(300 * UNIT),
        fc.nat(UNIT / 10),
        fc.nat(300 * 100).map((quotedCents) => quotedCents * UNIT / 100),
      )),
    }),
    constructed: [
      { build: () => position(), enters: ['quoted asset'], name: 'a fractional-cent quote on a large stock position' },
      { build: () => position({ assetType: 'cash', conversionRate: 6000, quantity: 10_000 * UNIT, rawCurrentPrice: null }), enters: ['cash'], name: 'a low-value foreign currency is priced before display rounding' },
      { build: () => position({ rawCurrentPrice: 12 }), enters: ['quoted asset', 'price under a tenth'], name: 'a coin quoted far below a cent' },
      { build: () => position({ conversionRate: 943_217, rawCurrentPrice: 12 }), enters: ['quoted asset', 'price under a tenth'], name: 'a coin far below a cent converted from another currency' },
      { build: () => position({ conversionRate: 943_217, rawCurrentPrice: 1_234_000 }), enters: ['quoted asset', 'quote finer than cents'], name: 'a quote in thousandths converted from another currency' },
      { build: () => position({ conversionRate: 943_217, rawCurrentPrice: 130_250_000 }), enters: ['quoted asset'], name: 'an ordinary quote converted from another currency' },
      { build: () => position({ conversionRate: 61, rawCurrentPrice: 5 * UNIT }), enters: ['quoted asset', 'price under a tenth'], name: 'a whole quote worth less than a cent in the converted currency' },
      { build: () => position({ conversionRate: 100_000, rawCurrentPrice: UNIT }), enters: ['quoted asset'], name: 'a converted price of exactly a tenth' },
      { build: () => position({ conversionRate: 99_996, rawCurrentPrice: UNIT }), enters: ['quoted asset', 'price under a tenth'], name: 'a converted price just under a tenth' },
      { build: () => position({ conversionRate: 1_145_872, rawCurrentPrice: 268_795_000 }), enters: ['quoted asset', 'quote finer than cents'], name: 'a converted price that rounding to thousandths first would show a cent too high' },
      { build: () => position({ conversionRate: 500_000, rawCurrentPrice: 1_250_000 }), enters: ['quoted asset'], name: 'a converted price halfway between two cents' },
      { build: () => position({ conversionRate: 12_347, rawCurrentPrice: UNIT }), enters: ['quoted asset', 'price under a tenth'], name: 'a converted price of five significant digits' },
      { build: () => position({ rawCurrentPrice: 0 }), enters: ['quoted asset'], name: 'a worthless asset' },
      { build: () => position({ assetType: 'Cash', conversionRate: 600, quantity: 1000 * UNIT }), enters: ['cash'], name: 'cash retains its value when a unit is worth less than a cent' },
      { build: () => position({ conversionRate: 1_000_001, quantity: 2 * UNIT, rawCurrentPrice: 1_005_000 }), enters: ['quoted asset'], name: 'conversion can move a unit quote across a halfway cent' },
      { build: () => position({ averageBuyPrice: 0 }), enters: ['quoted asset'], name: 'a zero cost basis has no gain percentage' },
      { build: () => position({ quantity: 2 * UNIT, rawCurrentPrice: 1_002_500 }), enters: ['quoted asset'], name: 'the total value lands on an exact halfway cent' },
      { build: () => position({ quantity: 2 * UNIT, rawCurrentPrice: 1_007_500 }), enters: ['quoted asset'], name: 'a halfway cent rounds toward the next even cent' },
      { build: () => position({ conversionRate: undefined }), enters: ['unvalued'], name: 'a quoted holding has no conversion rate' },
      { build: () => position({ assetType: 'Cash', conversionRate: null }), enters: ['unvalued'], name: 'a foreign cash holding has no conversion rate' },
      { build: () => position({ rawCurrentPrice: null }), enters: ['unvalued'], name: 'a stock has no price quote' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['cash', 'price under a tenth', 'quote finer than cents', 'quoted asset', 'unvalued'],
  },
  id: 'holding market value uses the unrounded converted quote',
  law: {
    authority: 'Portfolio metrics explained defines market value from the latest price, quantity and currency movement. The cash valuation and missing-rate contracts are in portfolio-currency.utils.test.ts. Displayed money uses the shared half-even rule. Decision by nip10 (GitHub nip10), 2026-12-24 (#1832): a holding\'s current price keeps the decimals the market quotes, and the converted price is not rounded.',
    limits: 'Nonnegative stock and cash holdings with decimal quantities, quotations, and rates. A zero cost basis has no gain percentage. The display gain uses the displayed position value and its cost basis.',
    statement: 'For every valued holding, multiply the quoted price, conversion rate and quantity before rounding its market value to cents. Price each unit of cash at one in its own currency and leave converted metrics unavailable when a quote or conversion is missing. The current price is the quoted price times the conversion rate, not rounded.',
  },
  model: ({ assetType, averageBuyPrice, conversionRate, quantity, rawCurrentPrice }) => {
    const rawPrice = assetType === 'Stock' ? rawCurrentPrice : UNIT;
    const currentPriceInAssetCurrency = rawPrice === null ? null : rawPrice / UNIT;
    if (rawPrice === null || conversionRate == null) {
      return { currentPrice: null, currentPriceInAssetCurrency, currentValue: null, unrealizedGains: null, unrealizedGainsPercentage: null };
    }

    const quotedPrice = BigInt(rawPrice) * BigInt(conversionRate);
    const priceScale = units ** 2n;
    const positionScale = units ** 3n;
    const value = centsOf(quotedPrice * BigInt(quantity), positionScale);
    const cost = BigInt(quantity) * BigInt(averageBuyPrice);
    const gain = centsOf(value * (priceScale / cents) - cost, priceScale);
    return {
      currentPrice: Number(`${quotedPrice}e-12`),
      currentPriceInAssetCurrency: rawPrice / UNIT,
      currentValue: money(value),
      unrealizedGains: money(gain),
      unrealizedGainsPercentage: cost === 0n ? null : comparable(Number(gain * priceScale) / Number(cost)),
    };
  },
  owns: ['src/services/portfolio/portfolio-currency.utils.ts#resolveHoldingCurrentMetrics'],
  reached: ({ assetType, conversionRate, rawCurrentPrice }) => {
    if (conversionRate == null || (assetType === 'Stock' && rawCurrentPrice === null)) return ['unvalued'];
    const rawPrice = assetType === 'Stock' ? rawCurrentPrice ?? 0 : UNIT;
    const states = [assetType === 'Stock' ? 'quoted asset' : 'cash'];
    if (rawPrice * conversionRate > 0 && rawPrice * conversionRate * 10 < UNIT ** 2) states.push('price under a tenth');
    else if (rawPrice % (UNIT / 100) !== 0) states.push('quote finer than cents');
    return states;
  },
});
