import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  PORTFOLIO_TAX_YEARS,
  parsePortfolioTaxReview,
  type PortfolioTaxReviewFile,
} from '../lib/portfolio-tax-review';

const report: PortfolioTaxReviewFile = {
  format: 'wondermoney-portfolio-tax-review',
  version: 1,
  year: 2026,
  reportCurrency: 'EUR',
  sales: [
    {
      transactionKey: 10,
      portfolioKey: 2,
      symbol: 'EXAMPLE',
      portfolioName: 'Investments',
      date: '2026-03-10T00:00:00.000Z',
      holdingPeriodStart: null,
      quantity: 2,
      costBasis: 400.25,
      proceeds: 500.5,
      currencyCode: 'EUR',
      feeConversionIncomplete: false,
    },
  ],
};

describe('portfolio tax review file', () => {
  it('round trips the accounting amounts without applying a tax treatment', () => {
    expect(parsePortfolioTaxReview(JSON.stringify(report))).toEqual(report);
  });
  it.each(PORTFOLIO_TAX_YEARS)('accepts a file of %i, and only its own sales', (year) => {
    const sale = report.sales[0];
    const [first, last] = [`${year}-01-01`, `${year}-12-31`].map(
      (date, index) => ({ ...sale, date, transactionKey: index + 1 }),
    );
    const file = { ...report, year, sales: [first, last] };
    expect(parsePortfolioTaxReview(JSON.stringify(file))).toEqual(file);
    for (const date of [`${year - 1}-12-31`, `${year + 1}-01-01`]) {
      const mixed = { ...file, sales: [first, { ...last, date }] };
      expect(() => parsePortfolioTaxReview(JSON.stringify(mixed))).toThrow();
    }
  });
  it('accepts the 2027 file the web app and the estimator are tested against', () => {
    const file = readFileSync(
      join(__dirname, 'fixtures/portfolio-tax-review-2027.json'),
      'utf8',
    );
    expect(parsePortfolioTaxReview(file)).toEqual(JSON.parse(file));
  });
  it.each([
    { version: 2 },
    { sales: [] },
    { year: 2025 },
    { year: 2027 },
    { year: '2026' },
    { sales: [report.sales[0], report.sales[0]] },
    { sales: [{ ...report.sales[0], proceeds: null }] },
    { sales: [{ ...report.sales[0], date: '2026-02-30' }] },
    { sales: [{ ...report.sales[0], date: '2025-03-10' }] },
  ])('rejects invalid or ambiguous review files: %j', (patch) => {
    expect(() =>
      parsePortfolioTaxReview(JSON.stringify({ ...report, ...patch })),
    ).toThrow();
  });
});
