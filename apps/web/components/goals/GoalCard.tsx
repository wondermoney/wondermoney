import { roundDownToCurrency } from "@wondermoney/shared/budget-recurrence";
import { Landmark, Target } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import GoalProgressBar from "@/components/goals/GoalProgressBar";
import GoalStatusBadge from "@/components/goals/GoalStatusBadge";
import { IconTile } from "@/components/ui/IconTile";
import { Link } from "@/components/ui/Link";
import type { Goal } from "@/lib/api/goals/types";
import { formatGoalDate, formatGoalPercentage } from "@/lib/goals/format";
import { goalCurrency } from "@/lib/goals/goals-total";
import { goalProgress } from "@/lib/goals/progress";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";

/**
 * One goal as a ledger row: what it is, how far along, and its figure. The
 * whole row opens the goal; the hover wash is the only frame it gets.
 */
export default function GoalCard({ goal }: { goal: Goal }) {
  const t = useTranslations("goals");
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const currency = goalCurrency(goal);
  const isDebt = goal.type === "debt_paydown";
  const projection = goal.summary?.debtProjection;
  // The same figure as the goal's own page.
  const progress = goalProgress(goal);
  const amount = isDebt
    ? (projection?.currentBalance ?? goal.currentBalance ?? null)
    : goal.summary
      ? roundDownToCurrency(goal.summary.availableAmount, currency ?? "")
      : null;

  let note: ReactNode;
  if (!isDebt) {
    note = t("of-target", {
      amount: formatGoalCurrency(goal.targetAmount ?? 0, currency, locale),
    });
  } else if (projection?.paysOff && projection.payoffDate) {
    note = `${t("debt-payoff-by")} ${formatGoalDate(projection.payoffDate, locale, "UTC")}`;
  } else {
    note = t(
      projection && !projection.paysOff
        ? "debt-never-pays-off"
        : "debt-payoff-timeline",
    );
  }

  return (
    <Link
      href={`/goals/${goal.goalKey}`}
      className="hover:bg-foreground/5 -mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-3 rounded-md px-2 py-4 transition-colors duration-[var(--duration-micro)] motion-reduce:transition-none md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_minmax(9rem,1fr)]"
    >
      <div className="flex min-w-0 items-center gap-3">
        <IconTile icon={isDebt ? Landmark : Target} />
        <div className="min-w-0">
          <h2 className="text-foreground truncate text-sm font-medium">
            {goal.name}
          </h2>
          <p className="text-muted-foreground text-xs">
            {t(isDebt ? "type-debt_paydown" : "type-save_up")}
          </p>
        </div>
        {/* Active is what a goal in this list is; only the exceptions say so. */}
        {goal.status === "active" ? null : (
          <GoalStatusBadge
            label={t(`status-${goal.status}`)}
            status={goal.status}
          />
        )}
      </div>
      <div className="text-right md:order-last">
        <p className="text-foreground font-mono text-sm whitespace-nowrap">
          {amount === null ? "—" : formatGoalCurrency(amount, currency, locale)}
        </p>
        <p className="text-muted-foreground text-xs">
          {t(isDebt ? "debt-remaining" : "available")}
        </p>
      </div>
      <div className="col-span-2 md:col-span-1">
        {progress === null ? null : <GoalProgressBar value={progress} />}
        <div className="text-muted-foreground mt-2 flex items-center justify-between gap-3 text-xs">
          <span>
            {progress === null ? "—" : formatGoalPercentage(progress, locale)}
          </span>
          <span>{note}</span>
        </div>
      </div>
    </Link>
  );
}
