"use client";

import {
  isPortfolioTaxYear,
  PORTFOLIO_TAX_MAX_SALES,
  PORTFOLIO_TAX_YEARS,
} from "@wondermoney/shared/portfolio-tax-review";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import type { RealizedGainsResponse } from "@/lib/api/portfolio/useRealizedGains";
import {
  portfolioTaxEstimatorUrl,
  portfolioTaxReviewFile,
} from "@/lib/portfolio/portfolio-tax-review";

/** An explicit local-file handoff: never put portfolio amounts or identifiers in a URL. */
export default function PortfolioTaxExport({
  report,
}: {
  report: RealizedGainsResponse;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const years = new Intl.ListFormat(locale, { type: "disjunction" }).format(
    PORTFOLIO_TAX_YEARS.map(String),
  );
  const unknownCost = report.disposals.some((sale) => sale.costBasis === null);
  const available =
    !unknownCost &&
    isPortfolioTaxYear(report.year) &&
    report.disposals.length > 0 &&
    report.disposals.length <= PORTFOLIO_TAX_MAX_SALES;

  const download = () => {
    if (!available) return;
    const blob = new Blob([JSON.stringify(portfolioTaxReviewFile(report))], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `portfolio-tax-review-${report.year}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <aside className="space-y-2 rounded-lg border p-4">
      <h3 className="text-sm font-semibold">{t("portfolio-tax-title")}</h3>
      <p className="text-muted-foreground text-sm">
        {t("portfolio-tax-description", { years })}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={download}
          disabled={!available}
        >
          {t("portfolio-tax-download")}
        </Button>
        <a
          className="text-primary inline-flex min-h-11 items-center text-sm underline"
          href={portfolioTaxEstimatorUrl(locale)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("portfolio-tax-open")}
        </a>
      </div>
      {!available && !unknownCost && (
        <p className="text-muted-foreground text-sm">
          {t("portfolio-tax-year", { years })}
        </p>
      )}
    </aside>
  );
}
