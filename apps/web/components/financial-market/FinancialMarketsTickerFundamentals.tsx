"use client";

import { useLocale, useTranslations } from "next-intl";

import { MarketDataNotCovered } from "@/components/financial-market/MarketDataNotCovered";
import { MarketPanel } from "@/components/financial-market/MarketPanel";
import { Amount } from "@/components/ui/Amount";
import { Spinner } from "@/components/ui/Spinner";
import { Text } from "@/components/ui/Typography";
import { isMarketDataNotCovered } from "@/lib/api/financial-markets/market-data-coverage";
import useTickerFundamentals from "@/lib/api/financial-markets/useTickerFundamentals";
import useTickerInfo from "@/lib/api/financial-markets/useTickerInfo";
import useTickerPriceStatistics from "@/lib/api/financial-markets/useTickerPriceStatistics";
import { getDeltaClassName } from "@/lib/utils/formatCurrency";
import { unitPriceDigits } from "@/lib/utils/unitPriceDigits";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useFormatNumber } from "@/lib/utils/useFormatNumber";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";


interface FinancialMarketsTickerFundamentalsProps {
  ticker: string;
}

// The provider occasionally returns a non-empty but unparseable `nextEarningsDate`.
// A bare `Intl.DateTimeFormat().format(new Date(bad))` throws `RangeError: Invalid time
// value` mid-render — which, unguarded, takes down the whole fundamentals card. Guard the
// parse and fall back to "-" so a bad date degrades gracefully instead of throwing.
function formatEarningsDate(
  value: string | null | undefined,
  locale: string,
): string {
  if (!value) return "-";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "-";
  // Locale is passed in rather than left `undefined`, which would resolve
  // to the runtime's rather than the reader's.
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function MetricRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="border-border flex w-full items-baseline justify-between gap-4 border-b py-3">
      <Text variant="smallText" className="text-muted-foreground">
        {label}
      </Text>
      <Text
        variant="smallText"
        className="text-foreground whitespace-nowrap font-mono"
      >
        {value}
      </Text>
    </div>
  );
}

const FinancialMarketsTickerFundamentals: React.FC<
  FinancialMarketsTickerFundamentalsProps
