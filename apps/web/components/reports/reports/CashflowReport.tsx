"use client";

import { monthReview } from "@wondermoney/shared/month-review";
import { format } from "date-fns";
import { AlertCircle } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useId, useMemo, useRef } from "react";

import { ExportCsvButton } from "@/components/reports/export/ExportCsvButton";
import { useReportFilters } from "@/components/reports/filters/useReportFilters";
import { MonthlyReview } from "@/components/reports/MonthReview";
import {
  ReportAmount,
  ReportErrorState,
} from "@/components/reports/primitives";
import { useFormatReportAmount } from "@/components/reports/primitives/useFormatReportAmount";
import type { ChartConfig } from "@/components/ui/chart";
import {
  ComposedAreaBarChartBase,
  useChartFormatters,
} from "@/components/ui/charts";
import { LeadStat, PageLead, PageLeadSkeleton } from "@/components/ui/PageLead";
import { SectionEmpty } from "@/components/ui/RuledSection";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import useCashflow, { getCashflow } from "@/lib/api/reports/cashflow";
import { reportCurrencyCode } from "@/lib/api/reports/report-currency";
import {
  buildCashflowSeries,
  type CashflowSeriesPoint,
  getTrailingNetAverage,
  partialCashflowMonths,
} from "@/lib/reports/cashflow-series";

/**
 * How the reports page opens: what the period left, in less out, with the
 * months behind it. Every other report explains part of this figure.
 */
export function CashflowReport({ fallback }: { fallback?: ReactNode }) {
  const t = useTranslations("reports.reports.cashflow");
  const { formatChartMonth } = useChartFormatters();
  const tCommon = useTranslations("reports.common");
  const { filters, setDateRange } = useReportFilters();
  const lead = useRef<HTMLElement>(null);
  const locale = useLocale();
  const titleId = useId();
  const formatAmountText = useFormatReportAmount();
  const shouldReduceMotion = useReducedMotion();

  const { data, isPending, isPlaceholderData, isFetching, error, refetch } = useCashflow(filters);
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

  const totals = useMemo(
    () => {
      // The server's totals are rounded once, from the amounts themselves. They count every row it
      // sent, so they stand only while the chart keeps every row; an older server sends none.
      const plotted = chartData.filter((point) => point.hasData).length;
      if (data?.totals && plotted === data.data.length) return data.totals;
      return chartData.reduce(
        (sum, point) => ({
          income: sum.income + (point.income ?? 0),
          expenses: sum.expenses + (point.expenses ?? 0),
          net: sum.net + (point.net ?? 0),
        }),
        { income: 0, expenses: 0, net: 0 },
      );
    },
    [chartData, data],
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
        color: "var(--chart-1)",
      },
      expenses: {
        label: t("expenses"),
        color:
          "color-mix(in oklab, var(--chart-1) 45%, var(--background))",
      },
      net: {
        label: t("net"),
        color: "var(--foreground)",
      },
    }),
    [t],
  );

  const review = data && !loading && !error && !isFetching ? monthReview(data, filters) : null;

  const notice = (
    <UnconvertedAmountsNotice
      completeness={data?.completeness}
      className="max-w-prose"
    />
  );

  const report = (
    <section
      ref={lead}
      tabIndex={-1}
      aria-busy={loading}
      aria-labelledby={titleId}
      data-testid="cashflow-report"
      className="scroll-mt-24"
    >
      <h2 id={titleId} className="sr-only">
        {t("title")}
      </h2>
      {loading ? (
        <PageLeadSkeleton />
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
        <div className="flex flex-col gap-4">
          <SectionEmpty
            title={t("noData.title")}
            body={t("noData.description")}
          />
          {notice}
        </div>
      ) : (
        <PageLead
          figure={
            <ReportAmount
              value={totals.net}
              currencyKey={currencyKey}
              className="font-mono text-4xl leading-tight font-medium tracking-tight sm:text-5xl lg:text-6xl"
            />
          }
          stats={
            <>
              <LeadStat label={t("income")}>
                <ReportAmount
                  value={totals.income}
                  currencyKey={currencyKey}
                />
              </LeadStat>
              <LeadStat label={t("expenses")}>
                <ReportAmount
                  value={totals.expenses}
                  currencyKey={currencyKey}
                />
              </LeadStat>
              <LeadStat label={t("trailingNetAverage")}>
                <ReportAmount
                  value={trailingNetAverage}
                  currencyKey={currencyKey}
                />
              </LeadStat>
            </>
          }
          aside={
            <div className="flex flex-col gap-2">
              <div className="flex justify-end">
                <ExportCsvButton
                  requestFn={requestCsv}
                  filename={filename}
                  format="blob"
                />
              </div>
        <ComposedAreaBarChartBase
          data={chartData}
          xKey="month"
          areaKeys={[]}
          barKeys={["income", "expenses"]}
          barSize={barSizeFor(chartData.length)}
          lineKeys={["net"]}
          config={chartConfig}
          className="h-56 md:h-64"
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
          yAxisWidth="auto"
          yFormatter={(value) =>
            formatAmountText(Number(value), currencyKey, {
              notation: "compact",
              maximumFractionDigits: 2,
            })
          }
          tooltipValueFormatter={(value) => (
            <ReportAmount value={Number(value)} currencyKey={currencyKey} />
          )}
        />
              {partialMonths.map((month) => (
                <p
                  key={month.monthKey}
                  className="text-muted-foreground text-xs"
                >
                  {t(
                    month.isCurrentMonth
                      ? "partial.footnoteCurrent"
                      : "partial.footnoteRange",
                    { month: monthFormatter.format(new Date(month.month)) },
                  )}
                </p>
              ))}
            </div>
          }
        >
          <p className="text-muted-foreground text-sm">{t("lead")}</p>
          {notice}
        </PageLead>
      )}
    </section>
  );

  return (
    <>
      {report}
      <MonthlyReview
        fallback={loading || isFetching ? null : fallback}
        review={review}
        filters={filters}
        lead={lead}
        result={error ? null : loading || isFetching ? "waiting" : chartData.length && data ? data : null}
        onOpen={(review) => {
          setDateRange({ from: review.from, to: review.to });
          lead.current?.focus({ preventScroll: true });
          lead.current?.scrollIntoView?.({ block: "start" });
        }}
      />
    </>
  );
}

/** Two bars a month, as wide as the number of months leaves room for. */
function barSizeFor(months: number): number {
  if (months <= 6) return 20;
  return months <= 13 ? 9 : 3;
}
