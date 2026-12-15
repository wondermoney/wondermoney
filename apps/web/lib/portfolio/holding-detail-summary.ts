import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";

export interface HoldingPositionSummary {
  symbol: string;
  name: string;
  type: string;
  logoUrl?: string;
  currency: string;
  quantity: number;
  averageCost: number;
  investedAmount: number;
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
  return {
    symbol: holdingWithDetails.financialAssetSymbol,
    name: holdingWithDetails.financialAssetName,
    type: holdingWithDetails.financialAssetType,
    logoUrl: holdingWithDetails.financialAssetLogoUrl,
    currency: holding.currency,
    quantity: holding.quantity,
    averageCost: holding.averageBuyPrice,
    investedAmount: holding.quantity * holding.averageBuyPrice,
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
