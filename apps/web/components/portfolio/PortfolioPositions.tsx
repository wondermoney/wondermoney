"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { Link } from "@/components/ui/Link";
import { RowsSkeleton, Section } from "@/components/ui/RuledSection";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import usePortfolioAllocation from "@/lib/api/portfolio/usePortfolioAllocation";
import type { Period } from "@/lib/api/portfolio/usePortfolioDashboard";
import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";
import usePortfolioTopMovers from "@/lib/api/portfolio/usePortfolioTopMovers";
import { allocationSegments } from "@/lib/portfolio/allocation-segments";
import { midPhrase } from "@/lib/utils/midPhrase";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import PortfolioHoldingsTable from "./PortfolioHoldingsTable";

type View = "asset" | "sector" | "type";

/** The most the API returns on either side, so every holding's move is known. */
const MOVERS_LIMIT = 100;

/**
 * What is held: how it is split, drawn as one bar, over one table of the
 * positions with their weight, how they moved over the period, what they have
 * made and what they are worth. By asset, each row carries its colour in the
 * bar; by sector or type, the bar names its own parts. One portfolio's section
 * links to its full table, which adds each position's type, average and current
 * price and realized gain, side by side.
 */
export default function PortfolioPositions({
  portfolioId,
  holdings,
  isLoading,
  error,
  onRetry,
  period,
  periodLabel,
  memberKeys,
}: {
  portfolioId: number | null;
  holdings: PortfolioHolding[] | undefined;
  isLoading: boolean;
  error?: unknown;
  onRetry?: () => void;
  period: Period;
  periodLabel: string;
  /** The overview's member filter; absent for everyone, and for one portfolio. */
  memberKeys?: string[];
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatPercentage = useFormatPercentage();
  const [view, setView] = useState<View>("asset");
  const { data: allocation } = usePortfolioAllocation(
    portfolioId,
    undefined,
    memberKeys,
  );
  const { data: movers } = usePortfolioTopMovers(
    portfolioId,
    period,
    MOVERS_LIMIT,
    undefined,
    memberKeys,
  );

  const items =
    view === "asset"
      ? allocation?.byAsset
      : view === "sector"
        ? allocation?.bySector
        : allocation?.byType;
  const segments = useMemo(() => allocationSegments(items ?? []), [items]);
  const colors = useMemo(
    () =>
      view === "asset"
        ? new Map(
            segments.flatMap((segment) =>
              segment.names.map((name) => [name, segment.color] as const),
            ),
          )
        : undefined,
    [segments, view],
  );
  const moves = useMemo(
    () =>
      new Map(
        [...(movers?.gainers ?? []), ...(movers?.losers ?? [])].map(
          (mover) => [mover.ticker, mover] as const,
        ),
      ),
    [movers],
  );

  // Read mid-phrase in a column head: "Price, year to date".
  const overview = useMemo(
    () => ({
      colors,
      moves,
      periodLabel: midPhrase(periodLabel, locale),
    }),
    [colors, moves, periodLabel, locale],
  );

  const nameOf = (name: string) => {
    if (view === "type") return t.has(name as never) ? t(name as never) : name;
    if (view === "sector" && name === "Other")
      return t("portfolio-overview.other");
    return name.replace("CURRENCY_", "");
  };
  const segmentName = (names: string[]) =>
    names.length === 1 ? nameOf(names[0]) : t("portfolio-overview.other");
  const share = (value: number) =>
    formatPercentage(value / 100, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });

  return (
    <Section
      id="positions-heading"
      title={t("holdings")}
      busy={isLoading}
      aside={
        <div className="flex flex-col items-end gap-2 max-[359px]:items-start sm:flex-row sm:items-center sm:gap-4">
          {portfolioId !== null && holdings && holdings.length > 0 ? (
            <Button asChild variant="link" className="h-auto p-0 max-sm:min-h-11">
              <Link href={`/portfolio/${portfolioId}/holdings`}>
                {t("portfolio-overview.full-table")}
              </Link>
            </Button>
          ) : null}
          {allocation?.byAsset?.length ? (
            <Tabs value={view} onValueChange={(value) => setView(value as View)}>
              <TabsList aria-label={t("allocation")}>
                <TabsTrigger value="asset">{t("by-asset")}</TabsTrigger>
                {allocation.bySector?.length ? (
                  <TabsTrigger value="sector">{t("by-sector")}</TabsTrigger>
                ) : null}
                <TabsTrigger value="type">{t("by-type")}</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
        </div>
      }
    >
      {segments.length > 0 ? (
        <div className="mb-4">
          <div
            role="img"
            aria-label={segments
              .map(
                (segment) =>
                  `${segmentName(segment.names)} ${share(segment.percentage)}`,
              )
              .join(", ")}
            className="flex h-4 gap-0.5 overflow-hidden rounded-sm"
          >
            {segments.map((segment) => (
              <span
                key={segment.names.join()}
                title={`${segmentName(segment.names)} ${share(segment.percentage)}`}
                className="min-w-0.5"
                style={{
                  flexGrow: segment.percentage,
                  flexBasis: 0,
                  backgroundColor: segment.color,
                }}
              />
            ))}
          </div>
          {view === "asset" ? null : (
            <ul
              aria-hidden="true"
              className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm"
            >
              {segments.map((segment) => (
                <li
                  key={segment.names.join()}
                  className="flex items-center gap-2"
                >
                  <span
                    className="size-3 rounded-sm"
                    style={{ backgroundColor: segment.color }}
                  />
                  {segmentName(segment.names)}
                  <span className="text-muted-foreground font-mono">
                    {share(segment.percentage)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      {isLoading ? (
        <RowsSkeleton rows={4} />
      ) : error ? (
        <DataLoadError error={error} onRetry={onRetry} />
      ) : holdings && holdings.length > 0 ? (
        <PortfolioHoldingsTable
          transactions={holdings}
          portfolioId={portfolioId === null ? undefined : String(portfolioId)}
          memberKeys={memberKeys}
          overview={overview}
        />
      ) : (
        <p className="text-muted-foreground text-sm">{t("no-holdings")}</p>
      )}
    </Section>
  );
}
