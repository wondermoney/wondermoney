import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parsePortfolioTaxReview, type PortfolioTaxSale } from '@wondermoney/shared/portfolio-tax-review';
import { draftPortfolioSale, isOutsideReportYear, reviewedPortfolioOperations } from './portfolioTaxReview';
import { computeInvestmentTax } from './investmentTax';

const sale: PortfolioTaxSale = {
  transactionKey: 1, portfolioKey: 2, symbol: 'TEST', portfolioName: 'Investments',
  date: '2026-03-10', holdingPeriodStart: '2024-03-09', quantity: 1,
  costBasis: 400, proceeds: 595, currencyCode: 'EUR', feeConversionIncomplete: false,
};

it('keeps accounting figures as a draft and requires explicit lot review and asset classification', () => {
  const draft = draftPortfolioSale(sale, 'EUR', '1');
  expect(draft.acquisition).toBe('400');
  expect(draft.realisation).toBe('595');
  expect(draft.acquiredOn).toBe(''); // oldest lot is not every lot
  expect(reviewedPortfolioOperations([draft])).toBeNull();
});

it('does not prefill money when EUR conversion or fees need reconciliation', () => {
  for (const [source, currency] of [[sale, 'USD'], [{ ...sale, currencyCode: 'USD' }, 'EUR'], [{ ...sale, feeConversionIncomplete: true }, 'EUR']] as const) {
    const draft = draftPortfolioSale(source, currency, '1');
    expect(draft.acquisition).toBe('');
    expect(draft.realisation).toBe('');
  }
});

it('preserves fees already netted in proceeds, uses calendar holding periods and supports losses', () => {
  const draft = { ...draftPortfolioSale(sale, 'EUR', '1'), asset: 'shares' as const,
    acquiredOn: '2024-03-10', confirmed: true };
  const operations = reviewedPortfolioOperations([draft]);
  expect(operations).toEqual([{ asset: 'shares', days: 730, acquisition: 400, realisation: 595,
    expenses: 0, acquiredOn: '2024-03-10', soldOn: '2026-03-10' }]);
  const result = computeInvestmentTax({ year: 2026, operations: operations!, priorLosses: 0, otherIncome: 0, joint: false, broker: 'portugal' });
  expect(result.ok && result.result.net).toBe(195);
  expect(result.ok && result.result.excluded).toBe(0);
  const loss = reviewedPortfolioOperations([{ ...draft, realisation: '300' }]);
  const lossResult = computeInvestmentTax({ year: 2026, operations: loss!, priorLosses: 0, otherIncome: 0, joint: false, broker: 'portugal' });
  expect(lossResult.ok && lossResult.result.loss).toBe(100);
});

it('blocks missing, nonfinite and negative amounts, invalid dates and the wrong tax year', () => {
  const draft = { ...draftPortfolioSale(sale, 'EUR', '1'), asset: 'etf' as const, acquiredOn: '2024-03-09', confirmed: true };
  for (const patch of [{ acquisition: '' }, { acquisition: 'Infinity' }, { expenses: '-1' },
    { acquiredOn: '2026-03-11' }, { acquiredOn: '2024-02-30' }, { soldOn: '2025-03-10' }, { confirmed: false }]) {
    expect(reviewedPortfolioOperations([{ ...draft, ...patch }])).toBeNull();
  }
});

const file = (year: number, sales: PortfolioTaxSale[]) => JSON.stringify({
  format: 'wondermoney-portfolio-tax-review', version: 1, year, reportCurrency: 'EUR', sales,
});

it('reads a report of 2026 or 2027 with its year, and refuses one that mixes years', () => {
  const next = { ...sale, transactionKey: 2, date: '2027-01-01' };
  expect(parsePortfolioTaxReview(file(2026, [{ ...sale, date: '2026-12-31' }])).year).toBe(2026);
  expect(parsePortfolioTaxReview(file(2027, [next])).year).toBe(2027);
  for (const bad of [file(2026, [sale, next]), file(2027, [sale, next]), file(2025, [{ ...sale, date: '2025-03-10' }]), '{']) {
    expect(() => parsePortfolioTaxReview(bad)).toThrow();
  }
});

