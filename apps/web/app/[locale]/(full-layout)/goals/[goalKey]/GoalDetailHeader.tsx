import { Archive, ArrowLeft, MoreHorizontal, Pencil } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef } from "react";

import GoalStatusBadge from "@/components/goals/GoalStatusBadge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LeadProgress } from "@/components/ui/LeadProgress";
import { ObjectHeader } from "@/components/ui/ObjectHeader";
import { LeadStat } from "@/components/ui/PageLead";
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
  const dialogOpenedFromMenu = useRef(false);
  const currency = getCurrency(goal);
  const progress = Math.min(100, Math.max(0, summary.progressPercentage ?? 0));

  const openManagementDialog = (openDialog: () => void) => {
    dialogOpenedFromMenu.current = true;
    openDialog();
  };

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
        <div className="flex flex-wrap gap-2">
          <Button onClick={onAssignMoney}>{t("goals.assign-money")}</Button>
          <Button variant="secondary" onClick={onMoveMoneyOut}>
            {t("goals.move-money-out")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              {/* Ghost, not outline: this sits beside a solid primary and a
                  secondary, and a violet-bordered violet-lettered button
                  pulled as much attention as the primary next to it. */}
              <Button
                variant="ghost"
                className="text-muted-foreground hover:text-foreground"
              >
                <MoreHorizontal className="mr-2 size-4" aria-hidden="true" />
                {t("goals.manage")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              onCloseAutoFocus={(event) => {
                if (!dialogOpenedFromMenu.current) return;
                event.preventDefault();
                dialogOpenedFromMenu.current = false;
                document
                  .querySelector<HTMLElement>(
                    '[role="alertdialog"] button, [role="dialog"] button',
                  )
                  ?.focus();
              }}
            >
              <DropdownMenuItem onSelect={() => openManagementDialog(onEdit)}>
                <Pencil className="mr-2 size-4" aria-hidden="true" />
                {t("goals.edit")}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-destructive-text focus:text-destructive-text"
                onSelect={() => openManagementDialog(onArchive)}
              >
                <Archive className="mr-2 size-4" aria-hidden="true" />
                {t("goals.archive")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      }
    >
      <div className="grid items-end gap-8 lg:grid-cols-2 lg:gap-16">
        <dl className="flex flex-wrap gap-x-8 gap-y-4">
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
        </dl>
        <LeadProgress
          value={progress}
          start={
            <span className="text-foreground font-mono">
              {formatGoalPercentage(progress, locale)}
            </span>
          }
        />
      </div>
    </ObjectHeader>
  );
}
