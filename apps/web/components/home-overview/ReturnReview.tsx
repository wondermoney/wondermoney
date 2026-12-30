"use client";

import type {
  ReturnVisit,
  WeeklyReview,
} from "@wondermoney/shared/return-visit";
import { useTranslations } from "next-intl";
import { useEffect } from "react";

import { isBankKeyWaiting } from "@/components/activation/BankKeyWaitingCard";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/components/ui/Link";
import useTransactionReviewSummary from "@/lib/api/account/useTransactionReviewSummary";
import useBankingAlerts from "@/lib/api/banking/useBankingAlerts";
import { useLegacyBankMigrationOverview } from "@/lib/api/banking/useLegacyBankMigration";
import { useUnfinishedImport } from "@/lib/api/transaction-import/useUnfinishedImport";
import useEnableBankingCredential from "@/lib/api/user/useEnableBankingCredential";
import useProfile from "@/lib/api/user/useProfile";
import { useIsHouseholdViewer } from "@/lib/household/useIsHouseholdViewer";

/** Promote the existing inbox once. Never describe old transactions as new. */
export function ReturnReview({
  visit,
  hidden,
  weekly,
  files,
  banking,
  waiting = false,
}: {
  files?: boolean;
  banking?: boolean;
  waiting?: boolean;
  weekly?: WeeklyReview;
  visit: ReturnVisit;
  hidden: boolean;
}) {
  const t = useTranslations("homeOverview.latest");
  const viewer = useIsHouseholdViewer();
  const profile = useProfile({ refresh: !!weekly });
  const summary = useTransactionReviewSummary({ refresh: true });
  // Observe the notices already mounted above the lead.
  const alerts = useBankingAlerts({ enabled: false });
  const unfinished = useUnfinishedImport(false);
  const credential = useEnableBankingCredential({ enabled: false });
  const legacy = useLegacyBankMigrationOverview();
  const blocked =
    hidden ||
    viewer ||
    summary.isError ||
    alerts.isError ||
    !!alerts.data?.alerts.length ||
    !!unfinished.data ||
    isBankKeyWaiting(credential.data) ||
    !!legacy.data?.legacyAccountCount ||
    !!legacy.data?.pending.length ||
    (!!weekly && (legacy.isError || unfinished.isError || credential.isError));
  const ready =
    !waiting &&
    (!files || unfinished.isSuccess) &&
    (!banking || credential.isSuccess) &&
    (!weekly ||
      (legacy.isSuccess && profile.isFetchedAfterMount && profile.isSuccess)) &&
    summary.isFetchedAfterMount &&
    !summary.isFetching &&
    !profile.isFetching &&
    alerts.isSuccess &&
    ![alerts, unfinished, credential, legacy].some((q) => q.isFetching);
  const count = summary.data?.count ?? 0;
  const eligible =
    !blocked && ready && Number.isSafeInteger(count) && count > 0;
  const visible = eligible && (!weekly || weekly === "shown");
  useEffect(() => {
    if (!eligible) {
      if (blocked || ready || weekly === "shown") visit.stop();
      return;
    }
    if (!weekly) return visit.show();
    if (weekly !== "pending") return;
    // Serialize the read/write across tabs. Never claim a week for a stale render.
    let active = true;
    if (!navigator.locks) return visit.stop();
    void navigator.locks
      .request("wondermoney.review.week", () => {
        if (active && !document.hidden) visit.claimWeekly();
      })
      .catch(() => {
        if (active) visit.stop();
      });
    return () => {
      active = false;
    };
  }, [visit, eligible, blocked, ready, weekly]);
  if (!visible) return null;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
      <p>{t(weekly ? "weekly" : "catch-up")}</p>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/accounts/transactions/review"
          className={buttonVariants({ variant: "secondary" })}
          onClick={() => visit.stop("clicked")}
        >
          {t("review-now")}
        </Link>
        <Button
          type="button"
          variant="ghost"
          onClick={() => visit.stop("dismissed")}
        >
          {t("not-now")}
        </Button>
      </div>
    </Card>
  );
}
