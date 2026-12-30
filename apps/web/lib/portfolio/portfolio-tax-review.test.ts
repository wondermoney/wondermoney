import assert from "node:assert/strict";

import { parsePortfolioTaxReview } from "@wondermoney/shared/portfolio-tax-review";
import { test } from "vitest";

import type { RealizedGainsResponse } from "@/lib/api/portfolio/useRealizedGains";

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
