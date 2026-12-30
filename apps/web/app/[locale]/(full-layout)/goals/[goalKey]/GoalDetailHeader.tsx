import { Archive, ArrowUpRight, Pencil, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import GoalStatusBadge from "@/components/goals/GoalStatusBadge";
import { PageActionsMenu } from "@/components/layout/PageActionsMenu";
import { LeadProgress } from "@/components/ui/LeadProgress";
import { ObjectHeader } from "@/components/ui/ObjectHeader";
import { LeadStat } from "@/components/ui/PageLead";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import type { Goal, GoalSummary } from "@/lib/api/goals/types";
import { formatGoalDate, formatGoalPercentage } from "@/lib/goals/format";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";

function getCurrency(goal: Goal) {
  return (
    goal.currencyCode ??
    (typeof goal.currencyKey === "object" && goal.currencyKey?.code
      ? goal.currencyKey.code
      : undefined)
  );
}

type GoalDetailHeaderProps = {
  readonly goal: Goal;
  readonly onArchive: () => void;
  readonly onAssignMoney: () => void;
  readonly onEdit: () => void;
  readonly onMoveMoneyOut: () => void;
  readonly summary: GoalSummary;
};

export default function GoalDetailHeader({
  goal,
  onArchive,
  onAssignMoney,
  onEdit,
  onMoveMoneyOut,
  summary,
}: GoalDetailHeaderProps) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const currency = getCurrency(goal);
  const progress = Math.min(100, Math.max(0, summary.progressPercentage ?? 0));

  return (
    // One header for the goal, on the shared ObjectHeader. "Available" was
    // both the object's key figure and the first cell of the 3-up grid below
    // — the same number twice, which is the defect fixed on goal *cards* in
    // 0b218f2c. It leads here; the grid keeps what is genuinely additional.
    <ObjectHeader
      backHref="/goals"
      backLabel={t("goals.title")}
      title={goal.name}
      subtitle={goal.description || undefined}
      badges={
        goal.status === "active" ? null : (
          <GoalStatusBadge
            label={t(`goals.status-${goal.status}`)}
            status={goal.status}
          />
        )
      }
      value={summary.availableAmount}
      currency={currency}
      valueLabel={t("goals.available")}
      actions={
        <>
          <PageActionsMenu
            actions={[
              {
                icon: ArrowUpRight,
                label: t("goals.move-money-out"),
                onSelect: onMoveMoneyOut,
              },
              { icon: Pencil, label: t("goals.edit"), onSelect: onEdit },
              {
                icon: Archive,
                label: t("goals.archive"),
                destructive: true,
                onSelect: onArchive,
              },
            ]}
          />
          <ToolbarAction
            label={t("goals.assign-money")}
            icon={<Plus aria-hidden />}
            onClick={onAssignMoney}
          />
        </>
      }
      stats={
        <>
          <LeadStat label={t("goals.target-amount")}>
            {formatGoalCurrency(goal.targetAmount, currency, locale)}
          </LeadStat>
          {goal.targetDate ? (
            <LeadStat label={t("goals.target-date")}>
              <span className="font-sans">
                {formatGoalDate(goal.targetDate, locale, "UTC")}
              </span>
            </LeadStat>
          ) : null}
        </>
      }
      aside={
        <LeadProgress
          value={progress}
          start={
            <span className="text-foreground font-mono">
              {formatGoalPercentage(progress, locale)}
            </span>
          }
        />
      }
    />
  );
}
