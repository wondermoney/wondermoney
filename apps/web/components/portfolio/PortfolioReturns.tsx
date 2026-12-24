"use client";

import { CircleHelp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Section } from "@/components/ui/RuledSection";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { DashboardSummary } from "@/lib/api/portfolio/usePortfolioDashboard";
import type {
  PortfolioMetrics,
  PortfolioMetricsReadiness,
} from "@/lib/api/portfolio/usePortfolioMetrics";
import { cn } from "@/lib/utils";
import {
  getDeltaClassName,
  normalizeFinancialLocale,
} from "@/lib/utils/formatCurrency";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

type Metrics = PortfolioMetrics & { readiness?: PortfolioMetricsReadiness };

/** One figure: what it says in plain words, a definition on request, and the value. */
function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  const t = useTranslations();
  return (
    <div className="flex items-baseline justify-between gap-4 py-3 first:pt-0">
      <dt className="text-foreground flex min-w-0 items-center gap-1.5 text-sm">
        {label}
        {hint ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger
                type="button"
                aria-label={t("metric-help-label", { metric: label })}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-6 shrink-0 items-center justify-center rounded-sm focus-visible:ring-2 focus-visible:outline-none"
              >
                <CircleHelp className="size-4" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent className="max-w-70">{hint}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : null}
      </dt>
      <dd className="shrink-0 text-right text-sm">{children}</dd>
    </div>
  );
}

function Missing({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

/** Why some of the measures are missing or partial, when the API says so. */
function readinessKey(readiness?: PortfolioMetricsReadiness) {
  if (readiness?.holdings?.status === "partial")
    return "portfolio-metrics-holdings-partial" as const;
  if (readiness?.allocation?.status === "partial")
    return "portfolio-metrics-allocation-partial" as const;
  return null;
}

/**
 * How the investments did over the period and how bumpy the way was, one line
 * per figure. The returns come from the summary; the risk measures only with
 * `metrics`, which the API works out for the portfolios together.
 */
export default function PortfolioReturns({
  summary,
  metrics,
  periodLabel,
}: {
  summary: DashboardSummary;
  metrics?: Metrics;
  /** The period in the reader's words, e.g. "Year to date". */
  periodLabel: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatPercentage = useFormatPercentage();
  const returns = summary.periodReturns;
  const oneDecimal = { minimumFractionDigits: 1, maximumFractionDigits: 1 };

  const unavailable =
    summary.isComplete === false
      ? t("portfolio-no-current-price")
      : summary.assetCount > 0
        ? t("portfolio-metric-unavailable")
        : t("no-holdings");

  // Percentages from the API: 10 is +10%.
  const returnValue = (value: number | null) =>
    value === null ? (
      <Missing>{unavailable}</Missing>
    ) : (
      <span className={cn("font-mono", getDeltaClassName(value))}>
        {formatPercentage(value / 100, {
          maximumFractionDigits: 2,
          signDisplay: "exceptZero",
        })}
      </span>
    );

  const needsYear =
    metrics && (metrics.annualYield == null || metrics.sharpeRatio == null);
  const readiness = readinessKey(metrics?.readiness);

  return (
    <Section
      id="returns-heading"
      title={
        metrics
          ? t("portfolio-overview.returns-and-risk")
          : t("portfolio-overview.returns")
      }
      aside={periodLabel}
    >
      <dl className="divide-border divide-y">
        {returns ? (
          <>
            <Row
              label={
                returns.moneyWeightedAnnualized
                  ? t("portfolio-overview.your-money-returned-yearly")
                  : t("portfolio-overview.your-money-returned")
              }
              hint={t("money-weighted-return-description")}
            >
              {returnValue(returns.moneyWeighted)}
            </Row>
            <Row
              label={t("portfolio-overview.investments-returned")}
              hint={t("time-weighted-return-description")}
            >
              {returnValue(returns.timeWeighted)}
            </Row>
          </>
        ) : (
          // An API older than the two period returns has only the simple one.
          <Row label={t("portfolio-overview.investments-returned")}>
            {returnValue(summary.periodReturn)}
          </Row>
        )}
        {metrics ? (
          <>
            {metrics.annualYield != null ? (
              <Row label={t("annual-yield")}>
                {returnValue(metrics.annualYield)}
              </Row>
            ) : null}
            <Row label={t("portfolio-overview.largest-fall")}>
              {metrics.maxDrawdown == null ? (
                <Missing>{t("portfolio-metric-drawdown-unavailable")}</Missing>
              ) : (
                <span className="font-mono">
                  {formatPercentage(-Math.abs(metrics.maxDrawdown) / 100, {
                    ...oneDecimal,
                    signDisplay: "exceptZero",
                  })}
                </span>
              )}
            </Row>
            <Row label={t("volatility")}>
              {metrics.volatility == null ? (
                <Missing>
                  {t("portfolio-metric-volatility-unavailable")}
                </Missing>
              ) : (
                <span className="font-mono">
                  {formatPercentage(metrics.volatility / 100, oneDecimal)}
                </span>
              )}
            </Row>
            {metrics.sharpeRatio != null ? (
              <Row
                label={t("sharpe-ratio")}
                hint={t("portfolio-metric-sharpe-basis")}
              >
                <span className="font-mono">
                  {new Intl.NumberFormat(
                    normalizeFinancialLocale(locale) ?? locale,
                    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                  ).format(metrics.sharpeRatio)}
                </span>
              </Row>
            ) : null}
            <Row label={t("risk-level")} hint={t("risk-level-tooltip")}>
              {metrics.riskLevel == null ? (
                <Missing>{t("portfolio-metric-risk-unavailable")}</Missing>
              ) : (
                <span className="font-medium">
                  {t(
                    metrics.riskLevel.toLowerCase() as
                      | "low"
                      | "medium"
                      | "high",
                  )}
                </span>
              )}
            </Row>
          </>
        ) : null}
      </dl>
      {needsYear ? (
        <p className="text-muted-foreground mt-3 text-xs">
          {t("portfolio-overview.needs-a-year")}
        </p>
      ) : null}
      {readiness ? (
        <p className="text-muted-foreground mt-3 text-xs">{t(readiness)}</p>
      ) : null}
    </Section>
  );
}
