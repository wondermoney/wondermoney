"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

interface BudgetMonthNavigatorProps {
  label: string | null;
  /** The days the month covers, under its name; absent for a calendar month. */
  periodLabel?: string | null;
  hasPreviousMonth: boolean;
  hasNextMonth: boolean;
  onPreviousMonth: () => void;
  onNextMonth: () => void;
}

/**
 * The month heading on a budget, between its previous/next arrows. The arrows
 * are real buttons, not bare SVGs with click handlers: they need an accessible
 * name, keyboard reachability, and a real disabled state rather than opacity.
 */
export function BudgetMonthNavigator({
  label,
  periodLabel,
  hasPreviousMonth,
  hasNextMonth,
  onPreviousMonth,
  onNextMonth,
}: BudgetMonthNavigatorProps) {
  const t = useTranslations();

  return (
    <div className="-ml-3 flex items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("previous-month")}
        disabled={!hasPreviousMonth}
        onClick={onPreviousMonth}
        className="size-11"
      >
        <ChevronLeft className="size-5" aria-hidden="true" />
      </Button>
      <div className="flex min-w-36 flex-col items-center">
        <h2 className="text-foreground text-base font-medium">{label}</h2>
        {periodLabel ? (
          <p className="text-muted-foreground text-sm">{periodLabel}</p>
        ) : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("next-month")}
        disabled={!hasNextMonth}
        onClick={onNextMonth}
        className="size-11"
      >
        <ChevronRight className="size-5" aria-hidden="true" />
      </Button>
    </div>
  );
}
