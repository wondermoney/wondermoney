"use client";

import {
  CATEGORY_LIMIT,
  firstSpendingMonth,
  firstSpendingObservation,
  spendingIdentity,
  UNCATEGORIZED,
} from "@wondermoney/shared/first-spending";
import { endOfDay } from "date-fns";
import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { Button, buttonVariants } from "@/components/ui/button";
import { CategoryTile } from "@/components/ui/CategoryTile";
import { Link } from "@/components/ui/Link";
import { transactionReportScopeHref } from "@/lib/account/transaction-report-scope";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import useAccountsCashflow from "@/lib/api/account/useAccountsCashflow";
import useTransactionsCategorySpending from "@/lib/api/account/useTransactionsCategorySpending";
import { transactionDateRangeParams } from "@/lib/api/date-range";
import useHousehold from "@/lib/api/household/useHousehold";
import useProfile from "@/lib/api/user/useProfile";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { getCategoryLabel } from "@/lib/utils/categories";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";
import { useHydrated } from "@/lib/utils/useHydrated";

export function FirstSpendingInsight({ writable }: { writable: boolean }) {
  // The ledger already loads membership for its member filter.
  const household = useHousehold({ enabled: false });
  const identity = spendingIdentity(household.data);
  const profile = useProfile({ fetch: false });
  const hydrated = useHydrated();
  const { hidden } = usePrivacyMode();
  if (
    !hydrated ||
    hidden ||
    household.isError ||
    !identity ||
    profile.data?.demo !== false
  )
    return null;
  return (
    <SpendingMonth
      key={identity.key}
      scope={identity.key}
      canReview={writable && identity.canReview}
    />
  );
}

function SpendingMonth({
  scope,
  canReview,
}: {
  scope: string;
  canReview: boolean;
}) {
  const { isDismissed, dismiss } = useDismissibleActivation(
    scope,
    Number.MAX_SAFE_INTEGER,
  );
  const through = endOfDay(new Date());
  const history = useAccountsCashflow(
    { toDate: through },
    { enabled: !isDismissed, placeholderData: undefined },
    scope,
  );
  const month = firstSpendingMonth(history.data, through);
  if (isDismissed || history.isError || !month) return null;
  return (
    <Observation
      {...month}
      scope={scope}
      canReview={canReview}
      dismiss={dismiss}
    />
  );
}

function Observation({
  fromDate,
  toDate,
  currency,
  scope,
  canReview,
  dismiss,
}: {
  fromDate: Date;
  toDate: Date;
  currency: string;
  scope: string;
  canReview: boolean;
  dismiss: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const spending = useTransactionsCategorySpending(
    { fromDate, toDate, limit: CATEGORY_LIMIT },
    undefined,
    scope,
  );
  const observation = spending.isError
    ? null
    : firstSpendingObservation(spending.data, currency);
  useTrackNudgeShown("first_spending", !!observation);
  if (!observation) return null;

  const { top, review } = observation;
  const period = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
  }).format(fromDate);
  const missing = top.categoryKey === -1;
  const href = transactionReportScopeHref({
    ...transactionDateRangeParams({ fromDate, toDate }),
    fromDate: fromDate.toISOString(),
    toDate: toDate.toISOString(),
    direction: "out",
    excludeTransfers: true,
    excludeNonSpending: true,
    categoryKeys: [UNCATEGORIZED],
    accountKeys: [],
    tagKeys: [],
    merchantKeys: [],
    statuses: [],
  });

  return (
    <div className="flex items-start gap-2 border-t pt-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground">
          {t("transactionsPage.insight.top", { period })}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <CategoryTile size="sm" category={missing ? null : top} />
          <span className="min-w-0 font-medium wrap-anywhere">
            {missing ? t("uncategorized") : getCategoryLabel(t, top)}
          </span>
          <Amount value={top.amount} currency={currency} />
        </div>
        {canReview && review ? (
          <Link
            href={href}
            prefetch={false}
            className={buttonVariants({
              variant: "link",
              className: "h-auto min-h-11 px-0 whitespace-normal",
            })}
            onClick={() =>
              track("in_app_nudge_interacted", {
                nudge: "first_spending",
                action: "clicked",
              })
            }
          >
            {t("transactionsPage.insight.review")}
          </Link>
        ) : null}
      </div>
      <Button
        variant="ghost"
        size="icon"
        data-testid="dismiss-first-spending"
        aria-label={t("transactionsPage.insight.dismiss")}
        onClick={() => {
          dismiss();
          track("in_app_nudge_interacted", {
            nudge: "first_spending",
            action: "dismissed",
          });
        }}
      >
        <X />
      </Button>
    </div>
  );
}
