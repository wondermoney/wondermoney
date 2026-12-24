"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { DateBlock } from "@/components/ui/DateBlock";
import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";
import {
  transactionDateEnd,
  transactionDisplayDate,
} from "@/lib/utils/transaction-date";

import { RecurringAmountDisplay } from "./RecurringAmountDisplay";
import { RecurringTile } from "./RecurringTile";

const SHOWN = 6;

/** The next payments, soonest first: the day, what it is and how much. */
export function RecurringUpcomingTimeline({
  items,
  getCurrencyCode,
  describe,
  emptyState = null,
  referenceTime = Number.NEGATIVE_INFINITY,
}: {
  items: RecurringItem[];
  getCurrencyCode: (item: RecurringItem) => string | undefined;
  /** The line under the name: what kind of payment it is, how often it comes. */
  describe: (item: RecurringItem) => ReactNode;
  emptyState?: ReactNode;
  referenceTime?: number;
}) {
  const t = useTranslations("recurring");
  const [showAll, setShowAll] = useState(false);
  // Still to come: a date-only expected date (a bank booking's) until its own day is over on the
  // viewer's calendar, any other until its instant.
  const upcoming = items
    .flatMap((item) =>
      item.nextExpectedAt &&
      transactionDateEnd(item.nextExpectedAt).getTime() > referenceTime
        ? [{ item, date: transactionDisplayDate(item.nextExpectedAt) }]
        : [],
    )
    .sort((left, right) => left.date.getTime() - right.date.getTime());
  const more = upcoming.length - SHOWN;

  if (upcoming.length === 0) return <>{emptyState}</>;

  return (
    <>
      <ul className="divide-border divide-y">
        {(showAll ? upcoming : upcoming.slice(0, SHOWN)).map(
          ({ item, date }) => (
            <li
              key={item.recurringSeriesKey}
              className="flex items-center gap-3 py-3 first:pt-0"
            >
              <DateBlock date={date} />
              <RecurringTile item={item} />
              <div className="min-w-0 flex-1">
                <p className="text-foreground truncate text-sm font-medium">
                  {item.displayName}
                </p>
                <p className="text-muted-foreground truncate text-xs">
                  {describe(item)}
                </p>
              </div>
              <RecurringAmountDisplay
                item={item}
                currencyCode={getCurrencyCode(item)}
                className="shrink-0 text-sm"
              />
            </li>
          ),
        )}
      </ul>
      {more > 0 ? (
        <Button
          type="button"
          variant="link"
          className="mt-3 h-auto p-0 max-sm:min-h-11"
          aria-expanded={showAll}
          onClick={() => setShowAll((shown) => !shown)}
        >
          {showAll ? t("showLess") : t("showMore", { count: more })}
        </Button>
      ) : null}
    </>
  );
}
