"use client";

import { zeroIfUnshown } from "@wondermoney/shared/budget-recurrence";
import { useTranslations } from "next-intl";

import type { BudgetRowLike } from "@/lib/budget/rows";
import { cn } from "@/lib/utils";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

/**
 * The line under a category's planned amount for the amount set for this month
 * on top of the plan: "+€400 adjustment" or "−€30 adjustment". Its own line,
 * apart from what last month carried in. Over a whole year, its months' added up.
 * Renders nothing without one.
 */
export function AdjustmentLine({
  row,
  currency,
  className,
}: {
  row: Pick<BudgetRowLike, "adjustment">;
  currency: SupportedCurrencyCodes;
  className?: string;
}) {
  const t = useTranslations("budgetAdjustment");
  const formatCurrency = useFormatCurrency();
  const adjustment = row.adjustment ?? 0;
  // A year's adjustments can cancel out to a sliver of a cent.
  if (zeroIfUnshown(adjustment, currency) === 0) return null;

  return (
    <span
      className={cn(
        "text-muted-foreground font-sans text-xs whitespace-nowrap",
        className,
      )}
    >
      {t.rich(adjustment < 0 ? "line-out" : "line-in", {
        amount: formatCurrency(Math.abs(adjustment), currency),
        money: (chunks) => <span className="font-mono">{chunks}</span>,
      })}
    </span>
  );
}
