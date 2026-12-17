"use client";

import { ArrowDownLeft, ArrowUpRight, PiggyBank } from "lucide-react";
import { useTranslations } from "next-intl";

import { StatCard, StatCardGrid } from "@/components/ui/StatCard";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import { aggregateMetrics } from "@/lib/account/accounts-metrics";
import type { AccountMetrics } from "@/lib/api/account/useAccountsMetrics";
import type { AmountsCompleteness } from "@/lib/api/completeness";

export default function MetricsCards({
  metrics,
  userCurrency,
  className,
  compactOnMobile = false,
  completeness,
  comparePeriods = true,
}: {
  metrics: AccountMetrics[];
  /** The metrics response's currency; `null` when it names none, for plain figures. */
  userCurrency: string | null;
  className?: string;
  compactOnMobile?: boolean;
  completeness?: AmountsCompleteness;
  comparePeriods?: boolean;
}) {
  const t = useTranslations();
  const agg = aggregateMetrics(metrics);

  const netSavings = agg.inflowCurrent - agg.outflowCurrent;
  const netSavingsPast = agg.inflowPast - agg.outflowPast;
  const compare = comparePeriods && completeness?.isComplete !== false;

  return (
    <StatCardGrid className={className}>
      {/* `inflowPast` / `outflowPast` were already being aggregated and then
          thrown away — the card showed a level with nothing to judge it
          against. § 9 rule 5: a headline figure carries its comparison. */}
      <StatCard
        compactOnMobile={compactOnMobile}
        icon={ArrowDownLeft}
        label={t("inflow")}
        value={agg.inflowCurrent}
        currency={userCurrency}
        comparisonValue={compare ? agg.inflowPast : null}
        comparisonLabel={t("vs-previous-period")}
        deltaPercent={compare ? agg.inflowPct : null}
        positiveDirection="up"
      />
      <StatCard
        compactOnMobile={compactOnMobile}
        icon={ArrowUpRight}
        label={t("outflow")}
        value={agg.outflowCurrent}
        currency={userCurrency}
        comparisonValue={compare ? agg.outflowPast : null}
        comparisonLabel={t("vs-previous-period")}
        deltaPercent={compare ? agg.outflowPct : null}
        // Spending less is the good direction here, so the trend chip inverts.
        positiveDirection="down"
      />
      <StatCard
        compactOnMobile={compactOnMobile}
        icon={PiggyBank}
        label={t("net-savings")}
        value={netSavings}
        currency={userCurrency}
        comparisonValue={compare ? netSavingsPast : null}
        comparisonLabel={t("vs-previous-period")}
      />
      <UnconvertedAmountsNotice className="col-span-full" completeness={completeness} />
    </StatCardGrid>
  );
}
