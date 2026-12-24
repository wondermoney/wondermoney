import { useLocale, useTranslations } from "next-intl";

import type { Goal, GoalSummary } from "@/lib/api/goals/types";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";

function currencyFor(goal: Goal) {
  return (
    goal.currencyCode ??
    (typeof goal.currencyKey === "object" && goal.currencyKey?.code
      ? goal.currencyKey.code
      : undefined)
  );
}
export default function GoalFundingPanel({
  goal,
  summary,
}: {
  goal: Goal;
  summary: GoalSummary;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const c = currencyFor(goal);

  return (
    <section className="border-border space-y-4 border-t pt-6 sm:pt-8">
      <h2 className="text-foreground text-lg font-semibold tracking-tight">
        {t("goals.monthly-contribution")}
      </h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label={t("goals.assigned-this-month")}
          value={formatGoalCurrency(summary.assignedThisMonth, c, locale)}
        />
        <Stat
          label={t("goals.needed-this-month")}
          value={
            summary.requiredMonthlyContribution === null
              ? "—"
              : formatGoalCurrency(
                  summary.requiredMonthlyContribution,
                  c,
                  locale,
                )
          }
        />
        <Stat
          label={t("goals.short-by")}
          value={
            summary.monthlyShortfall === null
              ? "—"
              : formatGoalCurrency(summary.monthlyShortfall, c, locale)
          }
        />
      </div>
      <p className="text-muted-foreground text-sm">
        {t("goals.budget-explainer")}
      </p>
      {/* No Assign money / Move money out pair here: the header already has
          it, and repeating it would put two primaries on one screen for the
          same action. The header owns them; this panel reports the numbers. */}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="font-mono text-lg font-semibold">{value}</p>
    </div>
  );
}
