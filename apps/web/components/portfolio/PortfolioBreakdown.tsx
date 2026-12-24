"use client";

import { BriefcaseBusiness } from "lucide-react";
import { useTranslations } from "next-intl";

import { AccountMark } from "@/components/account/AccountMark";
import { Amount } from "@/components/ui/Amount";
import { Link } from "@/components/ui/Link";
import type { PortfolioBreakdownItem } from "@/lib/api/portfolio/usePortfolioDashboard";
import { cn } from "@/lib/utils";
import { getDeltaClassName } from "@/lib/utils/formatCurrency";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

/** Each portfolio: its share of the total, what it is worth and what it has made. */
export default function PortfolioBreakdown({
  portfolios,
}: {
  portfolios: PortfolioBreakdownItem[];
}) {
  const t = useTranslations();
  const formatPercentage = useFormatPercentage();
  const oneDecimal = { minimumFractionDigits: 1, maximumFractionDigits: 1 };

  if (portfolios.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">{t("no-portfolios")}</p>
    );
  }

  return (
    <ul className="divide-border divide-y">
      {portfolios.map((portfolio) => (
        <li key={portfolio.portfolioKey} className="py-1 first:pt-0">
          <Link
            href={`/portfolio/${portfolio.portfolioKey}`}
            className="text-foreground hover:bg-muted/50 focus-visible:ring-ring -mx-2 flex items-center gap-3 rounded-md px-2 py-2 no-underline transition-colors focus-visible:ring-2"
          >
            <AccountMark
              label={portfolio.name}
              fallbackIcon={BriefcaseBusiness}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {portfolio.name}
              </span>
              <span className="text-muted-foreground block text-xs">
                {/* Outside the totals: no share of them to show. */}
                {portfolio.excluded
                  ? t("portfolio-excluded-badge")
                  : t("portfolio-overview.share-of-total", {
                      share: formatPercentage(
                        portfolio.weight / 100,
                        oneDecimal,
                      ),
                    })}
              </span>
            </span>
            <span className="flex shrink-0 flex-col items-end font-mono">
              <Amount
                value={portfolio.value}
                currency={portfolio.currency}
                className="text-sm font-medium"
              />
              {/* A gain measured without a price or a rate would be made up:
                  it reads as unknown, and the lead says why. */}
              {portfolio.isComplete === false ? (
                <span className="text-muted-foreground text-xs">—</span>
              ) : (
                <span
                  className={cn(
                    "text-xs",
                    getDeltaClassName(portfolio.gainPercent),
                  )}
                >
                  {formatPercentage(portfolio.gainPercent / 100, {
                    ...oneDecimal,
                    signDisplay: "exceptZero",
                  })}
                </span>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
