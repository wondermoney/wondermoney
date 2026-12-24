"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { Section } from "@/components/ui/RuledSection";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import useDividendIncome from "@/lib/api/portfolio/useDividendIncome";
import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";

import { FinancialAssetLogo } from "../FinancialAssetLogo";

/**
 * The dividends received, by asset, with their total in the section's head.
 * Nothing at all until there is one, or one was left out for want of a rate.
 */
export default function PortfolioDividendIncome({
  portfolioId,
  currency = "USD",
  holdings,
  memberKeys,
}: {
  portfolioId: number | null;
  currency?: string;
  /** Names and logos for the assets still held. */
  holdings?: PortfolioHolding[];
  /** The overview's member filter; absent for everyone, and for one portfolio. */
  memberKeys?: string[];
}) {
  const t = useTranslations();
  const { data } = useDividendIncome(portfolioId, undefined, memberKeys);

  if (
    !data ||
    (data.totalDividends <= 0 && data.completeness?.isComplete !== false)
  )
    return null;

  // The totals are in the viewer's currency, which the API names.
  const totalsCurrency = data.completeness?.currencyCode ?? currency;

  return (
    <Section
      id="dividend-income-heading"
      title={t("portfolio-overview.dividends")}
      aside={
        data.totalDividends > 0 ? (
          <Amount
            value={data.totalDividends}
            currency={totalsCurrency}
            className="text-foreground font-mono"
          />
        ) : null
      }
    >
      <ul className="divide-border divide-y">
        {data.byAsset
          .filter((asset) => asset.totalDividends !== 0)
          .toSorted((a, b) => b.totalDividends - a.totalDividends)
          .map((asset) => {
            const holding = holdings?.find(
              (candidate) =>
                candidate.financialAssetKey === asset.financialAssetKey,
            );
            return (
              <li
                key={asset.financialAssetKey}
                className="flex items-center gap-3 py-3 first:pt-0"
              >
                <FinancialAssetLogo
                  symbol={asset.symbol}
                  logoUrl={holding?.financialAssetLogoUrl}
                />
                <span className="min-w-0 flex-1">
                  <span className="text-foreground block text-sm font-medium">
                    {asset.symbol}
                  </span>
                  {holding ? (
                    <span className="text-muted-foreground block truncate text-xs">
                      {holding.financialAssetName}
                    </span>
                  ) : null}
                </span>
                <Amount
                  value={asset.totalDividends}
                  currency={totalsCurrency}
                  tone="delta"
                  signed
                  className="font-mono text-sm"
                />
              </li>
            );
          })}
      </ul>
      <UnconvertedAmountsNotice completeness={data.completeness} />
    </Section>
  );
}
