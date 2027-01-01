import {
  isBelowSmallestAmount,
  roundDownToCurrency,
  smallestAmount,
} from "@wondermoney/shared/budget-recurrence";
import { TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { DateBlock } from "@/components/ui/DateBlock";
import { Section } from "@/components/ui/RuledSection";
import type { GoalActivityType } from "@/lib/api/goals/types";
import type { GoalActivityPages } from "@/lib/api/goals/useGoalActivity";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";
import { cn } from "@/lib/utils";

/** Which way an entry moves the goal's money; the API sends amounts unsigned. */
const DIRECTION: Partial<Record<GoalActivityType, "+" | "\u2212">> = {
  assigned: "+",
  moved_in: "+",
  moved_out: "\u2212",
  spent_from_goal: "\u2212",
  transaction_funding_reversed: "+",
};

/** The goal's activity, newest first; "Load more" reaches the entries past the first page. */
export default function GoalActivityList({
  activity: activityPages,
  currencyCode,
  onUndoFunding,
}: {
  activity: GoalActivityPages;
  currencyCode?: string;
  /** Undoes a payment still standing. Omitted for someone who can't change the goal. */
  onUndoFunding?: (funding: {
    amount: string;
    goalTransactionFundingKey: number;
  }) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  if (activityPages.isLoading)
    return (
      <section className="border-border text-muted-foreground border-t pt-6 text-sm sm:pt-8">
        {t("goals.activity")}
      </section>
    );
  // A failed later page keeps the entries already loaded.
  if (activityPages.isError && activityPages.activities.length === 0)
    return (
      <section className="border-border text-muted-foreground border-t pt-6 text-sm sm:pt-8">
        <p role="alert">{t("server-error")}</p>
        <Button
          className="mt-2"
          variant="outline"
          size="sm"
          onClick={activityPages.retry}
        >
          {t("try-again")}
        </Button>
      </section>
    );
  const { activities } = activityPages;
  return (
    <Section id="goal-activity-heading" title={t("goals.activity")}>
      {activities.length ? (
        <ul>
          {activities.map((activity) => {
            const date = new Date(activity.occurredAt);
            const currency = activity.currencyCode ?? currencyCode;
            const fundingKey = activity.goalTransactionFundingKey;
            const isRest = isBelowSmallestAmount(
              activity.amount ?? 0,
              currency ?? "",
            );
            // Rounded down, as when it was confirmed: all of 6.0068 was 6.00.
            const amount =
              activity.amount == null
                ? null
                : isRest
                  ? t("goals.less-than-amount", {
                      amount: formatGoalCurrency(
                        smallestAmount(currency ?? ""),
                        currency,
                        locale,
                      ),
                    })
                  : formatGoalCurrency(
                      roundDownToCurrency(activity.amount, currency ?? ""),
                      currency,
                      locale,
                    );
            return (
              <li
                key={activity.goalActivityKey}
                className="border-border flex items-center gap-4 border-b py-3 last:border-b-0"
              >
                <DateBlock date={date} />
                <div className="min-w-0 flex-1">
                  <p className="text-foreground text-sm font-medium">
                    {t(`goals.goal-activity-${activity.type}`)}
                  </p>
                  {activity.note ? (
                    <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                      {activity.note}
                    </p>
                  ) : null}
                  {/* The day and month alone say this year. */}
                  {date.getFullYear() === new Date().getFullYear() ? null : (
                    <p className="text-muted-foreground text-xs">
                      {date.getFullYear()}
                    </p>
                  )}
                  {/* The funded transaction was retracted by the bank but the
                      goal still pays for it. Text plus an icon, never colour
                      alone. */}
                  {activity.transactionExpired ? (
                    <p className="text-warning-text mt-1 flex items-start gap-1 text-xs">
                      <TriangleAlert
                        className="mt-0.5 size-3 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        {t("goals.goal-activity-transaction-expired")}
                      </span>
                    </p>
                  ) : null}
                  {onUndoFunding && fundingKey && amount ? (
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 text-xs underline underline-offset-4 max-sm:min-h-11"
                      aria-label={t("goals.undo-funding-label", { amount })}
                      onClick={() =>
                        onUndoFunding({
                          amount,
                          goalTransactionFundingKey: fundingKey,
                        })
                      }
                    >
                      {t("goals.undo-funding")}
                    </Button>
                  ) : null}
                </div>
                {amount ? (
                  <p
                    className={cn(
                      "shrink-0 font-mono text-sm whitespace-nowrap",
                      DIRECTION[activity.type] === "+"
                        ? "text-success-text"
                        : "text-foreground",
                    )}
                  >
                    {isRest ? null : DIRECTION[activity.type]}
                    {amount}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">
          {t("goals.activity-empty")}
        </p>
      )}
      {activityPages.hasMore ? (
        <Button
          className="mt-4"
          variant="outline"
          size="sm"
          onClick={activityPages.loadMore}
          disabled={activityPages.isLoadingMore}
        >
          {activityPages.isLoadingMore
            ? t("loading")
            : activityPages.isLoadMoreError
              ? t("try-again")
              : t("load-more")}
        </Button>
      ) : null}
    </Section>
  );
}
