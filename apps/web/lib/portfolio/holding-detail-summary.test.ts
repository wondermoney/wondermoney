import assert from "node:assert/strict";

import { test } from "vitest";

import { buildHoldingPositionSummary } from "./holding-detail-summary";

test("buildHoldingPositionSummary derives invested amount and preserves values", () => {
  const summary = buildHoldingPositionSummary({
    currentPrice: 12.5,
    currentValue: 250,
    financialAssetKey: 1,
    financialAssetName: "Example Corp",
    financialAssetSymbol: "EXM",
    financialAssetType: "STOCK",
    financialAssetLogoUrl: "https://example.com/logo.png",
    quantity: 20,
    averageBuyPrice: 10,
    allocation: 0.25,
    currency: "USD",
    unrealizedGains: 50,
    unrealizedGainsPercentage: 0.25,
    isInvalid: true,
    invalidReason: "stale-price",
  } as any);

  assert.equal(summary.symbol, "EXM");
  assert.equal(summary.name, "Example Corp");
  assert.equal(summary.type, "STOCK");
  assert.equal(summary.logoUrl, "https://example.com/logo.png");
  assert.equal(summary.currency, "USD");
  assert.equal(summary.quantity, 20);
  assert.equal(summary.averageCost, 10);
  assert.equal(summary.investedAmount, 200);
  assert.equal(summary.currentValue, 250);
  assert.equal(summary.unrealizedGains, 50);
  assert.equal(summary.unrealizedGainsPercentage, 0.25);
  assert.equal(summary.portfolioWeight, 0.25);
  assert.equal(summary.isInvalid, true);
  assert.equal(summary.invalidReason, "stale-price");
});

test("buildHoldingPositionSummary keeps pending values null", () => {
  const summary = buildHoldingPositionSummary({
    currentPrice: null,
    currentValue: null,
    financialAssetKey: 1,
    financialAssetName: "Example Corp",
    financialAssetSymbol: "EXM",
    financialAssetType: "STOCK",
    quantity: 3,
    averageBuyPrice: 4,
    allocation: null,
    currency: "USD",
    unrealizedGains: null,
    unrealizedGainsPercentage: null,
  } as any);

  assert.equal(summary.currentValue, null);
  assert.equal(summary.currentPrice, null);
  assert.equal(summary.portfolioWeight, null);
  assert.equal(summary.unrealizedGains, null);
  assert.equal(summary.unrealizedGainsPercentage, null);
});

test("buildHoldingPositionSummary leaves the cost unknown when a trade has no exchange rate", () => {
  const completeness = {
    currencyCode: "USD",
    isComplete: false,
    unconvertedCurrencies: ["GBP"],
    unconvertedTransactions: 1,
  };
  const summary = buildHoldingPositionSummary({
    currentPrice: 12.5,
    currentValue: 250,
    financialAssetKey: 1,
    financialAssetName: "Example Corp",
    financialAssetSymbol: "EXM",
    financialAssetType: "STOCK",
    quantity: 20,
    averageBuyPrice: 10,
    allocation: 0.25,
    currency: "USD",
    completeness,
    unrealizedGains: null,
    unrealizedGainsPercentage: null,
  } as any);

  assert.equal(summary.averageCost, null);
  assert.equal(summary.investedAmount, null);
  assert.deepEqual(summary.costCompleteness, completeness);
});