> = ({ ticker }) => {
  const t = useTranslations();
  const formatPercentage = useFormatPercentage();
  const formatNumber = useFormatNumber();
  const formatCurrency = useFormatCurrency();
  const locale = useLocale();
  const {
    data: fundamentalsData,
    isLoading: isLoadingFundamentalsData,
    isError: isFundamentalsError,
    error: fundamentalsError,
  } = useTickerFundamentals(ticker);
  const {
    data: infoData,
    isLoading: isLoadingInfoData,
    isError: isInfoError,
  } = useTickerInfo(ticker);
  // Without a provider for them, or without figures for this symbol, the panel
  // falls back to the statistics a year of end-of-day prices can answer on its
  // own rather than rendering an empty box.
  const isFundamentalsNotCovered = isMarketDataNotCovered(fundamentalsError);
  const { statistics, isLoading: isLoadingStatistics } = useTickerPriceStatistics(
    ticker,
    { enabled: isFundamentalsNotCovered },
  );

  if (
    isLoadingInfoData ||
    isLoadingFundamentalsData ||
    (isFundamentalsNotCovered && isLoadingStatistics)
  ) {
    return (
      <MarketPanel>
<div className="flex min-h-50 items-center justify-center"><Spinner /></div>
</MarketPanel>
    );
  }

  if (isFundamentalsNotCovered) {
    const currency = infoData?.companyInformation?.currency;

    if (!statistics) {
      return <MarketDataNotCovered title={t("key-statistics")} />;
    }

    return (
      <MarketPanel title={t("key-statistics")}>
        <div className="flex flex-col">
          <MetricRow
            label={t("last-close")}
            value={<Amount
                  value={statistics.lastClose}
                  currency={currency}
                  {...unitPriceDigits(statistics.lastClose, currency)}
                />}
          />
          <MetricRow
            label={t("52-week-range")}
            value={
              <>
                <Amount
                  value={statistics.yearLow}
                  currency={currency}
                  {...unitPriceDigits(statistics.yearLow, currency)}
                />
                {" – "}
                <Amount
                  value={statistics.yearHigh}
                  currency={currency}
                  {...unitPriceDigits(statistics.yearHigh, currency)}
                />
              </>
            }
          />
          <MetricRow
            label={t("avg-volume")}
            value={
              statistics.averageVolume != null
                ? formatNumber(Math.round(statistics.averageVolume))
                : "-"
            }
          />
          <MetricRow
            label={t("change-1y")}
            value={
              statistics.yearChangePercentage != null ? (
                <span
                  className={getDeltaClassName(statistics.yearChangePercentage)}
                >
                  {formatPercentage(
                    statistics.yearChangePercentage / 100,
                    {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                    signDisplay: "exceptZero",
                  },
                  )}
                </span>
              ) : (
                "-"
              )
            }
          />
          <Text
            variant="smallText"
            className="text-muted-foreground mt-3 text-xs text-pretty"
          >
            {t("key-statistics-basis", { count: statistics.sessions })}
          </Text>
        </div>
      </MarketPanel>
    );
  }

  if (isFundamentalsError || isInfoError || !fundamentalsData || !infoData) {
    return (
      <MarketPanel>
        <Text variant="smallText" className="text-muted-foreground">
          {t("market-data-unavailable")}
        </Text>
      </MarketPanel>
    );
  }

  const { quote, metrics } = fundamentalsData.fundamentals;
  const currency = infoData.companyInformation?.currency;

  return (
    <MarketPanel title={t("fundamentals")}>
      <div className="flex flex-col">
        <MetricRow
          label={t("market-cap")}
          value={
            quote.marketCap != null
              ? formatNumber(quote.marketCap, {
                  notation: "compact",
                  maximumFractionDigits: 1,
                })
              : "-"
          }
        />
        {/* A ReactNode, not JSX interpolated into a template literal, which
            would render the markup as text: `$<Amount value={quote.yearLow} .../>`. */}
        <MetricRow
          label={t("52-week-range")}
          value={
            quote.yearLow != null && quote.yearHigh != null ? (
              <>
                <Amount
                  value={quote.yearLow}
                  currency={currency}
                  {...unitPriceDigits(quote.yearLow, currency)}
                />
                {" – "}
                <Amount
                  value={quote.yearHigh}
                  currency={currency}
                  {...unitPriceDigits(quote.yearHigh, currency)}
                />
              </>
            ) : (
              "-"
            )
          }
        />
        <MetricRow
          label={t("avg-volume")}
          value={quote.volume != null ? formatNumber(quote.volume) : "-"}
        />
        <MetricRow
          label={t("pe-ttm")}
          value={
            metrics?.peTtm != null
              ? formatNumber(metrics.peTtm, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })
              : "-"
          }
        />
        <MetricRow
          label={t("eps-ttm")}
          value={
            metrics?.epsTtm != null
              ? formatCurrency(
                  metrics.epsTtm,
                  currency,
                  unitPriceDigits(metrics.epsTtm, currency),
                )
              : "-"
          }
        />
        <MetricRow
          label={t("dividend-yield")}
          value={
            metrics?.dividendYieldTtm != null
              ? formatPercentage(metrics.dividendYieldTtm, {
                  maximumFractionDigits: 2,
                })
              : "-"
          }
        />
        <MetricRow
          label={t("beta-5y-monthly")}
          value={
            infoData.companyInformation?.beta != null
              ? formatNumber(infoData.companyInformation.beta, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })
              : "-"
          }
        />
        <MetricRow
          label={t("next-earnings")}
          value={formatEarningsDate(metrics?.nextEarningsDate, locale)}
        />
      </div>
    </MarketPanel>
  );
};

export default FinancialMarketsTickerFundamentals;
