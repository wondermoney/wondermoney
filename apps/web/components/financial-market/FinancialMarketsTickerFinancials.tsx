"use client";

import { useTranslations } from "next-intl";

import { MarketDataNotCovered } from "@/components/financial-market/MarketDataNotCovered";
import { MarketPanel } from "@/components/financial-market/MarketPanel";
import type { ChartConfig } from "@/components/ui/chart";
import {
  BarChartBase,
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
      companyFinancials: data?.companyFinancials?.slice().reverse().slice(0, 5) ?? [],
    }),
  });
  const formatCurrency = useFormatCurrency();

  if (isLoading) {
    return (
      <MarketPanel>
<div className="flex min-h-50 items-center justify-center"><Spinner /></div>
</MarketPanel>
    );
  }

  // Not an outage: this capability is outside the current market-data plan and
  // the API says so with a 404.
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
      minValue: Math.min(acc.minValue, item.netIncome, item.revenue),
      maxValue: Math.max(acc.maxValue, item.netIncome, item.revenue),
    }),
    { minValue: 0, maxValue: 0 },
  );

  return (
    <MarketPanel title={t("financials")}>
      <div className="flex h-[300px] w-full items-center justify-center">
        <BarChartBase
          data={data.companyFinancials}
          xKey="calendarYear"
          keys={["revenue", "netIncome"]}
          config={chartConfig}
          className="h-[300px]"
          yDomain={[interval.minValue, interval.maxValue]}
          yFormatter={(value) => formatCompactCurrency(value, "USD")}
          tooltipValueFormatter={(value) => formatCurrency(Number(value), "USD")}
        />
      </div>
    </MarketPanel>
  );
};

export default FinancialMarketsTickerFinancials;
