"use client";

import { format } from "date-fns";
import { AlertCircle, ArrowLeftRight } from "lucide-react";
import { useReducedMotion } from "motion/react";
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
import {
  ComposedAreaBarChartBase,
  useChartFormatters,
} from "@/components/ui/charts";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import useCashflow, { getCashflow } from "@/lib/api/reports/cashflow";
import { reportCurrencyCode } from "@/lib/api/reports/report-currency";
import {
  buildCashflowSeries,
  type CashflowSeriesPoint,
  getTrailingNetAverage,
  partialCashflowMonths,
} from "@/lib/reports/cashflow-series";

export function CashflowReport() {
  const t = useTranslations("reports.reports.cashflow");
  const { formatChartMonth } = useChartFormatters();
  const tCommon = useTranslations("reports.common");
  const { filters } = useReportFilters();
  const locale = useLocale();
  const formatAmountText = useFormatReportAmount();
  const shouldReduceMotion = useReducedMotion();

  const { data, isPending, isPlaceholderData, error, refetch } = useCashflow(filters);
  const loading = isPending || isPlaceholderData;
  const currencyKey = reportCurrencyCode(data);

  // The series is rebuilt against the selected period rather than plotted as
  // returned: the API emits a row only for months that have transactions, so
  // the raw response silently omits months inside the period — and can still
  // carry one outside it whenever the request could not name the viewer's
  // calendar. See lib/reports/cashflow-series.
  const chartData = useMemo(
    () =>
      buildCashflowSeries(loading ? undefined : data?.data, {
        fromDate: filters.fromDate,
        toDate: filters.toDate,
      }),
    [data, filters.fromDate, filters.toDate, loading],
  );

  const trailingNetAverage = useMemo(
    () => getTrailingNetAverage(chartData),
    [chartData],
  );

  const partialMonths = useMemo(() => partialCashflowMonths(chartData), [chartData]);

  const monthFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { month: "long" }),
    [locale],
  );

  const filename = useMemo(
    () => `reports/cashflow-${format(new Date(), "yyyy-MM-dd")}`,
    [],
  );

  const requestCsv = useMemo(
    () => async () => getCashflow({ ...filters, format: "csv" }),
    [filters],
  );

  const chartConfig = useMemo<ChartConfig>(
    () => ({
      income: {
        label: t("income"),
        color: "var(--success-text)",
      },
      expenses: {
        label: t("expenses"),
        color: "var(--destructive-text)",
      },
      net: {
        label: t("net"),
        color: "var(--chart-1)",
      },
    }),
    [t],
  );

  return (
    <ReportCard
      title={t("title")}
      subtitle={t("subtitle")}
      footer={
        partialMonths.length > 0 ? (
          <div className="text-muted-foreground space-y-1 text-xs">
            {partialMonths.map((month) => (
              <p key={month.monthKey}>
                {t(
                  month.isCurrentMonth ? "partial.footnoteCurrent" : "partial.footnoteRange",
                  { month: monthFormatter.format(new Date(month.month)) },
                )}
              </p>
            ))}
          </div>
        ) : undefined
      }
      headerActions={
        <>
          <ExportCsvButton
            requestFn={requestCsv}
            filename={filename}
            format="blob"
          />
          {!loading && !error && chartData.length > 0 ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <ReportTrendIndicator
                value={trailingNetAverage}
                direction="positive-is-up"
                label={t("trailingNetAverage")}
              />
              <ReportAmount
                value={trailingNetAverage}
                currencyKey={currencyKey}
                className="text-sm font-medium"
              />
            </div>
          ) : null}
        </>
      }
      data-testid="cashflow-report"
    >
      {loading ? (
        <ReportLoadingSkeleton kind="line" />
      ) : error ? (
        <ReportErrorState
          icon={AlertCircle}
          error={error}
          title={tCommon("error")}
          description={tCommon("errorDescription")}
          retryLabel={tCommon("retry")}
          onRetry={() => void refetch()}
        />
      ) : chartData.length === 0 ? (
        <ReportEmptyState
          icon={ArrowLeftRight}
          title={t("noData.title")}
          description={t("noData.description")}
        />
      ) : (
        <ComposedAreaBarChartBase
          data={chartData}
          xKey="month"
          areaKeys={["income"]}
          barKeys={["expenses"]}
          lineKeys={["net"]}
          config={chartConfig}
          isAnimationActive={!shouldReduceMotion}
          connectNulls={false}
          provisionalKey="isPartial"
          xFormatter={(value) => formatChartMonth(String(value))}
          tooltipLabelFormatter={(_label, payload) => {
            const point = payload?.[0]?.payload as
              CashflowSeriesPoint | undefined;
            if (!point) return null;
            const month = formatChartMonth(point.month);
            if (!point.isPartial) return month;
            return `${month} · ${t(
              point.isCurrentMonth
                ? "partial.monthToDate"
                : "partial.partialMonth",
            )}`;
          }}
          yFormatter={(value) =>
            formatAmountText(Number(value), currencyKey, {
              notation: "compact",
              maximumFractionDigits: 0,
            })
          }
          tooltipValueFormatter={(value) => (
            <ReportAmount value={Number(value)} currencyKey={currencyKey} />
          )}
        />
      )}
      {!loading && !error ? (
        <UnconvertedAmountsNotice
          completeness={data?.completeness}
          className="mt-3 max-w-prose"
        />
      ) : null}
    </ReportCard>
  );
}
