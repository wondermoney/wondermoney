import { TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Timeline } from "@/components/ui/Timeline";
import type { GoalActivity } from "@/lib/api/goals/types";
import type { GoalActivityPages } from "@/lib/api/goals/useGoalActivity";
import { formatGoalDate } from "@/lib/goals/format";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";

function formatActivityAmount(
  activity: GoalActivity,
  locale: string,
  fallbackCurrencyCode: string | undefined,
  formatGoalCurrency: ReturnType<typeof useFormatGoalCurrency>,
) {
  if (activity.amount == null) return null;
  return formatGoalCurrency(
    activity.amount,
    activity.currencyCode ?? fallbackCurrencyCode,
    locale,
  );
}

/** The goal's activity, newest first; "Load more" reaches the entries past the first page. */
export default function GoalActivityList({
  activity: activityPages,
  currencyCode,
}: {
  activity: GoalActivityPages;
  currencyCode?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  if (activityPages.isLoading)
    return (
      <section className="border-border text-muted-foreground border-t pt-6 sm:pt-8 text-sm">
        {t("goals.activity")}
      </section>
    );
  // A failed later page keeps the entries already loaded.
  if (activityPages.isError && activityPages.activities.length === 0)
    return (
      <section className="border-border text-muted-foreground border-t pt-6 sm:pt-8 text-sm">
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
    <section className="border-border space-y-4 border-t pt-6 sm:pt-8">
      <h2 className="text-foreground text-lg font-semibold tracking-tight">
        {t("goals.activity")}
      </h2>
      {/* A rail rather than rules between rows: this is a sequence of things
          that happened, and drawing it as one makes the order the point.
          § 9 Timeline. The newest entry is emphasised because it is the
          state the goal is currently in. */}
      {activities.length ? (
        <Timeline
          items={activities.map((activity, index) => ({
            key: activity.goalActivityKey,
            emphasis: index === 0,
            title: t(`goals.goal-activity-${activity.type}`),
            timestamp: formatGoalDate(activity.occurredAt, locale),
            // The funded transaction was retracted by the bank but the goal still pays
            // for it. Text plus an icon, never colour alone. There is no reversal action in the
            // web UI yet, so this only warns.
            description: activity.transactionExpired ? (
              <span className="text-warning-text inline-flex items-start gap-1">
                <TriangleAlert
                  className="mt-0.5 size-3 shrink-0"
                  aria-hidden="true"
                />
                <span>{t("goals.goal-activity-transaction-expired")}</span>
              </span>
            ) : undefined,
            trailing: (() => {
              const amount = formatActivityAmount(
                activity,
                locale,
                currencyCode,
                formatGoalCurrency,
              );
              return amount ? (
                <p className="text-foreground font-mono text-sm whitespace-nowrap tabular-nums">
                  {amount}
                </p>
              ) : null;
            })(),
          }))}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          {t("goals.activity-empty")}
        </p>
      )}
      {activityPages.hasMore ? (
        <Button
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
    </section>
  );
}
