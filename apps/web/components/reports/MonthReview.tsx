"use client";

import {
  type MonthReview,
  monthReviewKey,
} from "@wondermoney/shared/month-review";
import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useId } from "react";

import { ReportAmount } from "@/components/reports/primitives";
import { Button } from "@/components/ui/button";
import { LeadStat } from "@/components/ui/PageLead";
import { Section } from "@/components/ui/RuledSection";
import useHousehold from "@/lib/api/household/useHousehold";
import useProfile from "@/lib/api/user/useProfile";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";

type Props = { review: MonthReview; onOpen: () => void; fallback?: ReactNode };

export function MonthlyReview({ review, onOpen, fallback }: Props) {
  const { hidden } = usePrivacyMode();
  const profile = useProfile({ fetch: false });
  const household = useHousehold({ enabled: false });
  const scope = monthReviewKey(household.data, review.period);
  if (household.isPending || household.isFetching || profile.isPending) return null;
  if (hidden || profile.data?.demo !== false || profile.isError || !scope || !household.isSuccess)
    return fallback;
  return <ReviewContent review={review} scope={scope} onOpen={onOpen} fallback={fallback} />;
}

function ReviewContent({ review, scope, onOpen, fallback }: Props & { scope: string }) {
  const { isDismissed, dismiss } = useDismissibleActivation(
    scope,
    Number.MAX_SAFE_INTEGER,
  );
  const titleId = useId();
  const t = useTranslations("reports.monthReview");
  const cashflow = useTranslations("reports.reports.cashflow");
  const locale = useLocale();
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
          onClick={dismiss}
        >
          <X />
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2">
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
          onClick={onOpen}
        >
          {t("open")}
        </Button>
      </div>
    </Section>
  );
}
