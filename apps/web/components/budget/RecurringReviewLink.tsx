"use client";

import {
  hasReviewableExpense,
  recurringReviewScope,
} from "@wondermoney/shared/recurring-review";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import useAccounts from "@/lib/api/account/useAccounts";
import useHousehold from "@/lib/api/household/useHousehold";
import useRecurringItems from "@/lib/api/recurring/useRecurringItems";
import useProfile from "@/lib/api/user/useProfile";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";

export function RecurringReviewLink() {
  const { hidden } = usePrivacyMode();
  const profile = useProfile({ fetch: false });
  const household = useHousehold();
  const scope = recurringReviewScope(household.data);
  if (
    hidden ||
    !scope ||
    household.isError ||
    household.isFetching ||
    profile.isError ||
    profile.data?.demo !== false
  )
    return null;

  return <ReviewOffer key={scope} scope={scope} />;
}

function ReviewOffer({ scope }: { scope: string }) {
  const t = useTranslations();
  const { isDismissed, dismiss } = useDismissibleActivation(scope);
  const accounts = useAccounts({ enabled: !isDismissed });
  const items = useRecurringItems({
    enabled: !isDismissed,
    refetchOnMount: "always",
  });
  const visible =
    !isDismissed &&
    !accounts.isError &&
    !accounts.isFetching &&
    !items.isError &&
    !items.isFetching &&
    items.isFetchedAfterMount &&
    hasReviewableExpense(
      items.data?.items ?? [],
      accounts.data?.accounts ?? [],
    );
  useTrackNudgeShown("recurring_review", visible);
  if (!visible) return null;

  return (
    <div className="flex items-center gap-2">
      <Link
        className="text-primary inline-flex min-h-11 items-center text-sm font-medium underline-offset-4 hover:underline"
        href="/accounts/recurring?review=budget#recurring-review"
        prefetch={false}
        onClick={() =>
          track("in_app_nudge_interacted", {
            nudge: "recurring_review",
            action: "clicked",
          })
        }
      >
        {t("recurring.reviewActionLabel")}
      </Link>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="text-muted-foreground size-11 shrink-0 lg:size-11"
        onClick={() => {
          dismiss();
          track("in_app_nudge_interacted", {
            nudge: "recurring_review",
            action: "dismissed",
          });
        }}
      >
        <X aria-hidden="true" />
        <span className="sr-only">{t("activation-hide-for-now")}</span>
      </Button>
    </div>
  );
}
