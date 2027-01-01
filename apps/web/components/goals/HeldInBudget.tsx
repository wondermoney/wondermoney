"use client";

import { roundToCurrency } from "@wondermoney/shared/budget-recurrence";
import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import type { HeldInBudget as Held } from "@/lib/api/goals/types";

/**
 * Under Available to assign: how much budget categories already hold, and whether that money is in
 * the available amount or is more than it. For information only, so it never changes the amount or
 * its limit. Nothing without such money.
 */
export function HeldInBudget({
  held,
  available,
  currency,
}: {
  held: Held | null | undefined;
  /** The available amount, as it is shown above the line and in the same currency. */
  available: number;
  currency: string | null | undefined;
}) {
  const t = useTranslations("goals.held-in-budget");
  if (!held) return null;

  const isMore = roundToCurrency(held.amount, currency ?? "") > available;
  return (
    <p className="text-muted-foreground text-sm" data-testid="held-in-budget">
      {t.rich(isMore ? "more-than-available" : "line", {
        money: () => (
          <Amount
            value={held.amount}
            currency={currency ?? null}
            className="font-mono"
          />
        ),
      })}
      {held.isComplete ? null : <> {t("incomplete")}</>}
    </p>
  );
}
