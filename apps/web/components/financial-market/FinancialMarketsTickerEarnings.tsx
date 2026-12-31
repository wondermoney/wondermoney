"use client";

import { getQuarter, parseISO, subQuarters } from "date-fns";
import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";
import { useMemo } from "react";

import { MarketDataNotCovered } from "@/components/financial-market/MarketDataNotCovered";
import { MarketPanel } from "@/components/financial-market/MarketPanel";
import { type ChartConfig, ChartTooltip } from "@/components/ui/chart";
import {
  niceTicks,
  ScatterChartBase,
  useChartFormatters,
} from "@/components/ui/charts";
import { Spinner } from "@/components/ui/Spinner";
import { Text } from "@/components/ui/Typography";
import { isMarketDataNotCovered } from "@/lib/api/financial-markets/market-data-coverage";
import useTickerEarnings from "@/lib/api/financial-markets/useTickerEarnings";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

interface FinancialMarketsTickerEarningsProps {
  ticker: string;
}

type EarningsTooltipContent = ComponentProps<typeof ChartTooltip>["content"];

const FinancialMarketsTickerEarnings: React.FC<
  FinancialMarketsTickerEarningsProps
> = ({ ticker }) => {
  const t = useTranslations();
  const { data, isLoading, isError, error } = useTickerEarnings(ticker, {
    select: (data) => ({
      currency: data.currency ?? "USD",
      companyEarnings: (data?.companyEarnings ?? [])
        .slice()
        .reverse()
        .slice(0, 6)
        .map((d) => {
          const quarter = d.periodEnd
            ? parseISO(d.periodEnd)
            : subQuarters(parseISO(d.date), 1);
          const quarterStr = `Q${getQuarter(quarter)}`;
          const yearStr = quarter.getFullYear().toString().slice(2);
          return { ...d, date: `${quarterStr} ${yearStr}` };
        }),
    }),
  });

  const chartData = useMemo(
    () =>
      data?.companyEarnings.map((item) => ({
        date: item.date,
        actual: item.epsActual ?? undefined,
        expected: item.epsEstimated ?? undefined,
      })) ?? [],
    [data],
  );

  const chartConfig = useMemo<ChartConfig>(
    () => ({
      actual: { label: t("actual"), color: "var(--chart-1)" },
      expected: { label: t("expected"), color: "var(--chart-2)" },
    }),
    [t],
  );
  const formatCurrency = useFormatCurrency();
  const { formatCompactCurrency } = useChartFormatters();

  if (isLoading) {
    return (
      <MarketPanel>
        <div className="flex min-h-50 items-center justify-center">
          <Spinner />
        </div>
      </MarketPanel>
    );
  }

  if (isMarketDataNotCovered(error)) {
    return <MarketDataNotCovered title={t("earnings")} />;
  }

  if (isError || !data) {
    return (
      <MarketPanel>
        <Text variant="smallText" className="text-muted-foreground">
          {t("market-data-unavailable")}
        </Text>
      </MarketPanel>
    );
  }

  if (data.companyEarnings.length === 0) {
    return (
      <MarketPanel title={t("earnings")}>
        <div>
          <Text variant="smallText" className="text-muted-foreground">
            {t("financial-markets-no-earnings-data")}
          </Text>
        </div>
      </MarketPanel>
    );
  }

  const knownValues = data.companyEarnings.flatMap((item) =>
    [item.epsActual, item.epsEstimated].filter((v): v is number => v != null),
  );
  const minValue = knownValues.length ? Math.min(0, ...knownValues) : 0;
  const maxValue = knownValues.length ? Math.max(0, ...knownValues) : 0;

  const renderTooltip: EarningsTooltipContent = ({ active, payload }) => {
    if (!active || !payload?.length) return null;

    const row = payload[0].payload as {
      date: string;
      actual?: number;
      expected?: number;
    };

    return (
      <div className="border-border/50 bg-background min-w-[10rem] rounded-lg border px-3 py-2 text-xs shadow-lg">
        <div className="mb-2 font-medium">{row.date}</div>
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">{t("actual")}</span>
            <span className="font-mono font-medium tabular-nums">
              {row.actual == null
                ? t("unavailable")
                : formatCurrency(row.actual, data.currency)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">{t("expected")}</span>
            <span className="font-mono font-medium tabular-nums">
              {row.expected == null
                ? t("unavailable")
                : formatCurrency(row.expected, data.currency)}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <MarketPanel title={t("earnings")}>
      <ScatterChartBase
        data={chartData}
        xKey="date"
        series={[{ key: "actual" }, { key: "expected" }]}
        config={chartConfig}
        className="h-[300px] md:h-[300px]"
        yTicks={niceTicks(minValue, maxValue)}
        yFormatter={(value) => formatCompactCurrency(value, data.currency)}
        tooltipContent={renderTooltip}
      />
    </MarketPanel>
  );
};

export default FinancialMarketsTickerEarnings;
