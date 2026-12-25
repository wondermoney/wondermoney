"use client";

import { CalendarX2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Amount } from "@/components/ui/Amount";
import { DataProvenance } from "@/components/ui/DataProvenance";
import { LeadFigure, LeadStat, PageLead } from "@/components/ui/PageLead";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import type { DashboardSummary } from "@/lib/api/portfolio/usePortfolioDashboard";
import { cn } from "@/lib/utils";
import { getDeltaClassName } from "@/lib/utils/formatCurrency";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import { FeeConversionNotice } from "./FeeConversionNotice";

/**
 * Days in the period with no snapshot had the day before's value carried
 * over, which flattens any move on those days. Said quietly under the figures
 * it affects; the words carry it, there is no status colour.
 */
function MissingSnapshotsNote({ count }: { count: number }) {
  const t = useTranslations();
  return (
    <p
      role="note"
      className="text-muted-foreground flex items-start gap-1.5 text-xs leading-5"
    >
      <CalendarX2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span>{t("period-returns-missing-snapshots", { count })}</span>
    </p>
  );
}

/** A gain in its own part of the lead: its amount, or a dash and why there is none. */
function Gain({
  value,
  currency,
  unknown,
  reason,
}: {
  value: number;
  currency: string;
  unknown: boolean;
  reason?: string;
}) {
  if (!unknown) return <Amount value={value} currency={currency} signed />;
  return reason ? (
    <span className="text-muted-foreground font-sans text-sm">{reason}</span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
}

/**
 * What the investments are worth and what they have made since they were
 * bought, with the value over the period beside it. One portfolio's, or every
 * portfolio's together.
 */
export default function PortfolioDashboardSummary({
  summary,
  isAggregate = false,
  chart,
}: {
  summary: DashboardSummary;
  isAggregate?: boolean;
  chart?: ReactNode;
}) {
  const t = useTranslations();
  const formatPercentage = useFormatPercentage();
  const currency = summary.currency || "USD";

  // A holding with no current price leaves today's value short, so a gain
  // measured from it would be made up: it reads as unknown, saying why. A
  // trade no rate converts leaves the gains short in the same way.
  const missingPrice = summary.isComplete === false;
  const missingRate = summary.completeness?.isComplete === false;
  const gainsUnknown = missingPrice || missingRate;
  // Each part names its own gaps: a sale that read an unconverted trade hides
  // only the realized gain, an open position's only the unrealized one.
  const realizedUnknown =
    summary.realizedCompleteness?.isComplete === false ||
    (summary.realizedCompleteness === undefined && missingRate);
  const unrealizedUnknown =
    missingPrice ||
    summary.unrealizedCompleteness?.isComplete === false ||
    (summary.unrealizedCompleteness === undefined && missingRate);
  const reason = missingPrice ? t("portfolio-no-current-price") : undefined;
  const missingSnapshotCount =
    summary.periodReturns?.missingSnapshotDates.length ?? 0;

  return (
    <PageLead
      figure={<LeadFigure value={summary.totalValue} currency={currency} />}
      aside={chart}
      stats={
        <>
          <LeadStat label={t("portfolio-overview.unrealized")}>
            <Gain
              value={summary.unrealizedGains}
              currency={currency}
              unknown={unrealizedUnknown}
              reason={reason}
            />
          </LeadStat>
          <LeadStat label={t("portfolio-overview.realized")}>
            <Gain
              value={summary.realizedGains}
              currency={currency}
              unknown={realizedUnknown}
            />
          </LeadStat>
        </>
      }
    >
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {isAggregate ? (
          <span>
            {t("portfolio-overview.count", {
              count: summary.portfolioCount ?? 0,
            })}
          </span>
        ) : null}
        <DataProvenance
          className="text-sm"
          updatedAt={summary.lastUpdated}
          label={(time) => t("provenance-portfolio-updated", { time })}
        />
      </div>
      <p className="flex flex-wrap items-baseline gap-x-2">
        {gainsUnknown ? (
          <span className="text-muted-foreground text-sm">
            {t("portfolio-overview.gain-unknown")}
          </span>
        ) : (
          <>
            <Amount
              value={summary.totalGainLoss}
              currency={currency}
              tone="delta"
              signed
              className="font-mono text-base"
            />
            <span
              className={cn(
                "font-mono text-base",
                getDeltaClassName(summary.totalGainLossPercent),
              )}
            >
              {formatPercentage(summary.totalGainLossPercent / 100, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
                signDisplay: "exceptZero",
              })}
            </span>
            <span className="text-muted-foreground text-sm">
              {t("portfolio-overview.since-invested")}
            </span>
          </>
        )}
      </p>
      {summary.feeConversionIncompleteAssetKeys?.length ? (
        <FeeConversionNotice scope="gains" />
      ) : null}
      <UnconvertedAmountsNotice
        completeness={summary.completeness}
        className="text-xs leading-5"
      />
      {missingSnapshotCount > 0 ? (
        <MissingSnapshotsNote count={missingSnapshotCount} />
      ) : null}
    </PageLead>
  );
}
