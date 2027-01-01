"use client";

import { currencyDecimals } from "@wondermoney/shared/budget-recurrence";
import { exactSum, roundedUnits } from "@wondermoney/shared/decimal";
import { answerReport } from "@wondermoney/shared/first-answer";
import { previousReportRange } from "@wondermoney/shared/report-range";
import { format } from "date-fns";
import { AlertCircle, PieChart } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useRef } from "react";

import { ReportAnswer } from "@/components/activation/ReportAnswer";
import { ExportCsvButton } from "@/components/reports/export/ExportCsvButton";
import {
  type ReportFilters,
  useReportFilters,
} from "@/components/reports/filters/useReportFilters";
import {
  ReportAmount,
  ReportCard,
  ReportEmptyState,
  ReportErrorState,
  ReportLoadingSkeleton,
  ReportTrendIndicator,
} from "@/components/reports/primitives";
import { CategoryTile } from "@/components/ui/CategoryTile";
import { Link } from "@/components/ui/Link";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import {
  reportTransactionScope,
  transactionReportScopeHref,
} from "@/lib/account/transaction-report-scope";
import { reportCurrencyCode } from "@/lib/api/reports/report-currency";
import useSpendingByCategory, {
  getSpendingByCategory,
} from "@/lib/api/reports/spendingByCategory";
import type {
  ReportResponse,
  SpendingByCategoryRow,
  SpendingByCategoryTotals,
} from "@/lib/api/reports/types";
import { arePeriodsComparable, periodTrend } from "@/lib/reports/period-trend";
import { useHydrated } from "@/lib/utils/useHydrated";

import { useReportCategories } from "./useReportCategories";

const TOP_CATEGORY_COUNT = 12;
function getPriorFilters(filters: ReportFilters): ReportFilters {
  const { from, to } = previousReportRange(new Date(filters.fromDate), new Date(filters.toDate));

  return {
    ...filters,
    fromDate: from.toISOString(),
    toDate: to.toISOString(),
  };
}

/** The server's total is rounded once, from the amounts themselves; an older server sends only rows. */
function periodTotal(
  report: ReportResponse<SpendingByCategoryRow[], SpendingByCategoryTotals> | undefined,
): number {
  return report?.totals?.totalAmount
    ?? report?.data.reduce((sum, row) => sum + row.totalAmount, 0)
    ?? 0;
}

