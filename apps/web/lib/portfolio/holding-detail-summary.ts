import type { AmountsCompleteness } from "@/lib/api/completeness";
import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";

/**
 * A série C savings certificate with no value: the series has no published
 * terms to value it by, so it is never said to wait. Any other series without
 * a value does wait, for an exchange rate say.
 */
export function isUnvaluedCertificate({
  currentValue,
  symbol,
}: {
  currentValue: number | null;
  symbol: string;
}): boolean {
  return currentValue === null && symbol === "CA-SERIE-C";
}

export interface HoldingPositionSummary {
  symbol: string;
  name: string;
  type: string;
  logoUrl?: string;
  currency: string;
  quantity: number;
  /** Null when a trade has no exchange rate into `currency` (see `costCompleteness`). */
  averageCost: number | null;
  investedAmount: number | null;
  /** The trades no exchange rate converts into `currency`; absent from older APIs. */
  costCompleteness?: AmountsCompleteness;
  currentPrice: number | null;
  currentValue: number | null;
  unrealizedGains: number | null;
  unrealizedGainsPercentage: number | null;
  portfolioWeight: number | null;
  isInvalid?: boolean;
  invalidReason?: string | null;
  feeConversionIncomplete: boolean;
  /** The price is the last stored one: the market-data provider no longer knows the symbol. */
  priceStale: boolean;
  /** No price at all, and the market-data provider doesn't recognise the symbol. */
  symbolUnrecognised: boolean;
}

export function buildHoldingPositionSummary(
  holding: PortfolioHolding,
): HoldingPositionSummary {
  const holdingWithDetails = holding as PortfolioHolding & {
    financialAssetSymbol?: string;
    financialAssetName?: string;
    financialAssetType?: string;
    financialAssetLogoUrl?: string;
  };
  // A trade no exchange rate converts leaves the cost unknown, not partial.
  const costKnown = holding.completeness?.isComplete !== false;
  return {
    symbol: holdingWithDetails.financialAssetSymbol,
    name: holdingWithDetails.financialAssetName,
    type: holdingWithDetails.financialAssetType,
    logoUrl: holdingWithDetails.financialAssetLogoUrl,
    currency: holding.currency,
    quantity: holding.quantity,
    averageCost: costKnown ? holding.averageBuyPrice : null,
    investedAmount: costKnown
      ? holding.quantity * holding.averageBuyPrice
      : null,
    costCompleteness: holding.completeness,
    currentPrice: holding.currentPrice,
    currentValue: holding.currentValue,
    unrealizedGains: holding.unrealizedGains,
    unrealizedGainsPercentage: holding.unrealizedGainsPercentage,
    portfolioWeight: holding.allocation,
    isInvalid: holding.isInvalid,
    invalidReason: holding.invalidReason,
    feeConversionIncomplete: holding.feeConversionIncomplete === true,
    priceStale: holding.priceStale === true,
    symbolUnrecognised:
      holding.currentPrice === null && holding.symbolUnrecognised === true,
  };
}
