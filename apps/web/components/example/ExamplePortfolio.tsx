"use client";

import { useTranslations } from "next-intl";

import { FinancialAssetLogo } from "@/components/FinancialAssetLogo";
import PortfolioDashboardSummary from "@/components/portfolio/PortfolioDashboardSummary";
import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { PageLeadSkeleton } from "@/components/ui/PageLead";
import { RowsSkeleton, Section } from "@/components/ui/RuledSection";
import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";
import {
  useExampleHoldings,
  useExamplePortfolio,
} from "@/lib/example/useExample";
import { allocationSegments } from "@/lib/portfolio/allocation-segments";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import { ExampleHeading } from "./ExampleHeading";

const ONE_DIGIT = { maximumFractionDigits: 1, minimumFractionDigits: 1 };

function Holdings({ holdings }: { holdings: PortfolioHolding[] }) {
  const t = useTranslations("portfolio-overview");
  const formatPercentage = useFormatPercentage();
  const share = (value: number) => formatPercentage(value / 100, ONE_DIGIT);
  const rows = holdings.toSorted(
    (a, b) => (b.currentValue ?? 0) - (a.currentValue ?? 0),
  );
  const segments = allocationSegments(
    rows.map((row) => ({
      percentage: row.allocation ?? 0,
      type: row.financialAssetSymbol,
    })),
  );
  const colorOf = (symbol: string) =>
    segments.find(({ names }) => names.includes(symbol))?.color;

  return (
    <>
      {/* The rows below say each share, so the bar is drawn for the eye only. */}
      <div
        aria-hidden="true"
        className="mb-4 flex h-4 gap-0.5 overflow-hidden rounded-sm"
      >
        {segments.map((segment) => (
          <span
            key={segment.names.join()}
            className="min-w-0.5"
            style={{
              backgroundColor: segment.color,
              flexBasis: 0,
              flexGrow: segment.percentage,
            }}
          />
        ))}
      </div>
      <ul className="divide-border divide-y">
        {rows.map((row) => (
          <li
            key={row.financialAssetKey}
            className="flex items-center gap-3 py-3"
          >
            <span
              aria-hidden="true"
              className="size-3 shrink-0 rounded-sm"
              style={{ backgroundColor: colorOf(row.financialAssetSymbol) }}
            />
            <FinancialAssetLogo
              symbol={row.financialAssetSymbol}
              logoUrl={row.financialAssetLogoUrl}
            />
            <div className="min-w-0 flex-1">
              <p className="text-foreground truncate text-sm font-medium">
                {row.financialAssetName}
              </p>
              <p className="text-muted-foreground truncate text-xs">
                {t("share-of-total", { share: share(row.allocation ?? 0) })}
              </p>
            </div>
            <div className="flex flex-col items-end text-sm">
              <Amount
                value={row.currentValue}
                currency={row.currency}
                className="font-mono"
              />
              <Amount
                value={row.unrealizedGains}
                currency={row.currency}
                tone="delta"
                signed
                className="font-mono text-xs"
              />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The example household's investments: what they are worth, what they made, and what is held. */
export function ExamplePortfolio() {
  const t = useTranslations();
  const portfolio = useExamplePortfolio();
  const holdings = useExampleHoldings();

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <ExampleHeading>{t("navigation.portfolio")}</ExampleHeading>
      {portfolio.isPending ? (
        <PageLeadSkeleton withAside={false} />
      ) : portfolio.error ? (
        <DataLoadError
          error={portfolio.error}
          onRetry={() => void portfolio.refetch()}
        />
      ) : (
        <PortfolioDashboardSummary
          summary={portfolio.data.summary}
          isAggregate
        />
      )}
      <Section
        id="example-holdings-heading"
        title={t("holdings")}
        busy={holdings.isPending}
      >
        {holdings.isPending ? (
          <RowsSkeleton rows={6} />
        ) : holdings.error ? (
          <DataLoadError
            error={holdings.error}
            onRetry={() => void holdings.refetch()}
          />
        ) : (
          <Holdings holdings={holdings.data.holdings} />
        )}
      </Section>
    </div>
  );
}
