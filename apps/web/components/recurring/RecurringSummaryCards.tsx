"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";

import { Card, CardContent } from "@/components/ui/card";
import type { RecurringSummary } from "@/lib/api/recurring/useRecurringSummary";
import { cn } from "@/lib/utils";
import {
  useFormatCurrency,
  useFormatCurrencyForScreenReader,
} from "@/lib/utils/useFormatCurrency";

type SummaryLike = Partial<RecurringSummary> | null | undefined;
type SummaryCurrencyTotals = Record<string, unknown>;

export interface RecurringSummaryCardsLabels {
  monthlyEstimate: ReactNode;
  subscriptions: ReactNode;
  bills: ReactNode;
  needsReview: ReactNode;
  estimateHint?: ReactNode;
  reviewActionLabel?: string;
}

export interface RecurringSummaryCardsProps {
  summary: SummaryLike;
  currencyCode?: string;
  locale?: string;
  labels: RecurringSummaryCardsLabels;
  className?: string;
  onReviewClick?: () => void;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isCurrencyCode = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Z]{3}$/.test(value);

/** Money for the summary cards; a non-ISO code formats as a plain number. */
function useSummaryMoney() {
  const format = useFormatCurrency();
  const formatSpoken = useFormatCurrencyForScreenReader();
  return {
    formatMoney: (value: number, currencyCode?: string) =>
      isCurrencyCode(currencyCode)
        ? format(value, currencyCode)
        : format(value, "", { minimumFractionDigits: 2 }),
    formatAccessibleMoney: (value: number, currencyCode?: string) =>
      isCurrencyCode(currencyCode)
        ? formatSpoken(value, currencyCode)
        : format(value, ""),
  };
}

function AmountLine({
  value,
  currencyCode,
}: {
  value: number | null;
  currencyCode?: string;
}) {
  const { formatMoney, formatAccessibleMoney } = useSummaryMoney();
  return value === null ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <span className="font-mono text-lg leading-none font-semibold tracking-tight tabular-nums sm:text-2xl">
      <span className="sr-only">
        {formatAccessibleMoney(value, currencyCode)}
      </span>
      <span aria-hidden="true">{formatMoney(value, currencyCode)}</span>
    </span>
  );
}

function AmountRange({
  min,
  max,
  currencyCode,
}: {
  min: number | null;
  max: number | null;
  currencyCode?: string;
}) {
  const { formatMoney, formatAccessibleMoney } = useSummaryMoney();
  if (min === null && max === null) {
    return <AmountLine value={null} currencyCode={currencyCode} />;
  }

  const lower = min ?? max ?? 0;
  const upper = max ?? min ?? 0;
  const accessibleLabel =
    lower === upper
      ? formatAccessibleMoney(lower, currencyCode)
      : `${formatAccessibleMoney(lower, currencyCode)} – ${formatAccessibleMoney(upper, currencyCode)}`;
  return (
    <span className="font-mono text-lg leading-none font-semibold tracking-tight whitespace-nowrap tabular-nums sm:text-2xl">
      <span className="sr-only">{accessibleLabel}</span>
      <span aria-hidden="true">
        {lower === upper
          ? formatMoney(lower, currencyCode)
          : `${formatMoney(lower, currencyCode)}–${formatMoney(upper, currencyCode)}`}
      </span>
    </span>
  );
}

function SummaryCard({
  label,
  value,
  hint,
  onClick,
  actionLabel,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  className?: string;
  hint?: ReactNode;
  onClick?: () => void;
  actionLabel?: string;
}) {
  const content = (
    <div className="flex min-w-0 flex-col gap-2 p-4 text-left sm:p-6">
      <div className="text-muted-foreground text-sm">{label}</div>
      {value}
      {hint ? (
        <div className="text-muted-foreground text-xs">{hint}</div>
      ) : null}
    </div>
  );

  return (
    <Card
      className={cn(
        className,
        onClick &&
          "focus-within:ring-ring hover:bg-muted/30 transition-colors focus-within:ring-2",
      )}
    >
      {onClick ? (
        <button
          type="button"
          className="min-h-11 w-full rounded-xl"
          onClick={onClick}
          aria-label={actionLabel}
        >
          {content}
        </button>
      ) : (
        content
      )}
    </Card>
  );
}

