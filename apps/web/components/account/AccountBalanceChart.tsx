"use client";

import * as changeCase from "change-case";
import { useTranslations } from "next-intl";
import React, { useMemo } from "react";

import { Amount } from "@/components/ui/Amount";
import {
  ComposedAreaBarChartBase,
  useChartFormatters,
} from "@/components/ui/charts";
import { pickDateAxisTicks } from "@/components/ui/charts/chart-axis";
import {
  balanceSeriesChartData,
  mergeForecastIntoChartData,
} from "@/lib/account/account-forecast-chart-data";
import type { ForecastPoint } from "@/lib/api/account/useAccountForecast";
import type { BalanceSeriesPoint } from "@/lib/api/account/useBalanceSeries";
import { localCalendarDay } from "@/lib/utils/transaction-date";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

import type { ChartConfig } from "../ui/chart";

interface AccountBalanceChartProps {
  /** The chart's currency: the series' own (`GET /v1/account/balance-series`). */
  currencyCode: string;
  /** The account's projected daily balances; drawn dashed after today when in the chart's currency. */
  forecast?: { currency: string; points: ForecastPoint[] } | null;
  /** One point per day, oldest first, from the API. */
  points: readonly BalanceSeriesPoint[];
  /**
   * The balance alone, sized by `className`, for the lead of an overview: no
   * daily bars, and an axis short enough to sit beside the figure.
   */
  compact?: boolean;
  className?: string;
}

const AccountBalanceChart: React.FC<AccountBalanceChartProps> = React.memo(
  ({ currencyCode, forecast, points, compact = false, className }) => {
    const t = useTranslations();
    const { formatChartDate, formatChartMonth } = useChartFormatters();
    const formatCurrency = useFormatCurrency();
    const chartData = useMemo(
      () =>
        mergeForecastIntoChartData(
          balanceSeriesChartData(points),
          forecast,
          currencyCode,
        ).map((point) => ({ ...point, x: localCalendarDay(point.x) })),
      [points, forecast, currencyCode],
    );
    const xTicks = useMemo(
      () =>
        pickDateAxisTicks(
          chartData.map((point) => point.x),
          compact ? 4 : 6,
        ),
      [chartData, compact],
    );

    // Beside the figure, a range of months is dated by month, not by day.
    const spansMonths = compact && chartData.length > 62;

    const chartConfig: ChartConfig = useMemo(
      () => ({
        balance: {
          label: t("balance"),
          color: "var(--chart-1)",
        },
        projectedBalance: {
          label: t("projected-balance"),
          color: "var(--chart-1)",
        },
        dailyAmount: {
          label: t("daily-amount"),
          color: "var(--muted-foreground)",
        },
      }),
      [t],
    );

    return (
      <ComposedAreaBarChartBase
        xKey="x"
        xTicks={xTicks}
        areaKeys={["balance"]}
        barKeys={compact ? [] : ["dailyAmount"]}
        signedBarKeys={["dailyAmount"]}
        lineKeys={["projectedBalance"]}
        dashedLineKeys={["projectedBalance"]}
        data={chartData}
        config={chartConfig}
        className={className ?? "h-[300px] md:h-[400px]"}
        showLegend={!compact}
        yFormatter={(value) =>
          formatCurrency(Number(value), currencyCode, {
            maximumFractionDigits: 0,
            ...(compact ? { notation: "compact" } : {}),
          })
        }
        xFormatter={(value) =>
          spansMonths
            ? formatChartMonth(value as string | number | Date)
            : formatChartDate(value as string | number | Date)
        }
        tooltipFormatter={(value, name, item) => (
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{
                  backgroundColor:
                    item.color || item.payload?.fill || "var(--chart-1)",
                }}
              />
              <span className="text-muted-foreground">
                {t(changeCase.kebabCase(String(name)))}
              </span>
            </div>
            <span className="font-mono font-medium tabular-nums">
              <Amount value={Number(value)} currency={currencyCode} />
            </span>
          </div>
        )}
      />
    );
  },
);

AccountBalanceChart.displayName = "AccountBalanceChart";

export default AccountBalanceChart;
