"use client";

import type { ReturnVisit } from "@wondermoney/shared/return-visit";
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
}: {
  visit: ReturnVisit;
  hidden: boolean;
}) {
  const t = useTranslations("homeOverview.latest");
  const viewer = useIsHouseholdViewer();
  const profile = useProfile();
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
    !!legacy.data?.pending.length;
  const ready =
    summary.isFetchedAfterMount &&
    !summary.isFetching &&
    !profile.isFetching &&
    alerts.isSuccess &&
    ![alerts, unfinished, credential, legacy].some((q) => q.isFetching);
  const visible = !blocked && ready && (summary.data?.count ?? 0) > 0;
  useEffect(() => {
    if (visible) visit.show();
    else if (blocked || ready) visit.stop();
  }, [visit, visible, blocked, ready]);
  if (!visible) return null;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
      <p>{t("catch-up")}</p>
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
