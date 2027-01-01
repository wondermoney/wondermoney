"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

import {
  IncompleteMonthMark,
  IncompleteMonthsNote,
} from "@/components/reports/IncompleteMonthsNote";
import type { ChartConfig } from "@/components/ui/chart";
import { AreaLineChartBase } from "@/components/ui/charts/area-line-chart-base";
import { useChartFormatters } from "@/components/ui/charts/useChartFormatters";
import { LEAD_CHART_CLASS } from "@/components/ui/PageLead";
import type { NetWorthPoint } from "@/lib/api/reports/types";
import { formatMonthName } from "@/lib/home/month-overview";
import { isWholeMonth } from "@/lib/reports/incomplete-months";
import { netWorthAxisLabels } from "@/lib/reports/net-worth-labels";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

/**
 * Net worth at the close of each month, beside the figure it leads to. Nothing with fewer than
 * two months: one point is no trend. `points` are `monthlyNetWorthPoints`.
 */
export function NetWorthTrend({
  points,
  currency,
}: {
  points: NetWorthPoint[];
  currency: string;
}) {
  const t = useTranslations("homeOverview.net-worth");
  const locale = useLocale();
  const formatAmountText = useFormatCurrency();
  const { formatCompactCurrency } = useChartFormatters();
  const chartData = useMemo(() => {
    const labels = netWorthAxisLabels(
      points.map((point) => point.date),
      locale,
    );
    return points.map((point, index) => ({
      month: labels[index],
      netWorth: point.netWorth,
      isWhole: isWholeMonth(point),
    }));
  }, [points, locale]);
  const chartConfig = useMemo<ChartConfig>(
    () => ({ netWorth: { label: t("title"), color: "var(--color-chart-1)" } }),
    [t],
  );

  if (points.length < 2) return null;

  return (
    <figure className="min-w-0">
      <figcaption className="sr-only">
        {t("chart-label", {
          from: formatMonthName(new Date(points[0].date), locale, {
            utc: true,
            withYear: true,
          }),
          to: formatMonthName(new Date(points.at(-1)!.date), locale, {
            utc: true,
            withYear: true,
          }),
        })}
      </figcaption>
      <AreaLineChartBase
        data={chartData}
        xKey="month"
        series={[{ key: "netWorth", type: "area" }]}
        config={chartConfig}
        className={LEAD_CHART_CLASS}
        yFormatter={(value) => formatCompactCurrency(value, currency)}
        tooltipValueFormatter={(value, _name, _item, _index, month) => (
          <span className="ml-4 whitespace-nowrap">
            <span className="font-mono tabular-nums">
              {formatAmountText(Number(value), currency)}
            </span>
            {(month as (typeof chartData)[number]).isWhole ? null : (
              <IncompleteMonthMark />
            )}
          </span>
        )}
      />
      <IncompleteMonthsNote points={points} />
    </figure>
  );
}
