"use client";

import { CircleHelp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useMemo } from "react";

import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { MonthBars } from "@/components/ui/MonthBars";
import {
  RowsSkeleton,
  Section,
  SectionEmpty,
  SectionRow,
} from "@/components/ui/RuledSection";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import useAccountsCashflow, {
  type AccountCashflow,
} from "@/lib/api/account/useAccountsCashflow";
import useNetWorth from "@/lib/api/net-worth/useNetWorth";
import {
  formatMonthName,
  monthComparisonRange,
  type SavingsSummary,
  savingsSummary,
} from "@/lib/home/month-overview";
import { useHomeToday } from "@/lib/home/useHomeToday";
import {
  type MemberFilter,
  memberKeysFor,
} from "@/lib/household/member-attribution";
import { cn } from "@/lib/utils";
import { formatPercentageForLocale } from "@/lib/utils/formatPercentage";

const MONTHS_SHOWN = 6;

/** The API buckets by `DATE_TRUNC('month')` in UTC; read the month back in UTC. */
const isSameUtcMonth = (iso: string, today: Date) => {
  const date = new Date(iso);
  return (
    date.getUTCFullYear() === today.getFullYear() &&
    date.getUTCMonth() === today.getMonth()
  );
};

/** A signed number of percentage points, without the percent sign Intl adds. */
const formatPoints = (points: number, locale: string) =>
  new Intl.NumberFormat(locale, {
    signDisplay: "exceptZero",
    maximumFractionDigits: 1,
  })
    .format(points)
    // U+2212, the minus every rendered figure uses, not Intl's hyphen-minus.
    .replace("-", "\u2212");

function SummaryChange({
  delta,
  currency,
  goodWhenNegative,
  vs,
}: {
  delta: number | null;
  currency: string | undefined;
  /** Spending is the case: a fall is the good direction. */
  goodWhenNegative: boolean;
  vs: string | null;
}) {
  const t = useTranslations("homeOverview.cashflow");
  if (delta === null || vs === null) return null;

  return (
    <span className="text-muted-foreground text-xs">
      {t.rich("change", {
        amount: () => (
          <Amount
            value={delta}
            currency={currency}
            tone="delta"
            toneValue={goodWhenNegative ? -delta : delta}
            signed
            className="font-mono"
          />
        ),
        vs,
      })}
    </span>
  );
}

function RateChange({
  delta,
  vs,
  locale,
}: {
  delta: number | null;
  vs: string | null;
  locale: string;
}) {
  const t = useTranslations("homeOverview.cashflow");
  if (delta === null || vs === null) return null;

  const tone =
    delta > 0
      ? "text-success-text"
      : delta < 0
        ? "text-destructive-text"
        : "text-muted-foreground";

  return (
    <span className="text-muted-foreground text-xs">
      {t.rich("rate-change", {
        points: () => (
          <span className={cn("font-mono", tone)}>
            {t("points", { points: formatPoints(delta, locale) })}
          </span>
        ),
        vs,
      })}
    </span>
  );
}

/** One figure of the month: its name, its value and how it changed. */
function MonthRow({
  label,
  hint,
  value,
  change,
}: {
  label: string;
  hint?: string;
  value: ReactNode;
  change: ReactNode;
}) {
  const t = useTranslations();
  return (
    <div className="flex items-baseline justify-between gap-4 py-3 first:pt-0">
      <dt className="text-foreground flex items-center gap-2 text-sm">
        {label}
        {hint ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger
                type="button"
                aria-label={t("metric-help-label", { metric: label })}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-6 shrink-0 items-center justify-center rounded-sm focus-visible:ring-2 focus-visible:outline-none"
              >
                <CircleHelp className="size-4" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent className="max-w-70">{hint}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : null}
      </dt>
      <dd className="flex flex-col items-end gap-1 text-right">
        <span className="text-foreground font-mono text-lg">{value}</span>
        {change}
      </dd>
    </div>
  );
}

/**
 * This month's income, spending and savings rate, each with its change from
 * the comparison period. While the month is running the comparison is the same
 * number of days last month, so a part is never set against a whole.
 */
