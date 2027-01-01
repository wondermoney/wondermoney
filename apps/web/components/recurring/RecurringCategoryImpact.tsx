"use client";

import type { ReactNode } from "react";

import { CategoryTile } from "@/components/ui/CategoryTile";
import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";
import { cn } from "@/lib/utils";
import { isCurrencyCode } from "@/lib/utils/formatCurrency";
import {
  useFormatCurrency,
  useFormatCurrencyForScreenReader,
} from "@/lib/utils/useFormatCurrency";

type ImpactItem = RecurringItem;

export interface RecurringCategoryImpactLabels {
  emptyState?: ReactNode;
  uncategorizedLabel?: ReactNode;
  categoryLabel?: (item: ImpactItem) => ReactNode;
  paymentCount?: (count: number) => ReactNode;
  shareLabel?: (percentage: number) => string;
}

export interface RecurringCategoryImpactProps {
  items: ImpactItem[];
  currencyCode?: string;
  getCurrencyCode?: (item: ImpactItem) => string | undefined;
  locale?: string;
  labels: RecurringCategoryImpactLabels;
  className?: string;
}

type CategoryGroup = {
  key: string;
  label: ReactNode;
  category: ImpactItem["category"];
  amountMax: number;
  amountMin: number;
  count: number;
  currencyCode?: string;
};

const cadenceMonthlyMultiplier: Record<ImpactItem["cadence"], number> = {
  weekly: 52 / 12,
  biweekly: 26 / 12,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

type FormatMoney = ReturnType<typeof useFormatCurrency>;
type FormatSpoken = ReturnType<typeof useFormatCurrencyForScreenReader>;

// A non-ISO code formats as a plain number with two decimals.
const formatMoney = (format: FormatMoney, value: number, currencyCode?: string) =>
  isCurrencyCode(currencyCode)
    ? format(value, currencyCode)
    : format(value, "", { minimumFractionDigits: 2 });

const getRecurringRange = (item: ImpactItem) => {
  const multiplier = cadenceMonthlyMultiplier[item.cadence];
  if (item.amountType === "fixed") {
    const value = item.expectedAmount ?? item.averageAmount ?? item.lastAmount;
    const monthlyValue = isFiniteNumber(value) ? value * multiplier : 0;
    return { max: monthlyValue, min: monthlyValue };
  }

  const min = isFiniteNumber(item.expectedAmountMin)
    ? item.expectedAmountMin
    : null;
  const max = isFiniteNumber(item.expectedAmountMax)
    ? item.expectedAmountMax
    : null;

  if (min !== null && max !== null) {
    return {
      max: Math.max(min, max) * multiplier,
      min: Math.min(min, max) * multiplier,
    };
  }

  const fallback = item.averageAmount ?? item.lastAmount;
  const monthlyValue = isFiniteNumber(fallback) ? fallback * multiplier : 0;
  return { max: monthlyValue, min: monthlyValue };
};

const formatRange = (
  format: FormatMoney,
  min: number,
  max: number,
  currencyCode?: string,
) =>
  min === max
    ? formatMoney(format, min, currencyCode)
    : `${formatMoney(format, min, currencyCode)}–${formatMoney(format, max, currencyCode)}`;

const formatAccessibleRange = (
  formatSpoken: FormatSpoken,
  min: number,
  max: number,
  currencyCode?: string,
) => {
  const accessibleMoney = (value: number) =>
    formatSpoken(value, currencyCode ?? "");

  return min === max
    ? accessibleMoney(min)
    : `${accessibleMoney(min)} – ${accessibleMoney(max)}`;
};

export function RecurringCategoryImpact({
  items,
  currencyCode,
  getCurrencyCode,
  locale,
  labels,
  className,
}: RecurringCategoryImpactProps) {
  const format = useFormatCurrency();
  const formatSpoken = useFormatCurrencyForScreenReader();

  if (items.length === 0) {
    return labels.emptyState ? <>{labels.emptyState}</> : null;
  }

  const categories = new Map<string, CategoryGroup>();

  items.forEach((item) => {
    const itemCurrencyCode =
      getCurrencyCode?.(item) ?? currencyCode ?? item.currency?.code;
    const baseKey = item.category?.categoryKey
      ? String(item.category.categoryKey)
      : (item.category?.name ?? "uncategorized");
    // Amounts without a currency may be in different ones: never add them up.
    const key = `${baseKey}::${itemCurrencyCode ?? `unknown-${item.recurringSeriesKey}`}`;
    const label =
      labels.categoryLabel?.(item) ??
      item.category?.name ??
      labels.uncategorizedLabel;

    if (!label) return;

    const current = categories.get(key) ?? {
      key,
      label,
      category: item.category,
      amountMax: 0,
      amountMin: 0,
      count: 0,
      currencyCode: itemCurrencyCode,
    };
    const range = getRecurringRange(item);
    current.amountMax += range.max;
    current.amountMin += range.min;
    current.count += 1;
    categories.set(key, current);
  });

  const grouped = [...categories.values()].sort(
    (left, right) =>
      right.amountMin + right.amountMax - (left.amountMin + left.amountMax),
  );
  const totalsByCurrency = grouped.reduce<Record<string, number>>(
    (totals, group) => {
      const key = group.currencyCode ?? "unknown";
      totals[key] =
        (totals[key] ?? 0) + (group.amountMin + group.amountMax) / 2;
      return totals;
    },
    {},
  );

  const comparable = (group: CategoryGroup) =>
    group.currencyCode !== undefined ||
    grouped.filter((other) => other.currencyCode === undefined).length === 1;

  if (grouped.length === 0) {
    return labels.emptyState ? <>{labels.emptyState}</> : null;
  }

  return (
    <ul className={cn("flex flex-col gap-4", className)}>
      {grouped.map((group, index) => {
        const total = totalsByCurrency[group.currencyCode ?? "unknown"] ?? 0;
        const midpoint = (group.amountMin + group.amountMax) / 2;
        const share = total > 0 ? (midpoint / total) * 100 : 0;
        const roundedShare = Math.round(share * 10) / 10;

        return (
          <li key={group.key} className="flex items-center gap-3">
            <CategoryTile category={group.category} index={index} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <span className="text-foreground truncate font-medium">
                  {group.label}
                </span>
                <span className="font-mono whitespace-nowrap tabular-nums">
                  <span className="sr-only">
                    {formatAccessibleRange(
                      formatSpoken,
                      group.amountMin,
                      group.amountMax,
                      group.currencyCode,
                    )}
                  </span>
                  <span aria-hidden="true">
                    {formatRange(
                      format,
                      group.amountMin,
                      group.amountMax,
                      group.currencyCode,
                    )}
                  </span>
                </span>
              </div>
              {comparable(group) ? (
                <div
                  className="bg-border mt-2 h-1.5 overflow-hidden rounded-full"
                  aria-hidden="true"
                >
                  <div
                    className="bg-chart-1 h-full rounded-full"
                    style={{ width: `${share}%` }}
                  />
                </div>
              ) : null}
              <p className="text-muted-foreground mt-1.5 flex justify-between gap-4 text-xs">
                <span>
                  {labels.paymentCount?.(group.count) ??
                    new Intl.NumberFormat(locale).format(group.count)}
                </span>
                {comparable(group) ? (
                  <span>
                    {labels.shareLabel?.(roundedShare) ?? `${roundedShare}%`}
                  </span>
                ) : null}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
