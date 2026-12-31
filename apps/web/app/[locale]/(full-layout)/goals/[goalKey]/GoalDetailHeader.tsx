import { roundDownToCurrency } from "@wondermoney/shared/budget-recurrence";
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
import { isPaymentTooLow } from "@/lib/goals/progress";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";

function getCurrency(goal: Goal) {
  return (
    goal.currencyCode ??
    (typeof goal.currencyKey === "object" && goal.currencyKey?.code
      ? goal.currencyKey.code
      : undefined)
  );
}

/** How an active goal is doing, as on the phone; any other status is the badge. */
const PROGRESS_STATUS = {
  behind: { label: "goals.status-behind", tone: "warning" },
  funded: { label: "goals.status-funded", tone: "success" },
  on_track: { label: "goals.status-on-track", tone: "success" },
} as const;

type GoalDetailHeaderProps = {
  readonly editable: boolean;
  readonly goal: Goal;
  readonly onArchive: () => void;
  readonly onAssignMoney: () => void;
  readonly onEdit: () => void;
  readonly onMoveMoneyOut: () => void;
  readonly summary: GoalSummary;
};

export default function GoalDetailHeader({
  editable,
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
  const status =
    goal.status === "active" &&
    goal.targetAmount > 0 &&
    summary.status !== "paused"
      ? PROGRESS_STATUS[summary.status]
      : undefined;
  const paymentTooLow = isPaymentTooLow(summary);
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
      value={roundDownToCurrency(summary.availableAmount, currency ?? "")}
      currency={currency}
      valueLabel={t("goals.available")}
      status={
        status && {
          label: t(paymentTooLow ? "goals.debt-never-pays-off" : status.label),
          tone: status.tone,
        }
      }
      actions={
        editable ? (
          <>
            <PageActionsMenu
              actions={[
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
              className="max-sm:px-2"
              label={t("goals.assign-money")}
              icon={<Plus className="hidden sm:block" aria-hidden />}
              onClick={onAssignMoney}
            />
            <ToolbarAction
              className="max-sm:px-2"
              label={t("goals.move-money-out")}
              icon={<ArrowUpRight className="hidden sm:block" aria-hidden />}
              variant="secondary"
              disabled={summary.availableAmount <= 0}
              onClick={onMoveMoneyOut}
            />
          </>
        ) : undefined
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
