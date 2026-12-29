"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/Alert";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import type { Goal } from "@/lib/api/goals/types";
import { useUser } from "@/lib/auth/user-context";
import {
  forgetFirstBudget,
  pendingFirstBudget,
} from "@/lib/budget/first-budget";
import { goalProgress } from "@/lib/goals/progress";
import { useHydrated } from "@/lib/utils/useHydrated";

function MilestoneNotice({
  milestone,
}: {
  milestone: "first_budget" | "goal_reached";
}) {
  const t = useTranslations("milestones");
  useTrackNudgeShown(milestone, true);
  return (
    <Alert role="status">
      <AlertDescription>{t(milestone)}</AlertDescription>
    </Alert>
  );
}

export function GoalReachedNotice({ goal }: { goal: Goal }) {
  if (goal.status !== "active" || goalProgress(goal) !== 100) return null;
  return <MilestoneNotice milestone="goal_reached" />;
}

export function FirstBudgetNotice({ budgetKeys }: { budgetKeys: number[] }) {
  const user = useUser();
  const hydrated = useHydrated();
  return hydrated && user ? (
    <PendingBudgetNotice
      key={user.id}
      userId={user.id}
      budgetKeys={budgetKeys}
    />
  ) : null;
}

function PendingBudgetNotice({
  userId,
  budgetKeys,
}: {
  userId: string;
  budgetKeys: number[];
}) {
  const [saved] = useState(() => pendingFirstBudget(userId));
  const visible = saved !== null && budgetKeys.includes(saved);
  useEffect(() => {
    if (visible) forgetFirstBudget(userId);
  }, [userId, visible]);
  return visible ? <MilestoneNotice milestone="first_budget" /> : null;
}
