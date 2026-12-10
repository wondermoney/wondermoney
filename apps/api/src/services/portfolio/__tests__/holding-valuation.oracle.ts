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

function centsOf(numerator: bigint, denominator: bigint): bigint {
  const magnitude = numerator < 0n ? -numerator : numerator;
  const whole = magnitude * cents / denominator;
  const remainder = magnitude * cents % denominator * 2n;
  const rounded = whole + BigInt(remainder > denominator || (remainder === denominator && whole % 2n !== 0n));
  return numerator < 0n ? -rounded : rounded;
}

const money = (value: bigint): number => Number(value) / Number(cents);
const comparable = (value: null | number): null | number => value === null ? null : Number(value.toPrecision(10));

oracleProperty<Position, Metrics>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'holding metrics'
        ? {
            ...item,
            value: { currentPrice: 1, currentPriceInAssetCurrency: 1.0049, currentValue: 1000, unrealizedGains: 0, unrealizedGainsPercentage: 0 },
          }
        : item),
      history: { constructed: 'a fractional-cent quote on a large stock position' },
      law: FULL_VALUE,
      name: 'values the position using the displayed price per unit',
    },
  ],
  check: (_position, seen, expected) =>
    differs('holding metrics', FULL_VALUE, seen.find((item) => item.checkpoint === 'holding metrics')?.value, expected) ?? pass,
  driver: (position, observe) => {
    try {
      const rate = position.conversionRate;
      const price = position.rawCurrentPrice;
      const metrics = resolveHoldingCurrentMetrics({
        assetType: position.assetType,
        averageBuyPrice: position.averageBuyPrice / UNIT,
        conversionRate: rate == null ? rate : rate / UNIT,
        quantity: position.quantity / UNIT,
        rawCurrentPrice: price === null ? null : price / UNIT,
      });
      // JSON gives both signs of zero the same representation.
      observe('holding metrics', {
        ...metrics,
        currentPrice: metrics.currentPrice === null ? null : metrics.currentPrice + 0,
        currentValue: metrics.currentValue === null ? null : metrics.currentValue + 0,
        unrealizedGains: metrics.unrealizedGains === null ? null : metrics.unrealizedGains + 0,
        unrealizedGainsPercentage: comparable(metrics.unrealizedGainsPercentage),
      });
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
      rawCurrentPrice: fc.option(fc.nat(300 * UNIT)),
    }),
    constructed: [
      { build: () => position(), enters: ['quoted asset'], name: 'a fractional-cent quote on a large stock position' },
      { build: () => position({ assetType: 'cash', conversionRate: 6000, quantity: 10_000 * UNIT, rawCurrentPrice: null }), enters: ['cash'], name: 'a low-value foreign currency is priced before display rounding' },
      { build: () => position({ assetType: 'Cash', conversionRate: 600, quantity: 1000 * UNIT }), enters: ['cash'], name: 'cash retains its value when the displayed unit price rounds to zero' },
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
    states: ['cash', 'quoted asset', 'unvalued'],
  },
  id: 'holding market value uses the unrounded converted quote',
  law: {
    authority: 'Portfolio metrics explained defines market value from the latest price, quantity and currency movement. The cash valuation and missing-rate contracts are in portfolio-currency.utils.test.ts. Displayed money uses the shared half-even rule.',
    limits: 'Nonnegative stock and cash holdings with decimal quantities, quotations, and rates. A zero cost basis has no gain percentage. The display gain uses the displayed position value and its cost basis.',
    statement: 'For every valued holding, multiply the quoted price, conversion rate and quantity before rounding its market value to cents. Price each unit of cash at one in its own currency and leave converted metrics unavailable when a quote or conversion is missing.',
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
      currentPrice: money(centsOf(quotedPrice, priceScale)),
      currentPriceInAssetCurrency: rawPrice / UNIT,
      currentValue: money(value),
      unrealizedGains: money(gain),
      unrealizedGainsPercentage: cost === 0n ? null : comparable(Number(gain * priceScale) / Number(cost)),
    };
  },
  owns: ['src/services/portfolio/portfolio-currency.utils.ts#resolveHoldingCurrentMetrics'],
  reached: ({ assetType, conversionRate, rawCurrentPrice }) => {
    if (conversionRate == null || (assetType === 'Stock' && rawCurrentPrice === null)) return ['unvalued'];
    return [assetType === 'Stock' ? 'quoted asset' : 'cash'];
  },
});
