"use client";

import { amountPerOccurrence } from "@wondermoney/shared/budget-recurrence";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { convertRecurrencyMonthsIntoString } from "@/lib/utils/recurrency";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

const MONTHLY_OCCURRENCES = 12;

/** An amount with the period it is for: "€1,260.00 a year". A monthly amount says "a month". */
export function useAmountPerPeriod(currency: string) {
  const t = useTranslations();
  const formatCurrency = useFormatCurrency();

  return useCallback(
    (amount: number, occurrences = MONTHLY_OCCURRENCES) =>
      t("budget-amount-per-period", {
        amount: formatCurrency(amount, currency),
        recurrency: convertRecurrencyMonthsIntoString(occurrences),
      }),
    [currency, formatCurrency, t],
  );
}

/**
 * A suggestion is an amount a month; a category plans an amount per occurrence. Returns what
 * applying a suggestion to a category saves, and that amount in words: with its period and the
 * monthly figure beside it when the category is not monthly ("€1,260.00 a year (€105.00 a month)").
 */
export function useBudgetSuggestionAmount(currency: string) {
  const formatCurrency = useFormatCurrency();
  const withPeriod = useAmountPerPeriod(currency);

  return useCallback(
    (monthlyAmount: number, occurrences = MONTHLY_OCCURRENCES) => {
      const amount = amountPerOccurrence(monthlyAmount, occurrences, currency);
      return {
        amount,
        label:
          occurrences === MONTHLY_OCCURRENCES
            ? formatCurrency(amount, currency)
            : `${withPeriod(amount, occurrences)} (${withPeriod(monthlyAmount)})`,
      };
    },
    [currency, formatCurrency, withPeriod],
  );
}