export function RecurringSummaryCards({
  summary,
  currencyCode,
  locale,
  labels,
  className,
  onReviewClick,
}: RecurringSummaryCardsProps) {
  const t = useTranslations();
  const [expanded, setExpanded] = useState(false);
  const monthlyMinTotal = isFiniteNumber(summary?.monthlyMinTotal)
    ? summary.monthlyMinTotal
    : null;
  const monthlyMaxTotal = isFiniteNumber(summary?.monthlyMaxTotal)
    ? summary.monthlyMaxTotal
    : null;
  const subscriptionMinTotal = isFiniteNumber(summary?.subscriptionMinTotal)
    ? summary.subscriptionMinTotal
    : null;
  const subscriptionMaxTotal = isFiniteNumber(summary?.subscriptionMaxTotal)
    ? summary.subscriptionMaxTotal
    : null;
  const billMinTotal = isFiniteNumber(summary?.billMinTotal)
    ? summary.billMinTotal
    : null;
  const billMaxTotal = isFiniteNumber(summary?.billMaxTotal)
    ? summary.billMaxTotal
    : null;
  const needsReviewCount = isFiniteNumber(summary?.needsReviewCount)
    ? summary!.needsReviewCount
    : null;
  const currencyTotals = summary?.currencyTotals as
    SummaryCurrencyTotals | undefined;
  const currencySummaryEntries = currencyTotals
    ? Object.entries(currencyTotals).flatMap(([code, value]) => {
        if (!isCurrencyCode(code) && code !== "unknown") return [];
        if (typeof value === "number") {
          return [{ code, totals: { monthlyTotal: value } }];
        }

        if (value && typeof value === "object") {
          const totals = value as Record<string, unknown>;
          return totals.count === 0 ? [] : [{ code, totals }];
        }

        return [];
      })
    : [];
  const summaryCode = currencySummaryEntries[0]?.code ?? currencyCode;

  if (
    currencySummaryEntries.length > 1 ||
    currencySummaryEntries.some(({ code }) => code === "unknown")
  ) {
    return (
      <div className={cn("grid grid-cols-2 gap-4 2xl:grid-cols-4", className)}>
        {currencySummaryEntries.map(({ code, totals }) => {
          const knownCurrency = isCurrencyCode(code);
          const showAmount = knownCurrency || totals.count === 1;
          const total = isFiniteNumber(totals.monthlyTotal)
            ? totals.monthlyTotal
            : null;
          const min = isFiniteNumber(totals.monthlyMinTotal)
            ? totals.monthlyMinTotal
            : total;
          const max = isFiniteNumber(totals.monthlyMaxTotal)
            ? totals.monthlyMaxTotal
            : total;
          return (
            <Card key={code}>
              <CardContent className="flex flex-col gap-2 p-6">
                <div className="text-muted-foreground text-sm">
                  {knownCurrency ? code : t("recurring.currencyUnavailable")}
                </div>
                <AmountRange
                  min={showAmount ? min : null}
                  max={showAmount ? max : null}
                  currencyCode={knownCurrency ? code : undefined}
                />
              </CardContent>
            </Card>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className={cn("grid grid-cols-2 gap-4 2xl:grid-cols-4", className)}>
        <SummaryCard
          label={labels.monthlyEstimate}
          value={
            <AmountRange
              min={monthlyMinTotal}
              max={monthlyMaxTotal}
              currencyCode={summaryCode}
            />
          }
          hint={
            labels.estimateHint ? (
              <span className={expanded ? undefined : "hidden sm:inline"}>
                {labels.estimateHint}
              </span>
            ) : undefined
          }
        />
        <SummaryCard
          className={expanded ? undefined : "hidden sm:block"}
          label={labels.subscriptions}
          value={
            <AmountRange
              min={subscriptionMinTotal}
              max={subscriptionMaxTotal}
              currencyCode={summaryCode}
            />
          }
        />
        <SummaryCard
          className={expanded ? undefined : "hidden sm:block"}
          label={labels.bills}
          value={
            <AmountRange
              min={billMinTotal}
              max={billMaxTotal}
              currencyCode={summaryCode}
            />
          }
        />
        <SummaryCard
          label={labels.needsReview}
          value={
            <div className="font-mono text-lg leading-none font-semibold tracking-tight tabular-nums sm:text-2xl">
              {needsReviewCount === null ? (
                <span className="text-muted-foreground">—</span>
              ) : (
                new Intl.NumberFormat(locale).format(needsReviewCount)
              )}
            </div>
          }
          onClick={
            needsReviewCount && needsReviewCount > 0 ? onReviewClick : undefined
          }
          actionLabel={labels.reviewActionLabel}
        />
      </div>
      <button
        type="button"
        className="text-muted-foreground focus-visible:ring-ring min-h-11 rounded-md text-sm underline underline-offset-4 focus-visible:ring-2 sm:hidden"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        {t(expanded ? "summary-less-details" : "summary-more-details")}
      </button>
    </div>
  );
}