export function SpendingByCategoryReport() {
  const t = useTranslations("reports.reports.spendingByCategory");
  const tCommon = useTranslations("reports.common");
  const tTrend = useTranslations("reports.trend");
  const { filters } = useReportFilters();
  const hydrated = useHydrated();

  const { data, isPending, isPlaceholderData, error, refetch } = useSpendingByCategory(filters);
  const currencyKey = reportCurrencyCode(data);
  const priorFilters = useMemo(() => getPriorFilters(filters), [filters]);
  const { data: priorData, isSuccess: priorSucceeded } = useSpendingByCategory(priorFilters, {
    placeholderData: undefined,
  });
  const { nameOf, tileOf } = useReportCategories();

  const filename = useMemo(
    () => `reports/spending-by-category-${format(new Date(), "yyyy-MM-dd")}`,
    [],
  );

  const requestCsv = useMemo(
    () => async () => getSpendingByCategory({ ...filters, format: "csv" }),
    [filters],
  );

  const currentTotal = useMemo(
    () => periodTotal(data),
    [data],
  );

  const list = useRef<HTMLOListElement>(null);
  const report = !isPlaceholderData && answerReport(filters, currentTotal, currencyKey, data?.completeness?.isComplete);

  const priorTotal = useMemo(
    () => periodTotal(priorData),
    [priorData],
  );

  // A total that leaves unconverted rows out is not the period's spending, so a change against it
  // (or from it) would be made up of the missing rows.
  const trend = data && !isPlaceholderData && !error && priorSucceeded &&
    arePeriodsComparable(data.completeness, priorData?.completeness)
    ? periodTrend(currentTotal, priorTotal)
    : null;
  const transactionsHref = useMemo(() => {
    const scope = reportTransactionScope(filters, "out");
    return scope ? transactionReportScopeHref(scope) : null;
  }, [filters]);

  const rows = useMemo(() => {
    const sorted = [...(data?.data ?? [])].sort(
      (a, b) => b.totalAmount - a.totalAmount,
    );
    const top = sorted.slice(0, TOP_CATEGORY_COUNT).map((row) => ({
      key: row.categoryKey,
      name: nameOf(row),
      tile: tileOf(row),
      amount: row.totalAmount,
    }));
    // Added up from the amounts before rounding, where the server sends them, and rounded once.
    const decimals = currencyDecimals(currencyKey ?? "");
    const rest = sorted.slice(TOP_CATEGORY_COUNT).map((row) => row.exactAmount ?? row.totalAmount);
    const otherTotal = roundedUnits(exactSum(rest), decimals) / 10 ** decimals;

    if (otherTotal > 0) {
      const name = tCommon("other");
      top.push({
        key: "other",
        name,
        tile: { name, icon: "folder", bgColor: null, textColor: undefined },
        amount: otherTotal,
      });
    }
    return top;
  }, [data, currencyKey, nameOf, tileOf, tCommon]);
  const largest = Math.max(0, ...rows.map((row) => row.amount));

  return (
    <ReportCard
      title={t("title")}
      headerActions={
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-muted-foreground text-xs">{t("total")}</span>
            {/* Only the browser knows the viewer's time zone. Rendering an
                earlier link can leave the server's date range in the DOM. */}
            {hydrated && transactionsHref ? (
              <Link
                href={transactionsHref}
                data-testid="spending-by-category-total"
                className="underline-offset-4 hover:underline"
              >
                <ReportAmount
                  value={currentTotal}
                  currencyKey={currencyKey}
                  className="font-medium"
                />
                <span className="sr-only">{t("viewTransactions")}</span>
              </Link>
            ) : (
              <ReportAmount
                value={currentTotal}
                currencyKey={currencyKey}
                className="font-medium"
              />
            )}
            {trend ? (
              <ReportTrendIndicator
                value={trend.delta}
                percentage={trend.percent === undefined ? undefined : Math.abs(trend.percent)}
                direction="positive-is-down"
                label={tTrend("vsPriorPeriod")}
              />
            ) : null}
          </div>
          <ExportCsvButton
            requestFn={requestCsv}
            filename={filename}
            format="blob"
          />
        </>
      }
      data-testid="spending-by-category-report"
    >
      {isPending ? (
        <ReportLoadingSkeleton kind="bar" />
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
          icon={PieChart}
          title={t("noData.title")}
          description={t("noData.description")}
        />
      ) : (
        <>
          {report && <ReportAnswer report={report} list={list} />}
          <ol ref={list} className="gap-16 lg:columns-2">
            {rows.map((row, index) => (
              <li
                key={row.key}
                className="flex break-inside-avoid items-center gap-3 pb-4"
              >
                <CategoryTile category={row.tile} index={index} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-4 text-sm">
                    <span className="text-foreground truncate font-medium">
                      {row.name}
                    </span>
                    <ReportAmount
                      value={row.amount}
                      currencyKey={currencyKey}
                      className="shrink-0 font-mono whitespace-nowrap"
                    />
                  </div>
                  <div
                    className="bg-border mt-2 h-1.5 overflow-hidden rounded-full"
                    aria-hidden="true"
                  >
                    <div
                      className="bg-chart-1 h-full rounded-full"
                      style={{
                        width: `${largest > 0 ? Math.max(0, (row.amount / largest) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
      {!isPending && !error ? (
        <UnconvertedAmountsNotice
          completeness={data?.completeness}
          className="mt-3 max-w-prose"
        />
      ) : null}
    </ReportCard>
  );
}
