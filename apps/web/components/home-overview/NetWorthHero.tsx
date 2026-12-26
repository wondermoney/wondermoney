"use client";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useMemo } from "react";

import {
  IncompleteMonthMark,
  IncompleteMonthsNote,
} from "@/components/reports/IncompleteMonthsNote";
import { Amount } from "@/components/ui/Amount";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ChartConfig } from "@/components/ui/chart";
import { AreaLineChartBase } from "@/components/ui/charts/area-line-chart-base";
import DataLoadError from "@/components/ui/DataLoadError";
import { Link } from "@/components/ui/Link";
import {
  LEAD_CHART_CLASS,
  LeadChange,
  LeadFigure,
  LeadStat,
  PageLead,
  PageLeadSkeleton,
} from "@/components/ui/PageLead";
import { SectionEmpty } from "@/components/ui/RuledSection";
import { Skeleton } from "@/components/ui/skeleton";
import { UnconvertedTotalWarning } from "@/components/ui/UnconvertedTotalWarning";
import useNetWorth from "@/lib/api/net-worth/useNetWorth";
import useNetWorthHistory from "@/lib/api/reports/netWorthHistory";
import {
  balanceSheet,
  formatMonthName,
  type NetWorthChange,
  netWorthChanges,
} from "@/lib/home/month-overview";
import {
  type MemberFilter,
  memberKeysFor,
} from "@/lib/household/member-attribution";
import {
  comparableMonths,
  isWholeMonth,
} from "@/lib/reports/incomplete-months";
import {
  monthlyNetWorthPoints,
  netWorthAxisLabels,
} from "@/lib/reports/net-worth-labels";
import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

/** The page's one h1, with how fresh the figures under it are. */
function HeroHeader({
  title,
  actions,
}: {
  title: string;
  actions?: ReactNode;
}) {
  return (
    <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
      <h1
        id="net-worth-heading"
        className="text-foreground text-base font-medium"
      >
        {title}
      </h1>
      {actions ? (
        <div className="flex items-center gap-1">{actions}</div>
      ) : null}
    </header>
  );
}

function Change({
  change,
  currency,
  today,
}: {
  change: NetWorthChange;
  currency: string;
  today: Date;
}) {
  const t = useTranslations("homeOverview.net-worth");
  const locale = useLocale();
  const since = new Date(change.since);

  return (
    <LeadChange value={change.delta} currency={currency}>
      {t("since", {
        month: formatMonthName(since, locale, {
          utc: true,
          withYear: since.getUTCFullYear() !== today.getFullYear(),
        }),
      })}
    </LeadChange>
  );
}

/**
 * Net worth leads the home: the figure, how far it has moved since last
 * month and across the history, what is owned and owed, and the month-closing
 * trend beside it. The history is secondary: if it fails, the figure stands
 * and only the chart's slot says so.
 */
