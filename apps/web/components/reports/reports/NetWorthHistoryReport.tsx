"use client";

import { format } from "date-fns";
import { AlertCircle, TrendingUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

import { ExportCsvButton } from "@/components/reports/export/ExportCsvButton";
import { useReportFilters } from "@/components/reports/filters/useReportFilters";
import {
  ReportAmount,
  ReportCard,
  ReportEmptyState,
  ReportErrorState,
  ReportLoadingSkeleton,
  ReportTrendIndicator,
} from "@/components/reports/primitives";
import { useFormatReportAmount } from "@/components/reports/primitives/useFormatReportAmount";
import type { ChartConfig } from "@/components/ui/chart";
import { AreaLineChartBase } from "@/components/ui/charts/area-line-chart-base";
import { LeadStat } from "@/components/ui/PageLead";
import useNetWorthHistory, {
  getNetWorthHistory,
} from "@/lib/api/reports/netWorthHistory";
import { reportCurrencyCode } from "@/lib/api/reports/report-currency";
import {
  isMonthAfter,
  monthlyNetWorthPoints,
  netWorthAxisLabels,
} from "@/lib/reports/net-worth-labels";
import { periodTrend } from "@/lib/reports/period-trend";

export function NetWorthHistoryReport() {
  const t = useTranslations("reports.reports.netWorthHistory");
  const tCommon = useTranslations("reports.common");
  const { filters } = useReportFilters();
  const locale = useLocale();
  const formatAmountText = useFormatReportAmount();
  const { data, isPending, error, refetch } = useNetWorthHistory(filters);
  const currencyKey = reportCurrencyCode(data);

  const filename = useMemo(
    () => `reports/net-worth-history-${format(new Date(), "yyyy-MM-dd")}`,
    [],
  );

  const requestCsv = useMemo(
    () => async () => getNetWorthHistory({ ...filters, format: "csv" }),
    [filters],
  );

  const chartData = useMemo(() => {
    if (!data?.data) return [];
    const monthly = monthlyNetWorthPoints(data.data);
    const labels = netWorthAxisLabels(
      monthly.map((point) => point.date),
      locale,
    );
    return monthly.map((point, index) => ({
      date: point.date,
      month: labels[index],
      netWorth: point.netWorth,
    }));
  }, [data, locale]);

  const chartConfig = useMemo<ChartConfig>(
    () => ({
      netWorth: {
        label: t("netWorth"),
        color: "var(--color-chart-1)",
      },
    }),
    [t],
  );

  const trend = useMemo(() => {
    const points = data?.data ? monthlyNetWorthPoints(data.data) : undefined;
    const latest = points?.at(-1);
    const previous = points?.at(-2);
    // Month on month: the API leaves out a month it cannot value, and then the point before is not
    // last month's.
    if (!latest || !previous || !isMonthAfter(latest.date, previous.date)) {
      return null;
    }
    return periodTrend(latest.netWorth, previous.netWorth);
  }, [data]);

  const latestBreakdown = data?.data.at(-1)?.breakdown;

  return (
    <ReportCard
      title={t("title")}
      headerActions={
        <>
          {trend ? (
            <ReportTrendIndicator value={trend.delta} percentage={trend.percent} />
          ) : null}
          <ExportCsvButton
            requestFn={requestCsv}
            filename={filename}
            format="blob"
          />
        </>
      }
      data-testid="net-worth-history-report"
    >
      {isPending ? (
        <ReportLoadingSkeleton kind="area-line" />
      ) : error ? (
        <ReportErrorState
          icon={AlertCircle}
          error={error}
          title={tCommon("error")}
          description={tCommon("errorDescription")}
          retryLabel={tCommon("retry")}
          onRetry={() => void refetch()}
        />
      ) : !data || data.data.length === 0 ? (
        <ReportEmptyState
          icon={TrendingUp}
          title={t("noData.title")}
          description={t("noData.description")}
        />
      ) : (
        <>
          <AreaLineChartBase
            data={chartData}
            xKey="month"
            series={[{ key: "netWorth", type: "area" }]}
            config={chartConfig}
            className="h-64 md:h-80"
            yFormatter={(value) =>
              formatAmountText(value, currencyKey, {
                notation: "compact",
                maximumFractionDigits: 0,
              })
            }
            tooltipValueFormatter={(value) => (
              <span className="font-mono whitespace-nowrap tabular-nums">
                {formatAmountText(Number(value), currencyKey)}
              </span>
            )}
          />
          {latestBreakdown ? (
            <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-4">
              <LeadStat label={t("assets")}>
                <ReportAmount
                  value={latestBreakdown.assets}
                  currencyKey={currencyKey}
                />
              </LeadStat>
              <LeadStat label={t("liabilities")}>
                <ReportAmount
                  value={latestBreakdown.liabilities}
                  currencyKey={currencyKey}
                />
              </LeadStat>
            </dl>
          ) : null}
        </>
      )}
    </ReportCard>
  );
}
