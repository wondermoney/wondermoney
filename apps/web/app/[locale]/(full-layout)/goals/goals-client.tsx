"use client";

import { ListFilter, Plus, RotateCcw } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import { GoalReachedNotice } from "@/components/activation/MilestoneNotice";
import DebtStrategySection from "@/components/goals/DebtStrategySection";
import GoalCard from "@/components/goals/GoalCard";
import { GoalContribution } from "@/components/goals/GoalContribution";
import GoalCreateDialog from "@/components/goals/GoalCreateDialog";
import GoalsEmptyState from "@/components/goals/GoalsEmptyState";
import GoalsLead from "@/components/goals/GoalsLead";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Section } from "@/components/ui/RuledSection";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import type { Goal } from "@/lib/api/goals/types";
import useGoals from "@/lib/api/goals/useGoals";
import useRestoreGoal from "@/lib/api/goals/useRestoreGoal";
import { goalsForView } from "@/lib/goals/view";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useWriterForm } from "@/lib/household/useStaysOpen";

import GoalsSkeleton from "./loading";

function ArchivedGoalCard({
  goal,
  canWrite,
}: {
  goal: Goal;
  canWrite: boolean;
}) {
  const t = useTranslations();
  const mutation = useRestoreGoal(goal.goalKey);

  const restore = async () => {
    try {
      await mutation.mutateAsync();
      toast.success(t("goals.restore-success"));
    } catch (error) {
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
        });
        return;
      }
      toast.error(t("goals.restore-error"));
    }
  };

  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1 opacity-60">
        <GoalCard goal={goal} />
      </div>
      {canWrite && (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={restore}
          disabled={mutation.isPending}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          {t("goals.restore")}
        </Button>
      )}
    </div>
  );
}

export function GoalsClient() {
  const t = useTranslations();
  const { canWrite } = useHouseholdWriteAccess();
  const searchParams = useSearchParams();
  const [createGoalOpen, setCreateGoalOpen] = useState(searchParams.get("create") === "true");
  const [showAchieved, setShowAchieved] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const query = useGoals({
    includeArchived: true,
  });

  const { data, error, isError, isLoading, refetch } = query;
  const openCreateGoal = () => setCreateGoalOpen(true);
  const showCreateGoal = useWriterForm(createGoalOpen);

  if (isLoading) return <GoalsSkeleton />;

  if (isError) {
    return <DataLoadError error={error} onRetry={() => void refetch()} />;
  }

  const allGoals = data?.goals ?? [];
  const current = goalsForView(allGoals, "active");
  const activeGoals = current.filter((goal) => goal.status !== "completed");
  const goals = showAchieved ? current : activeGoals;
  const archivedGoals = goalsForView(allGoals, "archived");

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      {(canWrite || showCreateGoal) && (
        <GoalCreateDialog isOpen={showCreateGoal} setOpen={setCreateGoalOpen} />
      )}

      <div className="flex flex-col gap-4 sm:gap-6">
        <PageHeader
          title={t("goals.title")}
          actions={
            allGoals.length > 0 ? (
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground max-sm:size-11"
                      aria-label={t("filters")}
                      title={t("filters")}
                    >
                      <ListFilter aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuCheckboxItem
                      checked={showAchieved}
                      onCheckedChange={setShowAchieved}
                    >
                      {t("goals.show-achieved")}
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuCheckboxItem
                      checked={showArchived}
                      onCheckedChange={setShowArchived}
                    >
                      {t("goals.show-archived")}
                    </DropdownMenuCheckboxItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {canWrite && (
                  <ToolbarAction
                    label={t("goals.create")}
                    icon={<Plus className="size-4" aria-hidden="true" />}
                    onClick={openCreateGoal}
                  />
                )}
              </>
            ) : null
          }
        />
        <GoalsLead goals={activeGoals} />
        {canWrite &&
          activeGoals.some(
            (goal) => goal.type === "save_up" && goal.status === "active",
          ) && <GoalContribution goals={query} />}
      </div>

      {allGoals.length === 0 ? (
        <GoalsEmptyState onCreateGoal={canWrite ? openCreateGoal : undefined} />
      ) : goals.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("goals.no-active")}</p>
      ) : (
        <ul className="border-border divide-border divide-y border-y">
          {goals.map((goal) => (
            <li key={goal.goalKey}>
              <GoalCard goal={goal} />
              <GoalReachedNotice goal={goal} />
            </li>
          ))}
        </ul>
      )}

      {activeGoals.length > 0 ? <DebtStrategySection /> : null}

      {showArchived ? (
        <Section id="archived-goals-heading" title={t("goals.tab-archived")}>
          {archivedGoals.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("goals.archived-empty")}
            </p>
          ) : (
            <ul className="divide-border divide-y">
              {archivedGoals.map((goal) => (
                <li key={goal.goalKey}>
                  <ArchivedGoalCard goal={goal} canWrite={canWrite} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}
    </div>
  );
}
