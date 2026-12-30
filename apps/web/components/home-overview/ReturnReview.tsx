"use client";

import {
  canPromoteReview,
  type ReturnVisit,
  type WeeklyReview,
} from "@wondermoney/shared/return-visit";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { isBankKeyWaiting } from "@/components/activation/BankKeyWaitingCard";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { useReviewVisibility } from "@/lib/analytics/useReviewVisibility";
import useAccounts from "@/lib/api/account/useAccounts";
import useTransactionReviewSummary from "@/lib/api/account/useTransactionReviewSummary";
import useBankingAlerts from "@/lib/api/banking/useBankingAlerts";
import { useExistingAccountOffers } from "@/lib/api/banking/useExistingAccountOffers";
import { useLegacyBankMigrationOverview } from "@/lib/api/banking/useLegacyBankMigration";
import { useReconnectCardQuestions } from "@/lib/api/banking/useReconnectCardQuestions";
import useHousehold from "@/lib/api/household/useHousehold";
import { useConfirmedFeature, useInstanceKnown } from "@/lib/api/instance/useInstance";
import { useUnfinishedImport } from "@/lib/api/transaction-import/useUnfinishedImport";
import { useOnboardingBootstrap } from "@/lib/api/user/useCompleteVersionedOnboarding";
import useEnableBankingCredential from "@/lib/api/user/useEnableBankingCredential";
import useProfile from "@/lib/api/user/useProfile";
import { isPasskeyOfferPending } from "@/lib/auth/passkey-offer";
import { useReturnVisit } from "@/lib/home/ReturnVisitProvider";
import { findMe } from "@/lib/household/permissions";

/** Promote the existing inbox once. Never describe old transactions as new. */
export function ReturnReview({
  visit,
  hidden,
  weekly,
  waiting = false,
}: {
  waiting?: boolean;
  weekly?: WeeklyReview;
  visit: ReturnVisit;
  hidden: boolean;
}) {
  const t = useTranslations("homeOverview.latest");
  const promoted = useReturnVisit()?.promoted;
  const known = useInstanceKnown();
  const files = useConfirmedFeature((features) => features.fileStorage);
  const banking = useConfirmedFeature(
    (features) =>
      features.bankSyncProviders?.includes("enable_banking") ??
      features.bankSync,
  );
  const passkey = useConfirmedFeature((features) => features.passkey === true);
  const onboarding = useOnboardingBootstrap(true);
  const household = useHousehold({ enabled: false });
  const accounts = useAccounts({ enabled: false });
  const offers = useExistingAccountOffers({ enabled: false });
  const questions = useReconnectCardQuestions({ enabled: false });
  const profile = useProfile({ refresh: true });
  const summary = useTransactionReviewSummary({ refresh: true });
  // Observe the notices already mounted above the lead.
  const alerts = useBankingAlerts({ enabled: false });
  const unfinished = useUnfinishedImport(false);
  const credential = useEnableBankingCredential({ enabled: false });
  const legacy = useLegacyBankMigrationOverview();
  const role = household.data && findMe(household.data, null)?.role;
  const needsKey = banking && profile.data?.bankSyncCredentials !== "instance";
  const checks = [
    onboarding, household, accounts, offers, questions, profile, summary, alerts, legacy,
    ...(files ? [unfinished] : []),
    ...(needsKey ? [credential] : []),
  ];
  const blocked =
    hidden ||
    checks.some((q) => q.isError) ||
    (passkey && isPasskeyOfferPending()) ||
    !!offers.data?.offers.length ||
    !!questions.data?.questions.length ||
    !!alerts.data?.alerts.length ||
    (files && !!unfinished.data) ||
    (needsKey && isBankKeyWaiting(credential.data)) ||
    !!legacy.data?.legacyAccountCount ||
    !!legacy.data?.pending.length ||
    (household.isSuccess && accounts.isSuccess &&
      !canPromoteReview(role, accounts.data.accounts));
  const ready =
    !waiting &&
    known &&
    profile.isFetchedAfterMount &&
    summary.isFetchedAfterMount &&
    checks.every((q) => q.isSuccess && !q.isFetching);
  const count = summary.data?.count ?? 0;
  const eligible =
    !blocked && ready && onboarding.data?.onboarding.completed === true &&
    Number.isSafeInteger(count) && count > 0;
  const visible = eligible && promoted;
  useEffect(() => {
    if (!eligible) {
      if (blocked || ready || promoted) visit.stop();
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
  }, [visit, eligible, blocked, ready, weekly, promoted]);
  const card = useRef<HTMLDivElement>(null);
  useReviewVisibility(card, !!visible && weekly === "shown", () => visit.showWeekly());
  if (!visible) return null;
  return (
    <Card ref={card} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
      <p>{t(weekly ? "weekly" : "catch-up")}</p>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/accounts/transactions/review"
          className={buttonVariants({ variant: "secondary" })}
          onClick={(event) => visit.stop(
            "clicked",
            document.hidden ? null : role,
            !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey),
          )}
        >
          {t("review-now")}
        </Link>
        <Button
          type="button"
          variant="ghost"
          onClick={() => visit.stop("dismissed", document.hidden ? null : role)}
        >
          {t("not-now")}
        </Button>
      </div>
    </Card>
  );
}
