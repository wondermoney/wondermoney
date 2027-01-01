import assert from "node:assert/strict";

import { parsePortfolioTaxReview } from "@wondermoney/shared/portfolio-tax-review";
import { test } from "vitest";

import type { RealizedGainsResponse } from "@/lib/api/portfolio/useRealizedGains";

import file2027 from "../../../../packages/shared/tests/fixtures/portfolio-tax-review-2027.json";
import {
  portfolioTaxEstimatorUrl,
  portfolioTaxReviewFile,
} from "./portfolio-tax-review";

const report: RealizedGainsResponse = {
  year: 2026,
  currencyCode: "EUR",
  byAsset: [],
  byYear: [],
  closedPositions: [],
  completeness: {
    currencyCode: "EUR",
    isComplete: false,
    unconvertedTransactions: 1,
  },
  totals: { costBasis: 0, proceeds: 0, realizedGain: 0, sales: 0 },
  disposals: [
    {
      transactionKey: 10,
      portfolioKey: 2,
      portfolioName: "Example",
      symbol: "TEST",
      date: "2026-03-10",
      holdingPeriodStart: null,
      quantity: 2,
      costBasis: 400,
      proceeds: 595,
      currencyCode: "USD",
      feeConversionIncomplete: true,
      realizedGain: 195,
      financialAssetKey: 1,
      financialAssetName: "Example fund",
    },
  ],
};

test("scoped report rows round trip to the public estimator without concealing FX or fee warnings", () => {
  const file = portfolioTaxReviewFile(report);
  assert.deepEqual(parsePortfolioTaxReview(JSON.stringify(file)), file);
  assert.equal(file.sales.length, 1);
  assert.equal(file.sales[0].currencyCode, "USD");
  assert.equal(file.sales[0].feeConversionIncomplete, true);
  assert.equal(file.sales[0].holdingPeriodStart, null);
  assert.equal(file.sales[0].proceeds, 595);
  assert.throws(() => portfolioTaxReviewFile({ ...report, year: null }));
  assert.throws(() => portfolioTaxReviewFile({ ...report, year: 2025 }));
});

test("a 2027 report writes the file the estimator's importer is tested against", () => {
  const shared = { financialAssetKey: 1, financialAssetName: "Example fund", portfolioKey: 2, portfolioName: "Investments" };
  const file = portfolioTaxReviewFile({
    ...report,
    year: 2027,
    disposals: [
      {
        ...shared, transactionKey: 21, symbol: "EXAMPLE", date: "2027-01-01T00:00:00.000Z",
        holdingPeriodStart: "2024-12-31T00:00:00.000Z", quantity: 4, costBasis: 400, proceeds: 595,
        currencyCode: "EUR", realizedGain: 195,
      },
      {
        ...shared, transactionKey: 22, symbol: "OTHER", date: "2027-12-31T00:00:00.000Z",
        holdingPeriodStart: null, quantity: 1.5, costBasis: 300.25, proceeds: 280.1,
        currencyCode: "USD", feeConversionIncomplete: true, realizedGain: -20.15,
      },
    ],
  });
  // Landing's portfolioTaxReview.test.ts imports the same file.
  assert.deepEqual(file, file2027);
});

test("estimator links follow every app language and carry no financial data", () => {
  for (const locale of ["pt", "en", "es", "it", "fr", "de"]) {
    const url = new URL(portfolioTaxEstimatorUrl(locale));
    assert.ok(url.pathname.startsWith(`/${locale}/tools/`));
    assert.equal(url.search, "");
  }
});


test("unknown costs cannot reach the estimator as zero or mixed amounts", () => {
  assert.throws(() => portfolioTaxReviewFile({
    ...report,
    disposals: [{ ...report.disposals[0]!, costBasis: null, realizedGain: null }],
  }));
});
