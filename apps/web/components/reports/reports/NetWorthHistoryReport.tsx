"use client";

import { format } from "date-fns";
import { AlertCircle, TrendingUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

import { ExportCsvButton } from "@/components/reports/export/ExportCsvButton";
import { useReportFilters } from "@/components/reports/filters/useReportFilters";
import {
  IncompleteMonthMark,
  IncompleteMonthsNote,
} from "@/components/reports/IncompleteMonthsNote";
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
import { isWholeMonth } from "@/lib/reports/incomplete-months";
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

  const monthly = useMemo(
    () => (data?.data ? monthlyNetWorthPoints(data.data) : []),
    [data],
  );
  const chartData = useMemo(() => {
    const labels = netWorthAxisLabels(
      monthly.map((point) => point.date),
      locale,
    );
    return monthly.map((point, index) => ({
      date: point.date,
      month: labels[index],
      netWorth: point.netWorth,
      isWhole: isWholeMonth(point),
    }));
  }, [monthly, locale]);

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
    const latest = monthly.at(-1);
    const previous = monthly.at(-2);
    // Month on month: the API leaves out a month it cannot value, and then the point before is not
    // last month's. A month known only in part counts other things than its neighbour.
    if (!latest || !previous || !isMonthAfter(latest.date, previous.date)) {
      return null;
    }
    if (!isWholeMonth(latest) || !isWholeMonth(previous)) return null;
    return periodTrend(latest.netWorth, previous.netWorth);
  }, [monthly]);

  const latest = data?.data.at(-1);
  const latestTotal = (total: "assets" | "liabilities") =>
    !latest || latest.unknownTotals?.includes(total)
      ? null
      : latest.breakdown[total];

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
            yAxisWidth="auto"
            yFormatter={(value) =>
              formatAmountText(value, currencyKey, {
                notation: "compact",
                maximumFractionDigits: 2,
              })
            }
            tooltipValueFormatter={(value, _name, _item, _index, month) => (
              <span className="ml-4 whitespace-nowrap">
                <span className="font-mono tabular-nums">
                  {formatAmountText(Number(value), currencyKey)}
                </span>
                {(month as (typeof chartData)[number]).isWhole ? null : (
                  <IncompleteMonthMark />
                )}
              </span>
            )}
          />
          <IncompleteMonthsNote points={monthly} />
          {latest ? (
            <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-4">
              <LeadStat label={t("assets")}>
                <ReportAmount
                  value={latestTotal("assets")}
                  currencyKey={currencyKey}
                />
              </LeadStat>
              <LeadStat label={t("liabilities")}>
                <ReportAmount
                  value={latestTotal("liabilities")}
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
