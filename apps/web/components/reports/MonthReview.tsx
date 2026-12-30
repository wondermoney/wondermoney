"use client";

import {
  type MonthlyResult,
  type MonthReview,
  monthReviewKey,
  monthReviewScope,
  monthReviewVisit,
} from "@wondermoney/shared/month-review";
import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";

import { ReportAmount } from "@/components/reports/primitives";
import { Button } from "@/components/ui/button";
import { LeadStat } from "@/components/ui/PageLead";
import { Section } from "@/components/ui/RuledSection";
import { track } from "@/lib/analytics/track";
import { useReviewVisibility } from "@/lib/analytics/useReviewVisibility";
import useHousehold from "@/lib/api/household/useHousehold";
import type { ReportFilters } from "@/lib/api/reports/types";
import useProfile from "@/lib/api/user/useProfile";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";

type Props = {
  review: MonthReview | null;
  onOpen: (review: MonthReview) => void;
  fallback?: ReactNode;
  filters: ReportFilters;
  result: MonthlyResult;
  lead: RefObject<HTMLElement | null>;
};

export function MonthlyReview({ review, onOpen, fallback, filters, result, lead }: Props) {
  const { hidden } = usePrivacyMode();
  const profile = useProfile({ fetch: false });
  const household = useHousehold({ enabled: false });
  const [visit] = useState(() => monthReviewVisit(action =>
    track("in_app_nudge_interacted", { nudge: "monthly_review", action }),
  ));
  const access = !hidden && profile.data?.demo === false && !profile.isError &&
    household.isSuccess && !household.isFetching ? monthReviewScope(household.data) : null;
  useEffect(() => {
    const leave = () => { if (document.hidden) visit.leave(); };
    document.addEventListener("visibilitychange", leave);
    window.addEventListener("pagehide", visit.leave);
    return () => {
      document.removeEventListener("visibilitychange", leave);
      window.removeEventListener("pagehide", visit.leave);
    };
  }, [visit]);
  useEffect(() => {
    visit.observe(access ?? null, filters, result, false);
  }, [visit, access, filters, result]);
  useReviewVisibility(lead, !!access && !!result && result !== "waiting" && !review, () =>
    visit.observe(access ?? null, filters, result, true),
  );
  if (!review) return fallback;
  const scope = monthReviewKey(household.data, review.period);
  if (household.isPending || household.isFetching || profile.isPending) return null;
  if (hidden || profile.data?.demo !== false || profile.isError || !scope || !household.isSuccess)
    return fallback;
  return <ReviewContent
    review={review}
    scope={scope}
    exposure={access + scope}
    fallback={fallback}
    show={() => { if (access) visit.show(access, review); }}
    select={(action) => {
      if (access && !document.hidden) visit.select(action, access, review, filters);
      if (action === "clicked") onOpen(review);
    }}
  />;
}

function ReviewContent({ review, scope, exposure, show, select, fallback }: {
  review: MonthReview;
  scope: string;
  exposure: string;
  show: () => void;
  select: (action: "clicked" | "dismissed") => void;
  fallback?: ReactNode;
}) {
  const { isDismissed, dismiss } = useDismissibleActivation(
    scope,
    Number.MAX_SAFE_INTEGER,
  );
  const titleId = useId();
  const t = useTranslations("reports.monthReview");
  const cashflow = useTranslations("reports.reports.cashflow");
  const locale = useLocale();
  const card = useRef<HTMLDivElement>(null);
  useReviewVisibility(card, !isDismissed && exposure, show);
  if (isDismissed) return fallback;
  const month = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
  });
  return (
    <Section
      id={titleId}
      className="[&>div:first-child]:flex-nowrap [&>div:first-child]:items-center"
      title={t("title", { month: month.format(review.from) })}
      aside={
        <Button
          type="button"
          size="icon"
          variant="ghost"
          data-testid="dismiss-monthly-review"
          aria-label={t("dismiss")}
          onClick={() => { select("dismissed"); dismiss(); }}
        >
          <X />
        </Button>
      }
    >
      <div ref={card} className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2">
        <div className="flex min-w-0 flex-col gap-2">
          <dl className="flex flex-wrap gap-x-8 gap-y-4">
            <LeadStat label={cashflow("income")}>
              <ReportAmount
                value={review.income}
                currencyKey={review.currency}
              />
            </LeadStat>
            <LeadStat label={cashflow("expenses")}>
              <ReportAmount
                value={review.expenses}
                currencyKey={review.currency}
              />
            </LeadStat>
          </dl>
          {review.change && (
            <p className="text-muted-foreground text-sm">
              {t(review.change, { month: month.format(review.prior) })}
            </p>
          )}
        </div>
        <Button
          type="button"
          variant="link"
          className="h-auto min-h-11 px-0 whitespace-normal"
          onClick={() => select("clicked")}
        >
          {t("open")}
        </Button>
      </div>
    </Section>
  );
}
