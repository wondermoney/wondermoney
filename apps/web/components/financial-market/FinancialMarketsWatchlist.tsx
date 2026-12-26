"use client";

import { Star } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { RowsSkeleton } from "@/components/ui/RuledSection";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/Typography";
import { Link } from "@/i18n/navigation";
import useTickerLastClose from "@/lib/api/financial-markets/useTickerLastClose";
import useTickerQuote from "@/lib/api/financial-markets/useTickerQuote";
import useWatchlist, {
  useToggleWatchlist,
} from "@/lib/api/financial-markets/useWatchlist";
import { cn } from "@/lib/utils";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import { FinancialAssetLogo } from "../FinancialAssetLogo";
import {
  LiveQuoteUnavailableLabel,
  LiveQuoteUnavailableValue,
} from "./LiveQuoteUnavailable";
import { formatQuotePrice } from "./quote-price";

function WatchlistRow({ symbol }: { symbol: string }) {
  const t = useTranslations();
  const toggleWatchlist = useToggleWatchlist();
  const { data, isLoading, isError } = useTickerQuote(symbol);
  // Without a live quote the row shows the last close, as the explorer does.
  const lastClose = useTickerLastClose(symbol, {
    enabled: data?.price === null,
  });
  const price = data?.price ?? lastClose?.close ?? null;
  const change = data?.changePercentage ?? lastClose?.changePercentage ?? null;
  const formatter = useFormatter();
  const formatCurrency = useFormatCurrency();
  const formatPercentage = useFormatPercentage();
  const formatDayChange = (value: number) =>
    formatPercentage(value / 100, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      signDisplay: "exceptZero",
    });

  return (
    <div className="border-border flex items-center justify-between gap-3 border-b py-3 last:border-b-0">
      <Link
        href={{
          pathname: "/financial-markets/explorer",
          query: { ticker: symbol },
        }}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <FinancialAssetLogo symbol={symbol} />
        <span className="flex min-w-0 flex-col">
          <span className="text-foreground truncate text-sm font-medium">
            {data?.name ?? symbol}
          </span>
          {data?.name ? (
            <span className="text-muted-foreground truncate font-mono text-xs">
              {symbol}
            </span>
          ) : null}
        </span>
      </Link>

      {isLoading ? (
        <Skeleton className="h-5 w-20" />
      ) : isError || !data ? (
        <Text variant="smallText" className="text-muted-foreground">
          {t("market-data-unavailable")}
        </Text>
      ) : price === null && change === null ? (
        /* The market-data source we run on carries no live quote,
           and that is the steady state rather than an outage. With no last
           close either, say so in the row itself, calmly, instead of printing a quote of zero — and
           without a spinner or a retry for something that will not recover. */
        <LiveQuoteUnavailableLabel />
      ) : (
        <div className="text-right">
          <div className="text-foreground font-mono text-sm">
            {price === null ? (
              <LiveQuoteUnavailableValue />
            ) : (
              formatQuotePrice(formatCurrency, price, data.currency)
            )}
          </div>
          {change !== null ? (
            <div
              title={t("change-day")}
              className="flex items-center justify-end gap-1 font-mono text-xs tabular-nums"
            >
              {/* Visible period label so the % isn't ambiguous about its
                  timeframe. */}
              <span className="text-muted-foreground font-sans">
                {t("period-1d")}
              </span>
              <span
                aria-label={`${t("change-day")}: ${formatDayChange(
                  change,
                )}`}
                className={cn({
                  "text-success-text": change > 0,
                  "text-destructive-text": change < 0,
                  "text-muted-foreground": change === 0,
                })}
              >
                {formatDayChange(change)}
              </span>
            </div>
          ) : null}
          {data.price === null && lastClose ? (
            <div className="text-muted-foreground text-xs">
              {t("last-close-on", {
                date: formatter.dateTime(
                  new Date(`${lastClose.date}T12:00:00Z`),
                  { day: "numeric", month: "short", timeZone: "UTC" },
                ),
              })}
            </div>
          ) : null}
        </div>
      )}

      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("financial-markets-watchlist-remove-aria", {
          ticker: symbol,
        })}
        onClick={() => toggleWatchlist.mutate({ isWatched: true, symbol })}
      >
        <Star className="size-4 fill-current" aria-hidden="true" />
      </Button>
    </div>
  );
}

export default function FinancialMarketsWatchlist() {
  const t = useTranslations();
  const tNav = useTranslations("navigation");
  const { data: symbols, error, isError, isLoading, refetch } = useWatchlist();

  return (
    <PageShell>
      <PageHeader title={tNav("watchlist")} />

      {isLoading ? (
        <RowsSkeleton />
      ) : isError && !symbols ? (
        <DataLoadError error={error} onRetry={() => void refetch()} />
      ) : !symbols?.length ? (
        <section className="border-border flex flex-col items-start gap-3 border-t pt-6">
          <Text className="text-foreground font-medium">
            {t("financial-markets-watchlist-empty-title")}
          </Text>
          <Text variant="smallText" className="text-muted-foreground max-w-sm">
            {t("financial-markets-watchlist-empty-description")}
          </Text>
          <Button asChild>
            <Link href="/financial-markets/explorer">
              {t("financial-markets-watchlist-go-to-explorer")}
            </Link>
          </Button>
        </section>
      ) : (
        <section className="border-border border-t">
          {symbols.map((symbol) => (
            <WatchlistRow key={symbol} symbol={symbol} />
          ))}
        </section>
      )}
    </PageShell>
  );
}
