"use client";

import {
  canReviewThisWeek,
  type ReturnVisit,
  type WeeklyReview as WeeklyState,
} from "@wondermoney/shared/return-visit";

import { hasRealTransaction } from "@/lib/account/real-transactions";
import useAccounts from "@/lib/api/account/useAccounts";
import { useExistingAccountOffers } from "@/lib/api/banking/useExistingAccountOffers";
import { useReconnectCardQuestions } from "@/lib/api/banking/useReconnectCardQuestions";
import useHousehold from "@/lib/api/household/useHousehold";
import useInsights from "@/lib/api/insights/useInsights";
import {
  useConfirmedFeature,
  useInstanceKnown,
} from "@/lib/api/instance/useInstance";
import { useOnboardingBootstrap } from "@/lib/api/user/useCompleteVersionedOnboarding";
import { useMobileCompanionQuery } from "@/lib/api/user/useMobileCompanion";
import { isPasskeyOfferPending } from "@/lib/auth/passkey-offer";
import { findMe } from "@/lib/household/permissions";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";

import { ReturnReview } from "./ReturnReview";
import { LATEST_SHOWN, useHomeLatestTransactions } from "./useHomeTransactions";

/** Observe Home's other prompts without enabling a hidden section or a disabled integration. */
export function WeeklyReview({
  visit,
  weekly,
  setupPending,
  customizing,
  preferencesBusy,
  stores,
  insightsVisible,
  portfolioVisible,
}: {
  visit: ReturnVisit;
  weekly: NonNullable<WeeklyState>;
  setupPending: boolean;
  customizing: boolean;
  preferencesBusy: boolean;
  stores: boolean;
  insightsVisible: boolean;
  portfolioVisible: boolean;
}) {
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
  const { latest } = useHomeLatestTransactions(null, false);
  const offers = useExistingAccountOffers({ enabled: false });
  const questions = useReconnectCardQuestions({ enabled: false });
  const insights = useInsights(undefined, { enabled: false });
  const companion = useMobileCompanionQuery(false);
  const { isDismissed } = useDismissibleActivation("mobile-companion");
  const checkCompanion = stores && !isDismissed;
  const queries = [
    onboarding,
    household,
    accounts,
    latest,
    offers,
    questions,
    ...(insightsVisible ? [insights] : []),
    ...(checkCompanion ? [companion] : []),
  ];

  const waiting =
    !known ||
    preferencesBusy ||
    queries.some((q) => q.isPending || q.isFetching);
  const role = household.data && findMe(household.data, null)?.role;
  const blocked =
    customizing ||
    queries.some((q) => q.isError) ||
    (passkey && isPasskeyOfferPending()) ||
    !!offers.data?.offers.length ||
    !!questions.data?.questions.length ||
    portfolioVisible ||
    (checkCompanion && companion.data === true) ||
    (insightsVisible && !!insights.data?.insights.length) ||
    (!waiting &&
      (setupPending ||
        onboarding.data?.onboarding.completed !== true ||
        !canReviewThisWeek(role, accounts.data?.accounts) ||
        latest.isPlaceholderData ||
        !hasRealTransaction(latest.data?.transactions.slice(0, LATEST_SHOWN))));

  return (
    <ReturnReview
      visit={visit}
      weekly={weekly}
      files={files}
      banking={banking}
      hidden={blocked}
      waiting={waiting}
    />
  );
}
