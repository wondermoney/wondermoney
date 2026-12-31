"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import type { HeldInBudget as Held } from "@/lib/api/goals/types";

/**
 * Under Available to assign: how much of that money budget categories already hold. For information
 * only, so it never changes the amount or its limit. Nothing without such money.
 */
export function HeldInBudget({
  held,
  currency,
}: {
  held: Held | null | undefined;
  currency: string | null | undefined;
}) {
  const t = useTranslations("goals.held-in-budget");
  if (!held) return null;

  return (
    <p className="text-muted-foreground text-sm" data-testid="held-in-budget">
      {t.rich("line", {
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