function ThisMonthSummary({
  summary,
  currency,
  locale,
}: {
  summary: SavingsSummary;
  currency: string | undefined;
  locale: string;
}) {
  const t = useTranslations("homeOverview.cashflow");
  const comparison = summary.comparison;
  const vs = comparison
    ? comparison.samePoint
      ? t("vs-same-point")
      : t("vs", { month: formatMonthName(comparison.month, locale) })
    : null;

  return (
    <dl className="divide-border divide-y">
      <MonthRow
        label={t("income")}
        value={<Amount value={summary.income} currency={currency} />}
        change={
          <SummaryChange
            delta={summary.incomeDelta}
            currency={currency}
            goodWhenNegative={false}
            vs={vs}
          />
        }
      />
      <MonthRow
        label={t("spending")}
        value={<Amount value={summary.spending} currency={currency} />}
        change={
          <SummaryChange
            delta={summary.spendingDelta}
            currency={currency}
            goodWhenNegative
            vs={vs}
          />
        }
      />
      <MonthRow
        label={t("savings-rate")}
        hint={t("formula")}
        value={
          summary.savingsRate === null
            ? "—"
            : formatPercentageForLocale(summary.savingsRate, locale, {
                maximumFractionDigits: 0,
              })
        }
        change={
          <RateChange
            delta={summary.savingsRateDelta}
            vs={vs}
            locale={locale}
          />
        }
      />
    </dl>
  );
}

/**
 * What was left each month, and beside it this month's income, spending and
 * savings rate with their change from the comparison period.
 */
export function CashflowSection({
  member = null,
  hideEmpty = false,
}: {
  /** One member's money in and out, or Shared's; null for the household's. */
  member?: MemberFilter;
  /** Home already presents the ways to add a first account. */
  hideEmpty?: boolean;
} = {}) {
  const t = useTranslations("homeOverview.cashflow");
  const locale = useLocale();
  const today = useHomeToday();
  const fromDate = useMemo(
    () =>
      new Date(today.getFullYear(), today.getMonth() - (MONTHS_SHOWN - 1), 1),
    [today],
  );
  const comparisonRange = useMemo(() => monthComparisonRange(today), [today]);
  // The current month is month-to-date: bound the read at today, so a
  // future-dated row cannot make the summary claim more than has happened.
  const memberKeys = memberKeysFor(member);
  const { data, isPending, error, refetch } = useAccountsCashflow({
    fromDate,
    toDate: today,
    ...(memberKeys ? { memberKeys } : {}),
  });
  // The same-point comparison is a second, bounded read of the same endpoint,
  // and only worth making when this month has a row to compare.
  const hasCurrentMonth =
    data?.cashflow.some((row) => isSameUtcMonth(row.date, today)) ?? false;
  const comparison = useAccountsCashflow(
    {
      fromDate: comparisonRange.from,
      toDate: comparisonRange.to,
      ...(memberKeys ? { memberKeys } : {}),
    },
    { enabled: hasCurrentMonth },
  );
  // The cash flow is summed in the user's currency, which net worth reports.
  const { data: netWorthData } = useNetWorth(undefined, member);
  const currency = netWorthData?.netWorth.currencyCode;

  if (isPending) {
    if (hideEmpty) return null;
    return (
      <Section id="cashflow-heading" title={t("title")} busy>
        <RowsSkeleton rows={MONTHS_SHOWN} />
      </Section>
    );
  }

  if (error) {
    return (
      <Section id="cashflow-heading" title={t("title")}>
        <DataLoadError error={error} onRetry={() => void refetch()} />
      </Section>
    );
  }

  if (data.cashflow.length === 0) {
    if (hideEmpty && data.completeness?.isComplete !== false) return null;
    return (
      <Section id="cashflow-heading" title={t("title")}>
        {data.completeness?.isComplete === false ? (
          <UnconvertedAmountsNotice completeness={data.completeness} />
        ) : (
          <SectionEmpty title={t("empty-title")} body={t("empty-body")} />
        )}
      </Section>
    );
  }

  const currentRow: AccountCashflow | undefined = data.cashflow.find((row) =>
    isSameUtcMonth(row.date, today),
  );
  const comparable =
    data.completeness?.isComplete !== false &&
    comparison.data?.completeness?.isComplete !== false;
  const summary = savingsSummary(
    currentRow,
    comparable ? comparison.data?.cashflow[0] : undefined,
    comparisonRange,
  );

  return (
    <SectionRow>
      <Section
        id="cashflow-heading"
        title={t("title")}
        aside={
          data.cashflow.length > 1
            ? t("last-months", { count: data.cashflow.length })
            : null
        }
      >
        <MonthBars
          months={data.cashflow}
          currency={currency}
          today={today}
          label={t("title")}
        />
        <UnconvertedAmountsNotice
          completeness={data.completeness}
          className="mt-3 max-w-prose"
        />
      </Section>
      {summary ? (
        <Section
          id="cashflow-month-heading"
          title={
            <span className="inline-block first-letter:uppercase">
              {formatMonthName(today, locale)}
            </span>
          }
        >
          <ThisMonthSummary
            summary={summary}
            currency={currency}
            locale={locale}
          />
        </Section>
      ) : null}
    </SectionRow>
  );
}
