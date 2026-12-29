"use client";

import { format } from "date-fns";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Minus,
  TrendingUp,
} from "lucide-react";
import { useTranslations } from "next-intl";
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
import { REPORT_TABLE_CLASS } from "@/components/reports/primitives/ReportCard";
import { Colon } from "@/components/ui/Marks";
import {
  SimpleTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import usePortfolioPerformance, {
  getPortfolioPerformance,
} from "@/lib/api/reports/portfolioPerformance";
import { reportCurrencyCode } from "@/lib/api/reports/report-currency";
import { cn } from "@/lib/utils";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import {
  portfolioPerformanceFilters,
  sortByAbsoluteChangeDesc,
  totalPortfolioPerformance,
} from "./portfolio-performance";

/** A value the API could not know (no snapshot) reads as an em dash, never 0. */
function OptionalAmount({
  value,
  currencyKey,
  unknownLabel,
}: {
  value: number | null;
  currencyKey?: string;
  unknownLabel: string;
}) {
  if (value === null) {
    return (
      <span className="text-muted-foreground" aria-label={unknownLabel}>
        —
      </span>
    );
  }
  return <ReportAmount value={value} currencyKey={currencyKey} />;
}

function ChangeCell({
  change,
  changePercent,
  currencyKey,
  unknownLabel,
}: {
  change: number | null;
  changePercent: number | null;
  currencyKey?: string;
  unknownLabel: string;
}) {
  if (change === null) {
    return (
      <OptionalAmount
        value={null}
        currencyKey={currencyKey}
        unknownLabel={unknownLabel}
      />
    );
  }
  return (
    <div className="flex flex-col items-start gap-0.5 sm:items-end">
      <span className="font-mono text-xl font-semibold whitespace-nowrap tabular-nums sm:text-sm sm:font-normal">
        {change > 0 ? "+" : ""}
        <ReportAmount value={change} currencyKey={currencyKey} />
      </span>
      <ReportTrendIndicator
        value={change}
        percentage={changePercent ?? undefined}
        className="text-xs"
      />
    </div>
  );
}

/**
 * A period return in percent. The sign and the chevron say which way it went,
 * the colour only whether that is good; a yearly rate says so underneath.
 */
function ReturnCell({
  value,
  annualized = false,
  unknownLabel,
}: {
  value: number | null;
  annualized?: boolean;
  unknownLabel: string;
}) {
  const t = useTranslations("reports.reports.portfolioPerformance");
  const formatPercentage = useFormatPercentage();
  if (value === null) {
    return (
      <span className="text-muted-foreground" aria-label={unknownLabel}>
        —
      </span>
    );
  }
  const Icon = value === 0 ? Minus : value > 0 ? ChevronUp : ChevronDown;
  return (
    <div className="flex flex-col items-start gap-0.5 sm:items-end">
      <span
        className={cn(
          "inline-flex items-center gap-1 font-mono whitespace-nowrap tabular-nums",
          value === 0
            ? "text-muted-foreground"
            : value > 0
              ? "text-success-text"
              : "text-destructive-text",
        )}
      >
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        {formatPercentage(value / 100, {
          maximumFractionDigits: 2,
          signDisplay: "exceptZero",
        })}
      </span>
      {annualized ? (
        <span className="text-muted-foreground text-xs">{t("perYear")}</span>
      ) : null}
    </div>
  );
}

export function PortfolioPerformanceReport() {
  const t = useTranslations("reports.reports.portfolioPerformance");
  const tCommon = useTranslations("reports.common");
  const { filters: reportFilters } = useReportFilters();
  const filters = useMemo(
    () => portfolioPerformanceFilters(reportFilters),
    [reportFilters],
  );
  const { data, isLoading, error, refetch } = usePortfolioPerformance(filters);
  // An older API names the currency only on each row, which is the viewer's on every one.
  const currencyKey = reportCurrencyCode(data) ?? data?.data[0]?.currency;

  const rows = data?.data ?? [];
  const sortedRows = [...rows].sort(sortByAbsoluteChangeDesc);
  const totals = data?.totals ?? totalPortfolioPerformance(rows);
  const unknownLabel = t("unknownValue");
  // Contributions and dividends are unknown only when a trade or payout has no exchange rate.
  const noRateLabel = t("noExchangeRate");
  const returnUnavailableLabel = t("returnUnavailable");
  // A holding with no current price is left out of the live end value, so
  // the API measures no change or return against it.
  const noPriceLabel = t("noCurrentPrice");
  const csvFilename = `reports/portfolio-performance-${format(new Date(), "yyyy-MM-dd")}`;

  const requestCsv = useMemo(
    () => async () => getPortfolioPerformance({ ...filters, format: "csv" }),
    [filters],
  );

  const headerActions = (
    <ExportCsvButton
      requestFn={requestCsv}
      filename={csvFilename}
      format="blob"
    />
  );

  if (isLoading) {
    return (
      <ReportCard
        title={t("title")}
        subtitle={t("subtitle")}
        data-testid="portfolio-performance-report"
      >
        <ReportLoadingSkeleton kind="table" />
      </ReportCard>
    );
  }

  if (error) {
    return (
      <ReportCard
        title={t("title")}
        subtitle={t("subtitle")}
        data-testid="portfolio-performance-report"
      >
        <ReportErrorState
          icon={AlertCircle}
          error={error}
          title={tCommon("error")}
          description={tCommon("errorDescription")}
          retryLabel={tCommon("retry")}
          onRetry={() => refetch()}
        />
      </ReportCard>
    );
  }

  if (rows.length === 0) {
    return (
      <ReportCard
        title={t("title")}
        subtitle={t("subtitle")}
        headerActions={headerActions}
        data-testid="portfolio-performance-report"
      >
        <ReportEmptyState
          icon={TrendingUp}
          title={t("noData.title")}
          description={t("noData.description")}
        />
      </ReportCard>
    );
  }

  return (
    <ReportCard
      title={t("title")}
      subtitle={t("subtitle")}
      headerActions={headerActions}
      data-testid="portfolio-performance-report"
    >
      <div className="overflow-x-auto">
        <SimpleTable
          mobileCards
          className={cn(
            REPORT_TABLE_CLASS,
            "max-sm:[&_tbody_td:first-child]:text-base max-sm:[&_tbody_td:first-child]:font-semibold max-sm:[&_tbody_tr]:gap-y-4 max-sm:[&_tbody_tr]:border-b max-sm:[&_tbody_tr]:py-4",
          )}
        >
          <TableHeader>
            <TableRow>
              <TableHead>{t("portfolio")}</TableHead>
              <TableHead className="text-right">{t("startValue")}</TableHead>
              <TableHead className="text-right">
                {t("netContributions")}
              </TableHead>
              <TableHead className="text-right">{t("change")}</TableHead>
              <TableHead className="text-right">{t("dividends")}</TableHead>
              <TableHead className="text-right">{t("endValue")}</TableHead>
              <TableHead className="text-right">{t("timeWeighted")}</TableHead>
              <TableHead className="text-right">{t("moneyWeighted")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedRows.map((row) => (
              <TableRow key={row.portfolioKey}>
                <TableCell>
                  <div className="flex flex-col gap-0.5">
                    <span>{row.name}</span>
                    {row.isComplete === false ? (
                      <span className="text-muted-foreground text-xs">
                        {noPriceLabel}
                      </span>
                    ) : null}
                    {row.missingSnapshotDates.length > 0 ? (
                      <span className="text-muted-foreground text-xs">
                        {t("missingSnapshots", {
                          count: row.missingSnapshotDates.length,
                        })}
                      </span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell
                  className="text-right font-mono"
                  mobileLabel={t("startValue")}
                >
                  <OptionalAmount
                    value={row.startValue}
                    currencyKey={currencyKey}
                    unknownLabel={unknownLabel}
                  />
                </TableCell>
                <TableCell
                  className="text-right font-mono"
                  mobileLabel={t("netContributions")}
                >
                  <OptionalAmount
                    value={row.netContributions}
                    currencyKey={currencyKey}
                    unknownLabel={noRateLabel}
                  />
                </TableCell>
                <TableCell
                  className="text-right max-sm:col-span-1"
                  mobileLabel={t("change")}
                  mobilePriority
                >
                  <ChangeCell
                    change={row.change}
                    changePercent={row.changePercent}
                    currencyKey={currencyKey}
                    unknownLabel={
                      row.isComplete === false ? noPriceLabel : unknownLabel
                    }
                  />
                </TableCell>
                <TableCell
                  className="text-right font-mono"
                  mobileLabel={t("dividends")}
                >
                  <OptionalAmount
                    value={row.dividends}
                    currencyKey={currencyKey}
                    unknownLabel={noRateLabel}
                  />
                </TableCell>
                <TableCell
                  className="text-right font-mono max-sm:col-span-1 max-sm:text-xl max-sm:font-semibold"
                  mobileLabel={t("endValue")}
                  mobilePriority
                >
                  <OptionalAmount
                    value={row.endValue}
                    currencyKey={currencyKey}
                    unknownLabel={unknownLabel}
                  />
                </TableCell>
                <TableCell
                  className="text-right"
                  mobileLabel={t("timeWeighted")}
                >
                  <ReturnCell
                    value={row.timeWeightedReturn}
                    unknownLabel={
                      row.isComplete === false
                        ? noPriceLabel
                        : returnUnavailableLabel
                    }
                  />
                </TableCell>
                <TableCell
                  className="text-right"
                  mobileLabel={t("moneyWeighted")}
                >
                  <ReturnCell
                    value={row.moneyWeightedReturn}
                    annualized={row.moneyWeightedReturnAnnualized}
                    unknownLabel={
                      row.isComplete === false
                        ? noPriceLabel
                        : returnUnavailableLabel
                    }
                  />
                </TableCell>
              </TableRow>
            ))}
            {rows.length > 1 && (
              <TableRow className="font-medium">
                <TableCell>{t("total")}</TableCell>
                <TableCell
                  className="text-right font-mono"
                  mobileLabel={t("startValue")}
                >
                  <OptionalAmount
                    value={totals.startValue}
                    currencyKey={currencyKey}
                    unknownLabel={unknownLabel}
                  />
                </TableCell>
                <TableCell
                  className="text-right font-mono"
                  mobileLabel={t("netContributions")}
                >
                  <OptionalAmount
                    value={totals.netContributions}
                    currencyKey={currencyKey}
                    unknownLabel={noRateLabel}
                  />
                </TableCell>
                <TableCell
                  className="text-right max-sm:col-span-1"
                  mobileLabel={t("change")}
                  mobilePriority
                >
                  <ChangeCell
                    change={totals.change}
                    changePercent={totals.changePercent}
                    currencyKey={currencyKey}
                    unknownLabel={
                      totals.isComplete ? unknownLabel : noPriceLabel
                    }
                  />
                </TableCell>
                <TableCell
                  className="text-right font-mono"
                  mobileLabel={t("dividends")}
                >
                  <OptionalAmount
                    value={totals.dividends}
                    currencyKey={currencyKey}
                    unknownLabel={noRateLabel}
                  />
                </TableCell>
                <TableCell
                  className="text-right font-mono max-sm:col-span-1 max-sm:text-xl max-sm:font-semibold"
                  mobileLabel={t("endValue")}
                  mobilePriority
                >
                  <OptionalAmount
                    value={totals.endValue}
                    currencyKey={currencyKey}
                    unknownLabel={
                      totals.isComplete ? unknownLabel : noPriceLabel
                    }
                  />
                </TableCell>
                {/* A household rate needs every portfolio's cash flows, not
                    their rates: averaging rows would state a figure nobody earned. */}
                <TableCell
                  className="text-right"
                  mobileLabel={t("timeWeighted")}
                >
                  <ReturnCell value={null} unknownLabel={t("notCombined")} />
                </TableCell>
                <TableCell
                  className="text-right"
                  mobileLabel={t("moneyWeighted")}
                >
                  <ReturnCell value={null} unknownLabel={t("notCombined")} />
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </SimpleTable>
      </div>
      <dl className="text-muted-foreground mt-4 flex flex-col gap-1 text-xs">
        <div>
          <dt className="text-foreground inline font-medium">
            {t("timeWeighted")}<Colon />
          </dt>{" "}
          <dd className="inline">{t("timeWeightedDescription")}</dd>
        </div>
        <div>
          <dt className="text-foreground inline font-medium">
            {t("moneyWeighted")}<Colon />
          </dt>{" "}
          <dd className="inline">{t("moneyWeightedDescription")}</dd>
        </div>
      </dl>
    </ReportCard>
  );
}
