"use client";

import { format, subDays } from "date-fns";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo } from "react";
import { YAxis } from "recharts";

import { AreaLineChartBase } from "@/components/ui/charts/area-line-chart-base";
import { Section } from "@/components/ui/RuledSection";
import { Link } from "@/i18n/navigation";
import useTickerHistoryPrice from "@/lib/api/financial-markets/useTickerHistoryPrice";
import { selectLastClose } from "@/lib/api/financial-markets/useTickerLastClose";
import useTickerQuote from "@/lib/api/financial-markets/useTickerQuote";
import { cn } from "@/lib/utils";
import { getDeltaClassName } from "@/lib/utils/formatCurrency";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import { FinancialAssetLogo } from "../FinancialAssetLogo";
import { Skeleton } from "../ui/skeleton";
import { formatQuotePrice } from "./quote-price";

// Familiar starting points, not a ranking or a recommendation. Prices come
// from the configured market-data source, never from these display labels.
const companies = [
  ["AAPL.US", "Apple"],
  ["MSFT.US", "Microsoft"],
  ["NVDA.US", "NVIDIA"],
  ["AMZN.US", "Amazon"],
  ["GOOGL.US", "Alphabet"],
  ["META.US", "Meta"],
  ["BRK-B.US", "Berkshire Hathaway"],
  ["JPM.US", "JPMorgan Chase"],
  ["V.US", "Visa"],
] as const;

function CompanyRow({ symbol, name }: { symbol: string; name: string }) {
  const t = useTranslations();
  const formatter = useFormatter();
  const formatCurrency = useFormatCurrency();
  const formatPercentage = useFormatPercentage();
  const quote = useTickerQuote(symbol, {
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const from = useMemo(() => format(subDays(new Date(), 30), "yyyy-MM-dd"), []);
  const history = useTickerHistoryPrice(symbol, from, undefined, false, {
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const points = useMemo(
    () =>
      (history.data?.companyHistoricalPrice.data ?? [])
        .filter((point) => Number.isFinite(point.close))
        .toSorted((a, b) => a.date.localeCompare(b.date)),
    [history.data],
  );
  const lastClose = useMemo(() => selectLastClose(points), [points]);
  const chartConfig = useMemo(
    () => ({ close: { label: name, color: "var(--chart-1)" } }),
    [name],
  );
  const prices = points.map((point) => point.close);
  const min = Math.min(...prices),
    max = Math.max(...prices);
  const pad = max === min ? Math.abs(max) * 0.02 || 1 : (max - min) * 0.12;

  const price = quote.data?.price ?? lastClose?.close;
  const change = quote.data?.changePercentage ?? lastClose?.changePercentage;
  const closeDate = quote.data?.price == null ? lastClose?.date : null;

  return (
    <Link
      href={{
        pathname: "/financial-markets/explorer",
        query: { ticker: symbol },
      }}
      className="hover:bg-accent focus-visible:ring-ring border-border flex min-h-16 min-w-0 items-center gap-3 border-b py-3 focus-visible:ring-2 focus-visible:outline-hidden"
    >
      <FinancialAssetLogo symbol={symbol} />
      <div className="min-w-0 flex-1">
        <h3 className="text-foreground truncate text-sm font-medium">
          {quote.data?.name ?? name}
        </h3>
        <p className="text-muted-foreground font-mono text-xs">{symbol}</p>
      </div>
      {/* Its width is kept while the prices load, so the row doesn't shift. */}
      {history.isPending || points.length >= 2 ? (
        <div
          aria-hidden="true"
          inert
          title={t("price-history-1m")}
          className="pointer-events-none h-10 w-20 shrink-0 sm:w-28"
        >
          {points.length >= 2 ? (
            <AreaLineChartBase
              data={points}
              xKey="date"
              series={[{ key: "close", type: "area" }]}
              config={chartConfig}
              className="h-full w-full"
              showGrid={false}
              showXAxis={false}
              showYAxis={false}
              showLegend={false}
              showTooltip={false}
            >
              <YAxis hide domain={[min - pad, max + pad]} />
            </AreaLineChartBase>
          ) : null}
        </div>
      ) : null}
      {quote.isPending ? (
        <Skeleton className="h-5 w-20" />
      ) : price == null ? (
        <p className="text-muted-foreground text-xs">
          {t("market-data-unavailable")}
        </p>
      ) : (
        <div className="shrink-0 text-right">
          <p className="text-foreground font-mono text-sm">
            {formatQuotePrice(
              formatCurrency,
              price,
              quote.data?.currency ?? null,
            )}
          </p>
          {change != null ? (
            <p className={cn("font-mono text-xs", getDeltaClassName(change))}>
              <span className="text-muted-foreground mr-1 font-sans">
                {t("period-1d")}
              </span>
              {formatPercentage(change / 100, {
                maximumFractionDigits: 2,
                minimumFractionDigits: 2,
                signDisplay: "exceptZero",
              })}
            </p>
          ) : null}
          {closeDate ? (
            <p className="text-muted-foreground text-xs">
              {t("last-close-on", {
                date: formatter.dateTime(new Date(closeDate + "T12:00:00Z"), {
                  day: "numeric",
                  month: "short",
                  timeZone: "UTC",
                }),
              })}
            </p>
          ) : null}
        </div>
      )}
    </Link>
  );
}

export function ExplorerCompanyCards() {
  const t = useTranslations();
  return (
    <Section
      id="explorer-companies-title"
      title={t("financial-markets-example-companies")}
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 lg:gap-x-16">
        {companies.map(([symbol, name]) => (
          <CompanyRow key={symbol} symbol={symbol} name={name} />
        ))}
      </div>
    </Section>
  );
}
