"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { Colon } from "@/components/ui/Marks";
import type { ForecastSeries } from "@/lib/api/account/useAccountForecast";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

interface AccountForecastCalloutProps {
  days: number;
  series: ForecastSeries;
}

/**
 * The lowest projected balance in the window, beside the balance chart.
 *
 * One line under the chart that draws it: the figure in the series' own currency and its day. When the account has no balance to start from, it says so instead of
 * drawing a zero.
 */
export default function AccountForecastCallout({
  days,
  series,
}: AccountForecastCalloutProps) {
  const t = useTranslations();
  const formatShortDate = useFormatShortDate();

  if (!series.lowPoint || series.openingBalance == null) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("forecast.unavailable")}
      </p>
    );
  }

  return (
    <p className="text-muted-foreground text-sm">
      {t("forecast.lowPoint", { days })}
      <Colon />{" "}
      <Amount
        value={series.lowPoint.balance}
        currency={series.currency}
        className="text-foreground font-mono"
      />
      {", "}
      {formatShortDate(
        transactionDisplayDate(`${series.lowPoint.date}T00:00:00.000Z`),
      )}
    </p>
  );
}
