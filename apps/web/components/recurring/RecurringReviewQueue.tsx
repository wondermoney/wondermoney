"use client";

import { needsRecurringReview } from "@wondermoney/shared/recurring-review";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";
import { cn } from "@/lib/utils";

import { RecurringAmountDisplay } from "./RecurringAmountDisplay";
import { RecurringTile } from "./RecurringTile";

type ReviewItem = RecurringItem;

export interface RecurringReviewQueueLabels {
  confirmAction: ReactNode;
  dismissAction: ReactNode;
  confirmActionLabel?: (merchant: string) => string;
  dismissActionLabel?: (merchant: string) => string;
  editAction?: ReactNode;
  editActionLabel?: (merchant: string) => string;
  emptyState?: ReactNode;
  explainability?: (item: ReviewItem) => ReactNode;
  occurrenceCount?: (count: number) => ReactNode;
  cadenceLabels?: Partial<Record<ReviewItem["cadence"], ReactNode>>;
  typeLabels?: Partial<Record<ReviewItem["type"], ReactNode>>;
  itemClassName?: string;
}

export interface RecurringReviewQueueProps {
  items: ReviewItem[];
  currencyCode?: string;
  getCurrencyCode?: (item: ReviewItem) => string | undefined;
  locale?: string;
  labels: RecurringReviewQueueLabels;
  onConfirm?: (recurringSeriesKey: number) => void | Promise<void>;
  onDismiss?: (recurringSeriesKey: number) => void | Promise<void>;
  onEdit?: (recurringSeriesKey: number) => void;
  /** False on a payment of an account the person can only view: its row offers nothing. */
  canEditItem?: (item: ReviewItem) => boolean;
  isItemPending?: (recurringSeriesKey: number) => boolean;
  className?: string;
}

const sortQueueItems = (items: ReviewItem[]) =>
  [...items].sort((left, right) => {
    if (right.occurrenceCount !== left.occurrenceCount) {
      return right.occurrenceCount - left.occurrenceCount;
    }
    return left.displayName.localeCompare(right.displayName);
  });

export function RecurringReviewQueue({
  items,
  currencyCode,
  getCurrencyCode,
  locale,
  labels,
  onConfirm,
  onDismiss,
  onEdit,
  canEditItem = () => true,
  isItemPending,
  className,
}: RecurringReviewQueueProps) {
  const orderedItems = sortQueueItems(items.filter(needsRecurringReview));

  if (orderedItems.length === 0) {
    return labels.emptyState ? <>{labels.emptyState}</> : null;
  }

  return (
    <ul className={cn("divide-border divide-y", className)}>
      {orderedItems.map((item) => {
        const explainability = labels.explainability?.(item);

        return (
          <li
            key={item.recurringSeriesKey}
            className={cn(
              "flex flex-col gap-3 py-4 first:pt-0 md:flex-row md:items-center md:justify-between md:gap-6",
              labels.itemClassName,
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <RecurringTile item={item} />
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-sm font-medium">
                  {item.displayName}
                </h3>
                <p className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                  {labels.typeLabels?.[item.type] ? (
                    <span>{labels.typeLabels[item.type]}</span>
                  ) : null}
                  {labels.cadenceLabels?.[item.cadence] ? (
                    <span>{labels.cadenceLabels[item.cadence]}</span>
                  ) : null}
                  <span>
                    {labels.occurrenceCount?.(item.occurrenceCount) ??
                      new Intl.NumberFormat(locale).format(
                        item.occurrenceCount,
                      )}
                  </span>
                  {explainability ? <span>{explainability}</span> : null}
                </p>
              </div>
              <RecurringAmountDisplay
                item={item}
                currencyCode={
                  getCurrencyCode?.(item) ?? currencyCode ?? item.currency?.code
                }
                locale={locale}
                className="shrink-0 text-sm"
              />
            </div>

            {(onConfirm || onDismiss || onEdit) && canEditItem(item) ? (
              <div className="flex flex-wrap gap-2">
                {onConfirm ? (
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-11 lg:min-h-9"
                    aria-label={labels.confirmActionLabel?.(item.displayName)}
                    onClick={() => onConfirm(item.recurringSeriesKey)}
                    disabled={isItemPending?.(item.recurringSeriesKey)}
                  >
                    {labels.confirmAction}
                  </Button>
                ) : null}
                {onDismiss ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11 lg:min-h-9"
                    aria-label={labels.dismissActionLabel?.(item.displayName)}
                    onClick={() => onDismiss(item.recurringSeriesKey)}
                    disabled={isItemPending?.(item.recurringSeriesKey)}
                  >
                    {labels.dismissAction}
                  </Button>
                ) : null}
                {onEdit && labels.editAction ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-foreground min-h-11 lg:min-h-9"
                    aria-label={labels.editActionLabel?.(item.displayName)}
                    onClick={() => onEdit(item.recurringSeriesKey)}
                    disabled={isItemPending?.(item.recurringSeriesKey)}
                  >
                    {labels.editAction}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
