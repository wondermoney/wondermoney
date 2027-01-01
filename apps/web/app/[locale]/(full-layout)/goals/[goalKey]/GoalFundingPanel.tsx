import {
  roundDownToCurrency,
  roundUpToCurrency,
} from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";

import { LeadStat } from "@/components/ui/PageLead";
import { Section } from "@/components/ui/RuledSection";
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
    <Section id="goal-funding-heading" title={t("goals.monthly-contribution")}>
      <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-4">
        <LeadStat label={t("goals.assigned-this-month")}>
          {formatGoalCurrency(
            roundDownToCurrency(summary.assignedThisMonth, c ?? ""),
            c,
            locale,
          )}
        </LeadStat>
        <LeadStat label={t("goals.needed-this-month")}>
          {summary.requiredMonthlyContribution === null
            ? "—"
            : formatGoalCurrency(
                roundUpToCurrency(summary.requiredMonthlyContribution, c ?? ""),
                c,
                locale,
              )}
        </LeadStat>
        <LeadStat label={t("goals.short-by")}>
          {summary.monthlyShortfall === null
            ? "—"
            : formatGoalCurrency(summary.monthlyShortfall, c, locale)}
        </LeadStat>
      </dl>
      <p className="text-muted-foreground text-sm">
        {t("goals.budget-explainer")}
      </p>
      {/* No Assign money / Move money out pair here: the header already has
          it, and repeating it would put two primaries on one screen for the
          same action. The header owns them; this panel reports the numbers. */}
    </Section>
  );
}