export function NetWorthHero({
  member = null,
  actions,
  hideEmptyAction = false,
}: {
  /** One member's net worth, or Shared's; null for the household's. */
  member?: MemberFilter;
  actions?: ReactNode;
  /** The empty state's "Add an account" is left out where the no-accounts card offers the ways in. */
  hideEmptyAction?: boolean;
} = {}) {
  const t = useTranslations("homeOverview.net-worth");
  const tSheet = useTranslations("homeOverview.sheet");
  const locale = useLocale();
  const formatAmountText = useFormatCurrency();
  const today = useMemo(() => new Date(), []);
  const netWorth = useNetWorth(undefined, member);
  const memberKeys = memberKeysFor(member);
  const history = useNetWorthHistory({
    ...(memberKeys ? { memberKeys } : {}),
    // Its months close where the net worth report's do.
    ...viewerTimeZoneParams(),
  });

  const points = useMemo(
    () => (history.data ? monthlyNetWorthPoints(history.data.data) : []),
    [history.data],
  );
  const chartData = useMemo(() => {
    const labels = netWorthAxisLabels(
      points.map((point) => point.date),
      locale,
    );
    return points.map((point, index) => ({
      month: labels[index],
      netWorth: point.netWorth,
      isWhole: isWholeMonth(point),
    }));
  }, [points, locale]);
  const chartConfig = useMemo<ChartConfig>(
    () => ({ netWorth: { label: t("title"), color: "var(--color-chart-1)" } }),
    [t],
  );

  const wrap = (children: ReactNode, busy = false) => (
    <section
      aria-labelledby="net-worth-heading"
      aria-busy={busy || undefined}
      className="flex flex-col gap-4"
    >
      <HeroHeader title={t("title")} actions={actions} />
      {children}
    </section>
  );

  if (netWorth.isPending) {
    return wrap(<PageLeadSkeleton />, true);
  }

  if (netWorth.error) {
    return wrap(
      <DataLoadError
        error={netWorth.error}
        onRetry={() => void netWorth.refetch()}
      />,
    );
  }

  const summary = netWorth.data.netWorth;
  const currency = summary.currencyCode ?? "EUR";
  const sheet = balanceSheet(summary);

  if (sheet.isNetWorthKnown && sheet.own.length === 0 && sheet.owe.length === 0) {
    return wrap(
      <SectionEmpty
        title={t("empty-title")}
        body={t("empty-body")}
        action={
          hideEmptyAction ? undefined : (
            <Link
              href="/accounts"
              className={buttonVariants({ variant: "default" })}
            >
              {t("empty-action")}
            </Link>
          )
        }
      />,
    );
  }

  const comparablePoints =
    (summary.unconverted?.count ?? 0) > 0 ? [] : comparableMonths(points);
  const changes = netWorthChanges(comparablePoints, summary.netWorth, today);
  const formatAxisMoney = (value: number) =>
    formatAmountText(value, currency, {
      maximumFractionDigits: 0,
      notation: "compact",
    });

  let chart: ReactNode = null;
  if (history.isPending) {
    chart = <Skeleton className={LEAD_CHART_CLASS} aria-hidden="true" />;
  } else if (history.error) {
    chart = (
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p>{t("history-error")}</p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void history.refetch()}
        >
          {t("retry")}
        </Button>
      </div>
    );
  } else if (points.length >= 2) {
    chart = (
      <figure className="min-w-0">
        <figcaption className="sr-only">
          {t("chart-label", {
            from: formatMonthName(new Date(points[0].date), locale, {
              utc: true,
              withYear: true,
            }),
            to: formatMonthName(new Date(points.at(-1)!.date), locale, {
              utc: true,
              withYear: true,
            }),
          })}
        </figcaption>
        <AreaLineChartBase
          data={chartData}
          xKey="month"
          series={[{ key: "netWorth", type: "area" }]}
          config={chartConfig}
          className={LEAD_CHART_CLASS}
          yAxisWidth="auto"
          yFormatter={(value) => formatAxisMoney(value)}
          tooltipValueFormatter={(value, _name, _item, _index, month) => (
            <span className="ml-4 whitespace-nowrap">
              <span className="font-mono tabular-nums">
                {formatAmountText(Number(value), currency)}
              </span>
              {(month as (typeof chartData)[number]).isWhole ? null : (
                <IncompleteMonthMark />
              )}
            </span>
          )}
        />
        <IncompleteMonthsNote points={points} />
      </figure>
    );
  }

  return wrap(
    <PageLead
      figure={
        <LeadFigure
          value={sheet.isNetWorthKnown ? summary.netWorth : null}
          currency={currency}
        >
          {/* A figure that leaves something out says so beside itself. */}
          <UnconvertedTotalWarning
            unconverted={summary.unconverted}
            currency={currency}
          />
        </LeadFigure>
      }
      stats={
        <>
          <LeadStat label={tSheet("own")}>
            <Amount value={sheet.ownTotal} currency={currency} />
          </LeadStat>
          <LeadStat label={tSheet("owe")}>
            <Amount value={sheet.oweTotal} currency={currency} />
          </LeadStat>
        </>
      }
      aside={chart}
    >
      {changes.lastMonth ? (
        <Change change={changes.lastMonth} currency={currency} today={today} />
      ) : null}
      {changes.overHistory ? (
        <Change
          change={changes.overHistory}
          currency={currency}
          today={today}
        />
      ) : null}
    </PageLead>,
  );
}
