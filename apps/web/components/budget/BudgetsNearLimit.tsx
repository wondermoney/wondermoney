"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { CategoryTile } from "@/components/ui/CategoryTile";
import { Link } from "@/components/ui/Link";
import { Measure } from "@/components/ui/Measure";
import { Section } from "@/components/ui/RuledSection";
import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import { closestToLimit } from "@/lib/budget/overview";
import { cn } from "@/lib/utils";
import { getCategoryTranslationKey } from "@/lib/utils/categories";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useFormatShare } from "@/lib/utils/useFormatShare";

const LINES = 4;

const monthHref = ({ budgetKey, year, month }: BudgetFull) =>
  `/budgets/${budgetKey}/${year}/${month}`;

/** The lines to watch this month: those past their plan, then those nearest it. */
export function BudgetsNearLimit({
  budgets,
  monthName,
}: {
  budgets: BudgetFull[];
  monthName: string;
}) {
  const t = useTranslations();
  const formatCurrency = useFormatCurrency();
  const formatShare = useFormatShare();
  const lines = closestToLimit(budgets, LINES);
  const [only] = budgets.length === 1 ? budgets : [];

  return (
    <Section
      id="near-limit-heading"
      title={t("budgetPage.near-limit")}
      aside={
        only ? (
          <Link href={monthHref(only)}>
            {t("budgetPage.see-month", { month: monthName })}
          </Link>
        ) : null
      }
    >
      {lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("budgetPage.near-limit-empty")}
        </p>
      ) : (
        <ul className="divide-border divide-y">
          {lines.map(
            ({ budget, row, available, remaining, progress, over }, index) => {
              const name = row.isSystemCategory
                ? t(getCategoryTranslationKey(row.name))
                : row.name;
              return (
                <li
                  key={`${budget.budgetKey}-${row.key}`}
                  className="flex items-center gap-3 py-3 first:pt-0"
                >
                  <CategoryTile
                    category={{
                      name: row.name,
                      icon: row.icon,
                      bgColor: row.bgColor,
                      textColor: row.textColor,
                    }}
                    index={index}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="text-foreground min-w-0 truncate font-medium">
                        {name}
                        {only ? null : (
                          <Link
                            href={monthHref(budget)}
                            className="text-muted-foreground ml-2 text-xs font-normal"
                          >
                            {budget.name}
                          </Link>
                        )}
                      </span>
                      <span
                        className={cn(
                          "shrink-0",
                          over
                            ? "text-destructive-text"
                            : "text-muted-foreground",
                        )}
                      >
                        {t.rich(
                          over
                            ? "budgetPage.amount-over"
                            : "budgetPage.amount-left",
                          {
                            money: () => (
                              <Amount
                                value={Math.abs(remaining)}
                                currency={budget.currencyCode}
                                className={cn(
                                  "font-mono",
                                  over
                                    ? "text-destructive-text"
                                    : "text-foreground",
                                )}
                              />
                            ),
                          },
                        )}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Measure
                        className="flex-1"
                        spent={row.spent}
                        planned={available}
                        label={t("budgetPage.measure-label", {
                          name,
                          spent: formatCurrency(row.spent, budget.currencyCode),
                          available: formatCurrency(
                            available,
                            budget.currencyCode,
                          ),
                        })}
                      />
                      <span className="text-muted-foreground w-12 text-right font-mono text-sm">
                        {formatShare(progress)}
                      </span>
                    </div>
                  </div>
                </li>
              );
            },
          )}
        </ul>
      )}
    </Section>
  );
}
