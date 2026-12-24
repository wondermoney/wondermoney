"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { LeadFigure, LeadStat, PageLead } from "@/components/ui/PageLead";
import type { RecurringSummary } from "@/lib/api/recurring/useRecurringSummary";
import { isCurrencyCode } from "@/lib/utils/formatCurrency";
import { useFormatNumber } from "@/lib/utils/useFormatNumber";

const amountOrNull = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

type Range = { min: number | null; max: number | null };

const rangeOf = (min: unknown, max: unknown, fallback?: unknown): Range => ({
  min: amountOrNull(min) ?? amountOrNull(max) ?? amountOrNull(fallback),
  max: amountOrNull(max) ?? amountOrNull(min) ?? amountOrNull(fallback),
});

/** An amount, or the two ends it falls between when the charge varies. */
function AmountRange({
  range: { min, max },
  currency,
}: {
  range: Range;
  currency: string | null;
}) {
  return min === max ? (
    <Amount value={min} currency={currency} />
  ) : (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
      <Amount value={min} currency={currency} />
      <span className="text-muted-foreground">–</span>
      <Amount value={max} currency={currency} />
    </span>
  );
}

/**
 * How the bills page opens: what the household's bills and subscriptions cost
 * a month, what that is made of, and beside it the categories it falls in.
 * Charges in several currencies, or with none, have no honest sum: each
 * currency gets its own figure instead.
 */
export function RecurringLead({
  summary,
  currencyCode,
  aside,
  onReviewClick,
}: {
  summary: Partial<RecurringSummary> | null | undefined;
  currencyCode?: string;
  aside?: ReactNode;
  onReviewClick: () => void;
}) {
  const t = useTranslations("recurring");
  const formatNumber = useFormatNumber();
  const needsReview = amountOrNull(summary?.needsReviewCount);
  const currencies = Object.entries(summary?.currencyTotals ?? {}).flatMap(
    ([code, value]): { code: string | null; range: Range }[] => {
      const known = isCurrencyCode(code);
      if (!known && code !== "unknown") return [];
      if (typeof value === "number") {
        return [{ code: known ? code : null, range: rangeOf(value, value) }];
      }
      const totals = (value ?? {}) as Record<string, unknown>;
      if (totals.count === 0) return [];
      // Several charges with no currency may be in different ones: no sum.
      const range =
        known || totals.count === 1
          ? rangeOf(
              totals.monthlyMinTotal,
              totals.monthlyMaxTotal,
              totals.monthlyTotal,
            )
          : { min: null, max: null };
      return [{ code: known ? code : null, range }];
    },
  );
  const review = needsReview ? (
    <LeadStat label={t("needsReview")}>
      <Button
        type="button"
        variant="link"
        className="text-warning-text h-auto p-0 font-mono text-lg underline underline-offset-4 max-sm:min-h-11 max-sm:min-w-11 max-sm:justify-start"
        aria-label={t("reviewActionLabel")}
        onClick={onReviewClick}
      >
        {formatNumber(needsReview)}
      </Button>
    </LeadStat>
  ) : null;

  if (currencies.length > 1 || currencies.some(({ code }) => code === null)) {
    return (
      <PageLead
        figure={
          <p className="text-foreground text-base">{t("monthlyEstimate")}</p>
        }
        stats={
          <>
            {currencies.map(({ code, range }) => (
              <LeadStat
                key={code ?? "unknown"}
                label={code ?? t("currencyUnavailable")}
              >
                <AmountRange range={range} currency={code} />
              </LeadStat>
            ))}
            {review}
          </>
        }
        aside={aside}
      >
        <p className="text-muted-foreground text-sm">{t("estimateHint")}</p>
      </PageLead>
    );
  }

  const currency = currencies[0]?.code ?? currencyCode ?? null;
  const total = rangeOf(summary?.monthlyMinTotal, summary?.monthlyMaxTotal);

  return (
    <PageLead
      figure={
        total.min === total.max ? (
          <LeadFigure value={total.min} currency={currency} />
        ) : (
          // Two figures where the other pages have one, so each is smaller.
          <p className="font-mono text-3xl leading-tight font-medium tracking-tight xl:text-4xl">
            <AmountRange range={total} currency={currency} />
          </p>
        )
      }
      stats={
        <>
          <LeadStat label={t("subscriptions")}>
            <AmountRange
              range={rangeOf(
                summary?.subscriptionMinTotal,
                summary?.subscriptionMaxTotal,
              )}
              currency={currency}
            />
          </LeadStat>
          <LeadStat label={t("bills")}>
            <AmountRange
              range={rangeOf(summary?.billMinTotal, summary?.billMaxTotal)}
              currency={currency}
            />
          </LeadStat>
          {review}
        </>
      }
      aside={aside}
    >
      <p className="text-foreground text-base">{t("monthlyEstimate")}</p>
      <p className="text-muted-foreground text-sm">{t("estimateHint")}</p>
    </PageLead>
  );
}
