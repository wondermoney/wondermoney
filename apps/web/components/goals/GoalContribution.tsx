"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { currencyDecimals } from "@wondermoney/shared/budget-recurrence";
import {
  type Contribution,
  contributionKey,
  goalContribution,
  stillCurrent,
} from "@wondermoney/shared/goal-contribution";
import { useLocale, useTranslations } from "next-intl";
import { useLayoutEffect, useState } from "react";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { usePlanningReview } from "@/lib/analytics/use-planning-review";
import useAccounts from "@/lib/api/account/useAccounts";
import type { GetGoalsResponse } from "@/lib/api/goals/types";
import useAvailableToAssign from "@/lib/api/goals/useAvailableToAssign";
import type { Household } from "@/lib/api/household/types";
import useHousehold from "@/lib/api/household/useHousehold";
import useProfile from "@/lib/api/user/useProfile";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";

import AssignMoneyDialog from "./AssignMoneyDialog";

type Props = { goals: UseQueryResult<GetGoalsResponse> };

export function GoalContribution({ goals }: Props) {
  const { hidden } = usePrivacyMode();
  const profile = useProfile();
  const household = useHousehold();
  const scope = contributionKey(profile.data, household.data);
  if (hidden || !scope || profile.isError || household.isError) return null;
  return (
    <Review
      key={scope}
      scope={scope}
      goals={goals}
      profile={profile}
      household={household}
    />
  );
}

function Review({
  scope,
  goals,
  profile,
  household,
}: Props & {
  scope: string;
  profile: ReturnType<typeof useProfile>;
  household: ReturnType<typeof useHousehold<Household>>;
}) {
  const t = useTranslations("goals.contribution");
  const locale = useLocale();
  const [editor, setEditor] = useState<{
    offer: Contribution;
    assigned: () => void;
  } | null>(null);
  const preview = editor?.offer;
  const { isDismissed, dismiss } = useDismissibleActivation(
    scope,
    32 * 86400000,
  );
  const accounts = useAccounts({ enabled: !isDismissed });
  const capacity = useAvailableToAssign({
    enabled: !isDismissed,
    refetchOnMount: "always",
    retry: false,
  });
  const offer = goalContribution(
    goals.data?.goals ?? [],
    capacity.data,
    accounts.data?.currencyCode,
    currencyDecimals,
  );
  const waiting =
    !preview &&
    (!capacity.isFetchedAfterMount ||
      [profile, household, accounts, goals, capacity].some(
        (q) => q.isFetching,
      ));
  const visible =
    !isDismissed && !accounts.isError && !capacity.isError && !waiting;
  const { card, review } = usePlanningReview(
    "goal_contribution",
    visible && !!offer && !goals.isError,
    !!preview,
  );
  const owner = household.data?.members.find(
    (member) => member.role === "owner",
  )?.appuserKey;
  useLayoutEffect(
    () => review.cancel,
    [
      review,
      owner,
      household.data?.viewerAppuserKey,
      offer?.goalKey,
      offer?.currencyCode,
      locale,
    ],
  );
  if (!visible || !offer) return null;

  const recheck = async (before: Contribution) => {
    const [list, balance, person] = await Promise.all([
      goals.refetch(),
      capacity.refetch(),
      profile.refetch(),
    ]);
    return (
      list.isSuccess &&
      balance.isSuccess &&
      person.isSuccess &&
      scope === contributionKey(person.data, household.data) &&
      stillCurrent(
        before,
        goalContribution(
          list.data.goals,
          balance.data,
          accounts.data?.currencyCode,
          currencyDecimals,
        ),
      )
    );
  };

  return (
    <div ref={card} className="space-y-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-2 font-medium">
        <span className="wrap-anywhere">{offer.name}</span>
        <Amount value={offer.amount} currency={offer.currencyCode} />
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {(["monthly", "remaining", "available"] as const).map((field) => (
          <div className="flex flex-wrap gap-x-2" key={field}>
            <dt className="text-muted-foreground">{t(field)}</dt>
            <dd>
              <Amount
                value={offer[field]}
                maximumFractionDigits={4}
                currency={offer.currencyCode}
              />
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">{t("why")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setEditor({ offer, assigned: review.open() })}
        >
          {t("review")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            review.dismiss();
            dismiss();
          }}
        >
          {t("dismiss")}
        </Button>
      </div>
      {preview &&
        preview.goalKey === offer.goalKey &&
        preview.currencyCode === offer.currencyCode && (
          <AssignMoneyDialog
            key={locale}
            goalKey={preview.goalKey}
            currencyCode={preview.currencyCode}
            isOpen
            onOpenChange={() => {
              review.cancel();
              setEditor(null);
            }}
            review={{
              offer: preview,
              recheck,
              onAssigned: () => {
                editor?.assigned();
                dismiss();
              },
            }}
          />
        )}
    </div>
  );
}
