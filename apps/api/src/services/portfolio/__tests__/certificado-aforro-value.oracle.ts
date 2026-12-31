/**
 * This oracle owns what a savings certificate is worth after each completed quarter: the balances and
 * interest that `computeCertificateLotValue` returns.
 *
 * ```ts
 * const quarter = (n) => new Date(2024, 3 * n, 1)
 * const lot = { logger: console, maturityDate: quarter(60), premiumBrackets: [], principal: 1000,
 *   ratePeriods: [{ baseRateBps: 300, effectiveMonth: quarter(0) }], subscriptionDate: quarter(0), taxExempt: false }
 * computeCertificateLotValue({ ...lot, asOfDate: quarter(1) }).accruedValue // → 1005.4: 7.50 less 28% tax
 * computeCertificateLotValue({ ...lot, asOfDate: quarter(4) }).accruedValue // → 1021.78: 1021.7756 without quotes
 * const tinyRates = [{ baseRateBps: 0.2, effectiveMonth: quarter(0) }, { baseRateBps: 0.6, effectiveMonth: quarter(1) }]
 * const tiny = { ...lot, principal: 100000, ratePeriods: tinyRates, taxExempt: true }
 * computeCertificateLotValue({ ...tiny, asOfDate: quarter(1) }).accruedValue // → 100000: 1.000005 ties to the even 1.00000
 * computeCertificateLotValue({ ...tiny, asOfDate: quarter(2) }).accruedValue // → 100002: and 1.000015 to 1.00002
 * ```
 *
 * Savings certificates use the published EUR redemption value per one-euro unit. Each completed
 * quarter capitalizes net interest at five decimal places per unit, and the next quarter starts
 * from that value. IGCP publishes redemption quotes, and WonderMoney applies its exact-money
 * midpoint rule. The model calculates in integer hundred-thousandths per unit.
 *
 * The laws:
 *
 * - Quote precision. For every valid lot in this scenario, each quarter's credit is the change in the
 *   unit quote, rounded once to five decimals, half to even, times the number of units. Only net credits
 *   compound, and the quarters add up to the totals. Decision by nip10 (GitHub nip10), 2026-12-09: match
 *   the per-unit valuation that IGCP publishes.
 * - Same as IGCP. For every Series F cohort in this scenario, the valuation is the number of units times
 *   the IGCP published redemption quote, in its tables for November and December 2024.
 *
 * Limits. Euro lots in one-euro units, with a known rate for every completed quarter. Gross and net are
 * projections, not a tax record.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { computeCertificateLotValue } from '../certificado-aforro-calculation.service';

interface History { principal: number; rates: number[]; taxExempt: boolean }
interface Interest { balance: number; grossInterest: number; netInterest: number }
type Valuation = Interest & { quarters: Interest[] };

const EXACT_QUOTE = 'savings certificates capitalize at the per-unit quote precision';
const SAME_AS_IGCP = 'Series F holdings match published redemption quotes';
const QUOTE_SCALE = 100_000n;
const RATE_FACTOR = 4_000_000_000n;

function quotedBalance(openingQuote: bigint, rateTenths: number, retained: number): bigint {
  return roundedQuotient(openingQuote * (RATE_FACTOR + BigInt(rateTenths * retained)), RATE_FACTOR);
}

function roundedQuotient(numerator: bigint, denominator: bigint): bigint {
  const whole = numerator / denominator;
  const twiceRemainder = (numerator % denominator) * 2n;
  return whole + BigInt(twiceRemainder > denominator || (twiceRemainder === denominator && whole % 2n !== 0n));
}

const at = (quarter: number) => new Date(2024, 3 * quarter, 1);

oracleProperty<History, Valuation>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { ...Object(o.value), balance: 1021.775590706 } })),
      history: { constructed: 'a year of capitalized interest' },
      law: EXACT_QUOTE,
      name: 'unrounded interest changes the valuation',
    },
  ],
  check: (_h, observations, expected) => differs('valuation', EXACT_QUOTE, observations.find((o) => o.checkpoint === 'valuation')?.value, expected) ?? pass,
  driver: (h, observe) => {
    try {
      const result = computeCertificateLotValue({
        asOfDate: at(h.rates.length),
        logger: { warn: () => undefined },
        maturityDate: at(60),
        premiumBrackets: [],
        principal: h.principal,
        ratePeriods: h.rates.map((rate, index) => ({ baseRateBps: rate / 10, effectiveMonth: at(index) })),
        subscriptionDate: at(0),
        taxExempt: h.taxExempt,
      });
      observe('valuation', {
        balance: result.accruedValue,
        grossInterest: result.grossInterest,
        netInterest: result.netInterest,
        quarters: result.quarters.map(({ balance, grossInterest, netInterest }) => ({ balance, grossInterest, netInterest })),
      });
    } catch (error) {
      observe('valuation', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      principal: fc.integer({ max: 250_000, min: 100 }),
      rates: fc.array(fc.integer({ max: 3500, min: 0 }), { maxLength: 12, minLength: 1 }),
      taxExempt: fc.boolean(),
    }),
    constructed: [
      { build: () => ({ principal: 1000, rates: [3000, 3000, 3000, 3000], taxExempt: false }), enters: ['taxable'], name: 'a year of capitalized interest' },
      { build: (h) => ({ ...h, rates: [2, 6], taxExempt: true }), enters: ['tax-exempt', 'midpoint'], name: 'exact unit quote ties round to even' },
      { build: (h) => ({ ...h, rates: [0, 0] }), enters: ['no earnings'], name: 'no earnings at a zero rate' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['taxable', 'tax-exempt', 'midpoint', 'no earnings'],
  },
  id: 'savings certificates capitalize at the per-unit quote precision',
  law: {
    authority: 'Decision by nip10 (GitHub nip10), 2026-12-09: match the IGCP published per-unit valuation. IGCP Series F redemption tables show unit quotes to five decimals. utils/money.ts supplies half-even midpoint rounding.',
    limits: 'Accruing euro-denominated lots with a known rate for every completed quarter and one-euro units. Gross and net are projections of credits before and after the withholding setting, not a tax record.',
    statement: 'For every valid lot in this scenario, each quarter computes its gross and net interest from the opening unit quote. The credit is the change in the unit quote rounded once to five decimals, half to even, multiplied by the number of units. Only net credits compound. The per-quarter and total values reconcile.',
  },
  model: (h) => {
    const cash = (units: bigint) => Number(units * BigInt(h.principal)) / Number(QUOTE_SCALE);
    const retained = h.taxExempt ? 10_000 : 7200;
    let quote = QUOTE_SCALE;
    let gross = 0n;
    const quarters = h.rates.map((rate) => {
      const next = quotedBalance(quote, rate, retained);
      const grossCredit = quotedBalance(quote, rate, 10_000) - quote;
      const netCredit = next - quote;
      quote = next;
      gross += grossCredit;
      return { balance: cash(quote), grossInterest: cash(grossCredit), netInterest: cash(netCredit) };
    });
    return { balance: cash(quote), grossInterest: cash(gross), netInterest: cash(quote - QUOTE_SCALE), quarters };
  },
  owns: ['src/services/portfolio/certificado-aforro-calculation.service.ts#capitalizeCertificateQuarter'],
  reached: (h) => [
    h.taxExempt ? 'tax-exempt' : 'taxable',
    ...(h.taxExempt && h.rates[0] === 2 ? ['midpoint'] : []),
    ...(h.rates.every((rate) => rate === 0) ? ['no earnings'] : []),
  ],
});

interface PublishedQuote {
  issuedMonth: number;
  issuedYear: number;
  quote: number;
  valuationMonth: number;
}

const publishedQuotes: PublishedQuote[] = [
  // IGCP Series F per-unit redemption tables for November and December 2024.
  { firstMonth: 5, issuedYear: 2023, valuationMonth: 10, values: [102316, 102316, 102316, 101812, 101812, 101812, 101356] },
  { firstMonth: 0, issuedYear: 2024, valuationMonth: 10, values: [101356, 101356, 100902, 100902, 100902, 100450, 100450, 100450] },
  { firstMonth: 5, issuedYear: 2023, valuationMonth: 11, values: [102822, 102316, 102316, 102316, 101812, 101812, 101812] },
  { firstMonth: 0, issuedYear: 2024, valuationMonth: 11, values: [101356, 101356, 101356, 100902, 100902, 100902, 100450, 100450, 100450] },
].flatMap(({ firstMonth, issuedYear, valuationMonth, values }) =>
  values.map((quote, index) => ({ issuedMonth: firstMonth + index, issuedYear, quote, valuationMonth })),
);

oracleProperty<PublishedQuote[], number[]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => Array.isArray(o.value) ? { ...o, value: o.value.map((value, i) => i === 0 ? 10_282.26 : value) } : o),
      history: { constructed: 'June 2023 on the December 2024 table' },
      law: SAME_AS_IGCP,
      name: 'current unrounded December value',
    },
  ],
  check: (_h, observations, expected) => differs('IGCP values', SAME_AS_IGCP, observations.find((o) => o.checkpoint === 'IGCP values')?.value, expected) ?? pass,
  driver: (history, observe) => {
    const results = history.map((row) => computeCertificateLotValue({
      asOfDate: new Date(2024, row.valuationMonth + 1, 0),
      logger: { warn: () => undefined },
      maturityDate: new Date(row.issuedYear + 15, row.issuedMonth, 10),
      premiumBrackets: [{ premiumBps: 25, yearFrom: 2, yearTo: 5 }],
      principal: 10_000,
      ratePeriods: [{ baseRateBps: 250, effectiveMonth: new Date(2023, 5, 1) }],
      subscriptionDate: new Date(row.issuedYear, row.issuedMonth, 10),
      taxExempt: false,
    }).accruedValue);
    observe('IGCP values', results);
  },
  histories: {
    arbitrary: fc.array(fc.constantFrom(...publishedQuotes), { maxLength: 3, minLength: 1 }),
    constructed: publishedQuotes.map((sample) => ({
      build: () => [sample],
      enters: sample.quote === 102822 ? ['six quarters'] : [],
      name: sample.quote === 102822
        ? 'June 2023 on the December 2024 table'
        : `issued ${sample.issuedYear}/${sample.issuedMonth + 1} on the 2024/${sample.valuationMonth + 1} table`,
    })),
    fixedSeeds: [1, 2, 3],
    runs: 10,
    states: ['six quarters'],
  },
  id: 'Series F holdings match published redemption quotes',
  law: {
    authority: 'IGCP Series F per-unit redemption tables for November 2024 (Reembolso_Tabela_F_NOVEMBRO_2024.pdf) and December 2024 (Tabela_F.pdf) and the existing Series F rate and premium reference data.',
    limits: 'The published Series F cohorts with at least one completed quarter in those two tables. Each valuation measures 10,000 EUR subscribed units after the quarter due in the table month.',
    statement: 'For every Series F cohort in this scenario, the valuation is the number of units times the IGCP published redemption quote, after capitalization on the table month.',
  },
  model: (history) => history.map(({ quote }) => quote / 10),
  owns: ['src/services/portfolio/certificado-aforro-calculation.service.ts#capitalizeCertificateQuarter'],
  reached: (history) => history.some((row) => row.quote === 102822) ? ['six quarters'] : [],
});
