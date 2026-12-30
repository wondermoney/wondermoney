"use client";

import {
  type ReturnVisit,
  type WeeklyReview as WeeklyState,
} from "@wondermoney/shared/return-visit";

import { hasRealTransaction } from "@/lib/account/real-transactions";
import useInsights from "@/lib/api/insights/useInsights";
import { useMobileCompanionQuery } from "@/lib/api/user/useMobileCompanion";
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
  const { latest } = useHomeLatestTransactions(null, false);
  const insights = useInsights(undefined, { enabled: false });
  const companion = useMobileCompanionQuery(false);
  const { isDismissed } = useDismissibleActivation("mobile-companion");
  const portfolio = useDismissibleActivation("net-worth-portfolio-link-suggestion");
  const checkCompanion = stores && !isDismissed;
  const queries = [
    latest,
    ...(insightsVisible ? [insights] : []),
    ...(checkCompanion ? [companion] : []),
  ];

  const waiting =
    preferencesBusy ||
    queries.some((q) => q.isPending || q.isFetching);
  const blocked =
    customizing ||
    queries.some((q) => q.isError) ||
    (portfolioVisible && !portfolio.isDismissed) ||
    (checkCompanion && companion.data === true) ||
    (insightsVisible && !!insights.data?.insights.length) ||
    (!waiting &&
      (setupPending ||
        latest.isPlaceholderData ||
        !hasRealTransaction(latest.data?.transactions.slice(0, LATEST_SHOWN))));

  return (
    <ReturnReview
      visit={visit}
      weekly={weekly}
      hidden={blocked}
      waiting={waiting}
    />
  );
}