it('estimates the 2027 file the web app writes', () => {
  // The web app's portfolio-tax-review.test.ts checks that it writes this exact file.
  const fixture = new URL('../../../../../packages/shared/tests/fixtures/portfolio-tax-review-2027.json', import.meta.url);
  const report = parsePortfolioTaxReview(readFileSync(fixture, 'utf8'));
  expect(report.year).toBe(2027);
  const [eur, usd] = report.sales.map((row, index) => draftPortfolioSale(row, report.reportCurrency, String(index)));
  // The dollar sale with a missing fee never prefills an amount.
  expect([usd.acquisition, usd.realisation]).toEqual(['', '']);
  const operations = reviewedPortfolioOperations([{ ...eur, asset: 'etf', acquiredOn: '2024-12-31', confirmed: true }]);
  const result = computeInvestmentTax({ year: report.year, operations: operations!, priorLosses: 0, otherIncome: 0, joint: false, broker: 'portugal' });
  // Two years and a day: 10% of the 195 gain is left out.
  expect(result.ok && result.result).toMatchObject({ net: 195, excluded: 19.5, standaloneTax: 49.14 });
});

it('keeps each reviewed sale in the year of its report', () => {
  const draft = { ...draftPortfolioSale({ ...sale, date: '2027-01-01' }, 'EUR', '1'), asset: 'etf' as const,
    acquiredOn: '2026-03-10', confirmed: true };
  expect(isOutsideReportYear(draft)).toBe(false);
  expect(reviewedPortfolioOperations([draft])).toMatchObject([{ soldOn: '2027-01-01', days: 297 }]);
  const moved = { ...draft, soldOn: '2026-12-31' };
  expect(isOutsideReportYear(moved)).toBe(true);
  expect(reviewedPortfolioOperations([moved])).toBeNull();
  expect(isOutsideReportYear({ ...draft, soldOn: '' })).toBe(false); // empty, not another year
});

it('uses calendar anniversaries rather than 365-day approximations for imported lots', () => {
  const draft = { ...draftPortfolioSale(sale, 'EUR', '1'), asset: 'etf' as const,
    soldOn: '2026-03-01', acquiredOn: '2021-03-02', confirmed: true };
  const operations = reviewedPortfolioOperations([draft]);
  const result = computeInvestmentTax({ year: 2026, operations: operations!, priorLosses: 0, otherIncome: 0, joint: false, broker: 'portugal' });
  expect(result.ok && result.result.excluded).toBe(19.5); // not yet five calendar years
});

it('holds share lots requiring unsupported monetary correction out of the estimate', () => {
  const draft = { ...draftPortfolioSale(sale, 'EUR', '1'), asset: 'shares' as const,
    acquiredOn: '2024-03-09', confirmed: true };
  expect(reviewedPortfolioOperations([draft])).toBeNull();
  expect(reviewedPortfolioOperations([{ ...draft, asset: 'etf' }])).not.toBeNull();
});

it.each([
  ['2024-02-28', '2026-02-28', 0], // 731 days, exactly two calendar years
  ['2024-02-28', '2026-03-01', 19.5],
  ['2021-03-02', '2026-03-01', 19.5],
  ['2021-03-01', '2026-03-01', 39],
  ['2018-03-02', '2026-03-01', 39],
  ['2018-03-01', '2026-03-01', 58.5],
] as const)('uses the statutory calendar boundary from %s to %s', (acquiredOn, soldOn, excluded) => {
  const operations = reviewedPortfolioOperations([{ ...draftPortfolioSale(sale, 'EUR', '1'),
    asset: 'etf', acquiredOn, soldOn, confirmed: true }]);
  const result = computeInvestmentTax({ year: 2026, operations: operations!, priorLosses: 0, otherIncome: 0, joint: false, broker: 'portugal' });
  expect(result.ok && result.result.excluded).toBe(excluded);
});
