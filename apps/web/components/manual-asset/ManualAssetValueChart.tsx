"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";

import { Amount } from "@/components/ui/Amount";
import type { ChartConfig } from "@/components/ui/chart";
import { AreaLineChartBase } from "@/components/ui/charts/area-line-chart-base";
import { LEAD_CHART_CLASS } from "@/components/ui/PageLead";
import { calendarDay, type ValuePoint } from "@/lib/manual-assets/asset-view";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

/**
 * The asset's value over time, in its own currency. Without a growth rule the
 * line steps on each valuation; with one it moves between them.
 */
export default function ManualAssetValueChart({
  history,
  currency,
  stepped,
}: {
  history: ValuePoint[];
  currency: string;
  stepped: boolean;
}) {
  const t = useTranslations("assets.detail.history");
  const formatCurrency = useFormatCurrency();
  const formatShortDate = useFormatShortDate();

  const data = useMemo(
    () => history.map(({ date, value }) => ({ time: Date.parse(date), value })),
    [history],
  );
  const config = useMemo<ChartConfig>(
    () => ({
      value: { label: t("seriesLabel"), color: "var(--color-chart-1)" },
    }),
    [t],
  );

  return (
    <AreaLineChartBase
      data={data}
      xKey="time"
      xType="number"
      xFormatter={(time) => {
        if (typeof time !== "number" || !Number.isFinite(time)) return "";
        return formatShortDate(calendarDay(new Date(time).toISOString()), {
          alwaysShowYear: true,
        });
      }}
      series={[
        {
          key: "value",
          type: "area",
          curve: stepped ? "stepAfter" : "monotone",
        },
      ]}
      config={config}
      className={`${LEAD_CHART_CLASS} aspect-auto w-full`}
      yFormatter={(value) =>
        formatCurrency(value, currency, {
          notation: "compact",
          maximumFractionDigits: 1,
        })
      }
      tooltipValueFormatter={(value) => (
        <Amount
          value={Number(value)}
          currency={currency}
          className="font-mono whitespace-nowrap"
        />
      )}
    />
  );
}
