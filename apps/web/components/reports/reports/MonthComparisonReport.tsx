"use client";

import { format } from "date-fns";
import { AlertCircle, Scale } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useCallback, useMemo, useState } from "react";

import { ExportCsvButton } from "@/components/reports/export/ExportCsvButton";
import {
  formatMonthLabel,
  monthKeyDateRange,
  monthKeyOf,
  MonthPicker,
  shiftMonthKey,
} from "@/components/reports/filters/MonthPicker";
import { useReportFilters } from "@/components/reports/filters/useReportFilters";
import {
  ReportAmount,
  ReportCard,
  ReportEmptyState,
  ReportErrorState,
  ReportLoadingSkeleton,
} from "@/components/reports/primitives";
import { REPORT_TABLE_CLASS } from "@/components/reports/primitives/ReportCard";
import { CategoryTile } from "@/components/ui/CategoryTile";
import { Link } from "@/components/ui/Link";
import {
  SimpleTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import {
  reportTransactionScope,
  transactionReportScopeHref,
} from "@/lib/account/transaction-report-scope";
import useMonthComparison, {
  getMonthComparison,
} from "@/lib/api/reports/monthComparison";
import { reportCurrencyCode } from "@/lib/api/reports/report-currency";
import { REPORT_DEFAULT_TIME_ZONE } from "@/lib/reports/viewer-timezone";
import { cn } from "@/lib/utils";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import { UNCATEGORIZED_KEY, useReportCategories } from "./useReportCategories";

export function MonthComparisonReport() {
  const t = useTranslations("reports.reports.monthComparison");
  const tCommon = useTranslations("reports.common");
  const { filters } = useReportFilters();
  const formatPercentage = useFormatPercentage();
  const locale = useLocale();

  // Defaults: this month against last month. The report owns its two months
  // rather than borrowing the page's date range, which it does not use.
  const [base, setBase] = useState(() => monthKeyOf(new Date()));
  const [compare, setCompare] = useState(() =>
    shiftMonthKey(monthKeyOf(new Date()), -1),
  );

  const { data, isPending, error, refetch } = useMonthComparison({
    ...filters,
    base,
    compare,
  });
  const currencyKey = reportCurrencyCode(data);
  const { nameOf, tileOf } = useReportCategories();

  const filename = useMemo(
    () => `reports/month-comparison-${base}-vs-${compare}`,
    [base, compare],
  );

  const requestCsv = useMemo(
    () => async () =>
      getMonthComparison({ ...filters, base, compare, format: "csv" }),
    [base, compare, filters],
  );

  /**
   * The transactions behind one category's amount in one month, using the same
   * scope mapping as the other reports' totals. Uncategorized rows have no key
   * the transaction list accepts, so they are not linked.
   */
  const transactionsHref = useCallback(
    (monthKey: string, categoryKey: string) => {
      if (categoryKey === UNCATEGORIZED_KEY) return null;
      const scope = reportTransactionScope(
        {
          ...filters,
          ...monthKeyDateRange(
            monthKey,
            filters.timezone ?? REPORT_DEFAULT_TIME_ZONE,
          ),
          categoryKeys: [categoryKey],
        },
        "out",
      );
      return scope ? transactionReportScopeHref(scope) : null;
    },
    [filters],
  );

  const monthPickers = (
    <div className="flex w-full flex-wrap gap-3 sm:grid sm:w-auto sm:grid-cols-2">
      <MonthPicker
        className="min-w-36 flex-1"
        id="month-comparison-base"
        label={t("baseMonth")}
        onChange={setBase}
        value={base}
      />
      <MonthPicker
        className="min-w-36 flex-1"
        id="month-comparison-compare"
        label={t("compareMonth")}
        onChange={setCompare}
        value={compare}
      />
    </div>
  );

  const body = (() => {
    if (isPending) return <ReportLoadingSkeleton kind="table" />;
    if (error) {
      return (
        <ReportErrorState
          icon={AlertCircle}
          error={error}
          title={tCommon("error")}
          description={tCommon("errorDescription")}
          retryLabel={tCommon("retry")}
          onRetry={() => void refetch()}
        />
      );
    }
    const report = data?.data;
    if (!report) return null;

    // Largest change first; its bar fills half the track, and the others are drawn to its scale.
    const categories = [...report.categories].sort(
      (a, b) => Math.abs(b.delta) - Math.abs(a.delta),
    );
    const largestDelta = Math.abs(categories[0]?.delta ?? 0);
    const totalRow = (
      label: string,
      baseValue: number,
      compareValue: number,
      render: (value: number) => ReactNode,
    ) => (
      <TableRow key={label}>
        <TableCell className="font-medium">{label}</TableCell>
        <TableCell
          className="text-right font-mono"
          mobileLabel={formatMonthLabel(base, locale)}
        >
          {render(baseValue)}
        </TableCell>
        <TableCell
          className="text-right font-mono"
          mobileLabel={formatMonthLabel(compare, locale)}
        >
          {render(compareValue)}
        </TableCell>
        <TableCell
          className="text-right font-mono"
          mobileLabel={t("change")}
          mobilePriority
        >
          {render(baseValue - compareValue)}
        </TableCell>
      </TableRow>
    );

    return (
      <div className="flex flex-col gap-8">
        <SimpleTable mobileCards className={REPORT_TABLE_CLASS}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("metric")}</TableHead>
              <TableHead className="text-right">
                {formatMonthLabel(base, locale)}
              </TableHead>
              <TableHead className="text-right">
                {formatMonthLabel(compare, locale)}
              </TableHead>
              <TableHead className="text-right">{t("change")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {totalRow(
              t("income"),
              report.base.income,
              report.compare.income,
              (value) => (
                <ReportAmount value={value} currencyKey={currencyKey} />
              ),
            )}
            {totalRow(
              t("expenses"),
              report.base.expenses,
              report.compare.expenses,
              (value) => (
                <ReportAmount value={value} currencyKey={currencyKey} />
              ),
            )}
            {totalRow(
              t("net"),
              report.base.net,
              report.compare.net,
              (value) => (
                <ReportAmount value={value} currencyKey={currencyKey} />
              ),
            )}
            <TableRow>
              <TableCell className="font-medium">{t("savingsRate")}</TableCell>
              <TableCell
                className="text-right font-mono"
                mobileLabel={formatMonthLabel(base, locale)}
              >
                {formatRate(
                  report.base.savingsRate,
                  formatPercentage,
                  tCommon("currencyUnknown"),
                )}
              </TableCell>
              <TableCell
                className="text-right font-mono"
                mobileLabel={formatMonthLabel(compare, locale)}
              >
                {formatRate(
                  report.compare.savingsRate,
                  formatPercentage,
                  tCommon("currencyUnknown"),
                )}
              </TableCell>
              <TableCell
                className="text-right font-mono"
                mobileLabel={t("change")}
                mobilePriority
              >
                {report.base.savingsRate === null ||
                report.compare.savingsRate === null
                  ? tCommon("currencyUnknown")
                  : t("percentagePoints", {
                      value: new Intl.NumberFormat(locale, {
                        maximumFractionDigits: 1,
                        signDisplay: "exceptZero",
                      }).format(
                        (report.base.savingsRate - report.compare.savingsRate) *
                          100,
                      ).replace("-", "\u2212"),
                    })}
              </TableCell>
            </TableRow>
          </TableBody>
        </SimpleTable>

        {categories.length === 0 ? (
          <ReportEmptyState
            icon={Scale}
            title={t("noData.title")}
            description={t("noData.description")}
          />
        ) : (
            <div className="overflow-x-auto">
              <SimpleTable mobileCards className={REPORT_TABLE_CLASS}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("category")}</TableHead>
                    <TableHead className="text-right">
                      {formatMonthLabel(base, locale)}
                    </TableHead>
                    <TableHead className="text-right">
                      {formatMonthLabel(compare, locale)}
                    </TableHead>
                    <TableHead className="text-right">{t("change")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {categories.map((row) => {
                    const baseHref = transactionsHref(base, row.categoryKey);
                    const compareHref = transactionsHref(
                      compare,
                      row.categoryKey,
                    );
                    return (
                      <TableRow key={row.categoryKey}>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-2">
                            <CategoryTile category={tileOf(row)} size="sm" />
                            <span>{nameOf(row)}</span>
                          </div>
                        </TableCell>
                        <TableCell
                          className="text-right font-mono"
                          mobileLabel={formatMonthLabel(base, locale)}
                        >
                          <CategoryAmount
                            currencyKey={currencyKey}
                            href={baseHref}
                            monthLabel={formatMonthLabel(base, locale)}
                            value={row.base}
                            viewLabel={t("viewTransactions")}
                          />
                        </TableCell>
                        <TableCell
                          className="text-right font-mono"
                          mobileLabel={formatMonthLabel(compare, locale)}
                        >
                          <CategoryAmount
                            currencyKey={currencyKey}
                            href={compareHref}
                            monthLabel={formatMonthLabel(compare, locale)}
                            value={row.compare}
                            viewLabel={t("viewTransactions")}
                          />
                        </TableCell>
                        <TableCell
                          className="text-right font-mono"
                          mobileLabel={t("change")}
                          mobilePriority
                        >
                          <span className="flex items-center gap-4 sm:justify-end">
                            <ChangeBar delta={row.delta} largest={largestDelta} />
                            <span className="lg:w-40">
                            {row.delta > 0 ? "+" : ""}
                            <ReportAmount
                              value={row.delta}
                              currencyKey={currencyKey}
                            />
                            {row.deltaPct === null ? null : (
                              <span className="text-muted-foreground ml-1 text-xs">
                                {formatPercentage(row.deltaPct / 100, {
                                  maximumFractionDigits: 0,
                                })}
                              </span>
                            )}
                            </span>
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </SimpleTable>
            </div>
        )}
      </div>
    );
  })();

  return (
    <ReportCard
      title={t("title")}
      headerActions={
        <div className="flex w-full items-end gap-2">
          {monthPickers}
          <ExportCsvButton
            requestFn={requestCsv}
            filename={filename}
            format="blob"
            className="mb-1.5"
          />
        </div>
      }
      data-testid="month-comparison-report"
    >
      <div className="flex flex-col gap-6">
        {body}
        {!isPending && !error ? (
          <UnconvertedAmountsNotice
            completeness={data?.completeness}
            className="max-w-prose"
          />
        ) : null}
      </div>
    </ReportCard>
  );
}

function formatRate(
  value: number | null,
  formatPercentage: (
    value: number,
    options?: Intl.NumberFormatOptions,
  ) => string,
  missing: string,
): string {
  return value === null
    ? missing
    : formatPercentage(value, { maximumFractionDigits: 0 });
}

function CategoryAmount({
  currencyKey,
  href,
  monthLabel,
  value,
  viewLabel,
}: {
  currencyKey?: string;
  href: string | null;
  monthLabel: string;
  value: number;
  viewLabel: string;
}) {
  if (!href) return <ReportAmount value={value} currencyKey={currencyKey} />;
  return (
    <Link href={href} className="underline-offset-4 hover:underline">
      <ReportAmount value={value} currencyKey={currencyKey} />
      <span className="sr-only">
        {viewLabel} — {monthLabel}
      </span>
    </Link>
  );
}

/** Which way a category moved and how far, next to the others. The figure beside it says the same. */
function ChangeBar({ delta, largest }: { delta: number; largest: number }) {
  const width = largest > 0 ? (Math.abs(delta) / largest) * 50 : 0;
  return (
    <span
      aria-hidden="true"
      className="relative hidden h-1.5 w-32 shrink-0 lg:block"
    >
      <span className="bg-border absolute inset-y-0 left-1/2 w-px" />
      <span
        className={cn(
          "absolute inset-y-0",
          delta > 0
            ? "bg-chart-1 left-1/2 rounded-r-full"
            : "bg-chart-1/45 right-1/2 rounded-l-full",
        )}
        style={{ width: `${width}%` }}
      />
    </span>
  );
}
