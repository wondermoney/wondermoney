"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Colon } from "@/components/ui/Marks";
import Text from "@/components/ui/Typography/Text";
import useBudgetSuggestions, {
  type BudgetSuggestionMonths,
} from "@/lib/api/budget/useBudgetSuggestions";
import {
  useAmountPerPeriod,
  useBudgetSuggestionAmount,
} from "@/lib/budget/useBudgetSuggestionAmount";
import { getCategoryDisplayName } from "@/lib/utils/categories";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

/** The parts of a budget table row a suggestion needs: its key, amount, times a year and children. */
type SuggestionRow = {
  budgeted: number;
  key: number;
  recurrency?: number;
  subRows?: SuggestionRow[];
};

type Props = {
  budgetKey: number;
  currency: SupportedCurrencyCodes;
  month: number;
  months?: BudgetSuggestionMonths;
  onApply: (
    updates: { amount: number; categoryKey: number }[],
  ) => Promise<void> | void;
  rows: SuggestionRow[];
  year: number;
};

/** Leaf rows the table shows, keyed by category key. */
function leafRows(rows: SuggestionRow[]): Map<number, SuggestionRow> {
  const leaves = new Map<number, SuggestionRow>();
  const walk = (nextRows: SuggestionRow[]) => {
    for (const row of nextRows) {
      if (row.subRows && row.subRows.length > 0) {
        walk(row.subRows);
        continue;
      }
      leaves.set(row.key, row);
    }
  };
  walk(rows);
  return leaves;
}

/**
 * "Suggest from my spending": each category's median complete-month spending, rounded up to five,
 * beside the amount it would replace, with Apply per category and Apply all. A category that is not
 * monthly is offered, and applied, as the amount per occurrence with the same yearly total.
 */
export function BudgetSuggestionsCard({
  budgetKey,
  currency,
  month,
  months = 3,
  onApply,
  rows,
  year,
}: Props) {
  const t = useTranslations();
  const [applying, setApplying] = useState(false);
  const { data, isLoading } = useBudgetSuggestions(
    { budgetKey, month, months, year },
    { staleTime: 60_000 },
  );
  const suggestionAmount = useBudgetSuggestionAmount(currency);
  const amountPerPeriod = useAmountPerPeriod(currency);
  const leaves = useMemo(() => leafRows(rows), [rows]);
  const suggestions = data?.categories ?? [];
  const offers = new Map(
    suggestions.flatMap(({ categoryKey, hasEnoughData, suggested }) =>
      hasEnoughData && suggested !== null
        ? [
            [
              categoryKey,
              suggestionAmount(suggested, leaves.get(categoryKey)?.recurrency),
            ] as const,
          ]
        : [],
    ),
  );

  const apply = async (updates: { amount: number; categoryKey: number }[]) => {
    if (updates.length === 0) return;
    setApplying(true);
    try {
      await onApply(updates);
    } finally {
      setApplying(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("budget-suggestions-title")}</CardTitle>
        <Text variant="mutedText">
          {t("budget-suggestions-description", { months })}
        </Text>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <Text variant="mutedText">{t("loading")}</Text>
        ) : suggestions.length === 0 ? (
          <Text variant="mutedText">{t("budget-suggestions-empty")}</Text>
        ) : (
          <>
            <div className="space-y-2">
              {suggestions.map((suggestion) => {
                const current = leaves.get(suggestion.categoryKey);
                const offer = offers.get(suggestion.categoryKey);
                return (
                  <div
                    key={suggestion.categoryKey}
                    className="bg-muted/40 flex flex-col gap-2 rounded-md px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="font-medium">
                      {getCategoryDisplayName(
                        t,
                        suggestion.categoryName,
                        suggestion.isSystemCategory,
                      )}
                    </span>
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <span className="text-muted-foreground">
                        {t("budget-suggestions-current")}<Colon />{" "}
                        {current === undefined ? (
                          "—"
                        ) : (current.recurrency ?? 12) !== 12 ? (
                          amountPerPeriod(current.budgeted, current.recurrency)
                        ) : (
                          <Amount
                            value={current.budgeted}
                            currency={currency}
                          />
                        )}
                      </span>
                      {offer ? (
                        <>
                          <span className="font-mono font-medium">
                            {t("budget-suggestions-suggested")}<Colon />{" "}
                            {offer.label}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={applying}
                            onClick={() =>
                              void apply([
                                {
                                  amount: offer.amount,
                                  categoryKey: suggestion.categoryKey,
                                },
                              ])
                            }
                          >
                            {t("budget-suggestions-apply")}
                          </Button>
                        </>
                      ) : (
                        <span className="text-muted-foreground">
                          {t("budget-suggestions-not-enough-data")}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {offers.size > 0 && (
              <Button
                type="button"
                disabled={applying}
                loading={applying}
                onClick={() =>
                  void apply(
                    [...offers].map(([categoryKey, { amount }]) => ({
                      amount,
                      categoryKey,
                    })),
                  )
                }
              >
                {t("budget-suggestions-apply-all")}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
