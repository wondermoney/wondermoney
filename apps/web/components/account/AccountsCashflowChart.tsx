"use client";

import { useLocale, useTranslations } from "next-intl";
import React from "react";
import colors from "tailwindcss/colors";

import { useFormatReportAmount } from "@/components/reports/primitives/useFormatReportAmount";
import { BarChartBase, niceTicks } from "@/components/ui/charts";
import { AccountCashflow } from "@/lib/api/account/useAccountsCashflow";

import { ChartConfig } from "../ui/chart";

/**
 * The accounts overview's monthly cash flow, labelled with the currency the cash-flow response
 * names (`completeness.currencyCode`, the viewer's own). Without one (an older API) the axis and
 * tooltip show plain figures rather than a symbol the amounts may not be in.
 */
export default function AccountsCashflowChart({
  currencyCode,
  data,
}: {
  currencyCode: string | undefined;
  data: AccountCashflow[];
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatAmount = useFormatReportAmount();
  // A month is labelled by its first day at UTC midnight, so it is read in UTC.
  const monthName = new Intl.DateTimeFormat(locale, {
    month: "short",
    timeZone: "UTC",
  });
  const chartData = data
    .map((item) => ({
      month: monthName.format(new Date(item.date)),
      amount: item.amount,
    }))
    .toReversed();

  // Bars carry magnitude, so the scale has to include zero: left to itself
  // Recharts framed a single -€120 month as -122…-118 and the bar filled the
  // whole canvas with no baseline to read it against.
  const values = chartData.map((item) => item.amount);
  const yTicks = niceTicks(
    Math.min(0, ...values),
    Math.max(0, ...values),
    5,
  );

  const chartConfig = {
    amount: {
      label: t("amount"),
      color: "var(--chart-1)",
    },
  } satisfies ChartConfig;
  const getBarColor = (row: Record<string, unknown>, key: string) =>
    Number(row[key]) >= 0 ? colors.green[600] : "var(--destructive)";

  return (
    <BarChartBase
      data={chartData}
      keys={["amount"]}
      xKey="month"
      config={chartConfig}
      className="h-[300px] md:h-[400px]"
      getBarColor={getBarColor}
      yTicks={yTicks}
      tooltipFormatter={(value) =>
        formatAmount(Number(value), currencyCode, {
          notation: "standard",
          maximumFractionDigits: 0,
        })
      }
      yFormatter={(value) =>
        formatAmount(Number(value), currencyCode, {
          notation: "standard",
          maximumFractionDigits: 0,
        })
      }
    />
  );
}
