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
import { getAccountChartCurrencyCode } from "@/lib/account/account-display-logic";
import { mergeForecastIntoChartData } from "@/lib/account/account-forecast-chart-data";
import {
  buildAccountTransactionsChartData,
  type ChartAccountBalance,
} from "@/lib/account/account-transactions-chart-data";
import type { ForecastPoint } from "@/lib/api/account/useAccountForecast";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { localCalendarDay } from "@/lib/utils/transaction-date";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

import type { ChartConfig } from "../ui/chart";

interface AccountTransactionsLineChartProps {
  /**
   * Every account the chart sums, with its balance: one with no row among `transactions`
   * counts at that balance at every point. Leave it out to sum only the rows' accounts.
   */
  accounts?: readonly ChartAccountBalance[];
  /** The chart's currency; required when `transactions` may be empty. */
  currencyCode?: string;
  /** The account's projected daily balances; drawn dashed after today when in the chart's currency. */
  forecast?: { currency: string; points: ForecastPoint[] } | null;
  transactions: Transaction[];
  fromDate?: Date;
  toDate?: Date;
}

const AccountTransactionsChart: React.FC<AccountTransactionsLineChartProps> =
  React.memo(
    ({
      accounts,
      currencyCode: displayCurrencyCode,
      forecast,
      transactions,
      fromDate,
      toDate,
    }) => {
      const t = useTranslations();
      const { formatChartDate } = useChartFormatters();
      const formatCurrency = useFormatCurrency();
      const currencyCode = useMemo(
        () =>
          getAccountChartCurrencyCode(
            transactions[0]?.accountKey.currencyKey.code ?? "EUR",
            displayCurrencyCode,
          ),
        [displayCurrencyCode, transactions],
      );
      const chartData = useMemo(
        () =>
          mergeForecastIntoChartData(
            buildAccountTransactionsChartData({
              transactions,
              accounts,
              fromDate,
              toDate,
            }),
            forecast,
            currencyCode,
          ).map((point) => ({ ...point, x: localCalendarDay(point.x) })),
        [transactions, accounts, fromDate, toDate, forecast, currencyCode],
      );
      const xTicks = useMemo(
        () =>
          pickDateAxisTicks(
            chartData.map((point) => point.x),
            6,
          ),
        [chartData],
      );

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
          barKeys={["dailyAmount"]}
          signedBarKeys={["dailyAmount"]}
          lineKeys={["projectedBalance"]}
          dashedLineKeys={["projectedBalance"]}
          data={chartData}
          config={chartConfig}
          className="h-[300px] md:h-[400px]"
          yFormatter={(value) =>
            formatCurrency(Number(value), currencyCode, {
              maximumFractionDigits: 0,
            })
          }
          xFormatter={(value) =>
            formatChartDate(value as string | number | Date)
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

AccountTransactionsChart.displayName = "AccountTransactionsChart";

export default AccountTransactionsChart;
