"use client";

import { useTranslations } from "next-intl";

import { MarketDataNotCovered } from "@/components/financial-market/MarketDataNotCovered";
import { MarketPanel } from "@/components/financial-market/MarketPanel";
import type { ChartConfig } from "@/components/ui/chart";
import {
  BarChartBase,
  niceTicks,
  useChartFormatters,
} from "@/components/ui/charts";
import { Spinner } from "@/components/ui/Spinner";
import { Text } from "@/components/ui/Typography";
import { isMarketDataNotCovered } from "@/lib/api/financial-markets/market-data-coverage";
import useTickerFinancials from "@/lib/api/financial-markets/useTickerFinancials";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

interface FinancialMarketsTickerFinancialsProps {
  ticker: string;
}

const FinancialMarketsTickerFinancials: React.FC<
  FinancialMarketsTickerFinancialsProps
> = ({ ticker }) => {
  const t = useTranslations();
  const { formatCompactCurrency } = useChartFormatters();
  const { data, isLoading, isError, error } = useTickerFinancials(ticker, {
    select: (data) => ({
      currency: data.currency ?? "USD",
      companyFinancials:
        data?.companyFinancials?.slice().reverse().slice(0, 5) ?? [],
    }),
  });
  const formatCurrency = useFormatCurrency();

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
    return <MarketDataNotCovered title={t("financials")} />;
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

  const chartConfig: ChartConfig = {
    revenue: { label: t("revenue"), color: "var(--chart-1)" },
    netIncome: { label: t("net-income"), color: "var(--chart-2)" },
  };

  if (data.companyFinancials.length === 0) {
    return (
      <MarketPanel title={t("financials")}>
        <div>
          <Text variant="smallText" className="text-muted-foreground">
            {t("financial-markets-no-financials-data")}
          </Text>
        </div>
      </MarketPanel>
    );
  }

  const interval = data.companyFinancials.reduce(
    (acc, item) => ({
      minValue: Math.min(acc.minValue, item.netIncome ?? 0, item.revenue ?? 0),
      maxValue: Math.max(acc.maxValue, item.netIncome ?? 0, item.revenue ?? 0),
    }),
    { minValue: 0, maxValue: 0 },
  );

  return (
    <MarketPanel title={t("financials")}>
      <BarChartBase
        data={data.companyFinancials}
        xKey="calendarYear"
        keys={["revenue", "netIncome"]}
        config={chartConfig}
        className="h-[300px] md:h-[300px]"
        xMinTickGap={8}
        yTicks={niceTicks(interval.minValue, interval.maxValue)}
        yFormatter={(value) => formatCompactCurrency(value, data.currency)}
        tooltipValueFormatter={(value) =>
          value == null
            ? t("unavailable")
            : formatCurrency(Number(value), data.currency)
        }
      />
    </MarketPanel>
  );
};

export default FinancialMarketsTickerFinancials;
