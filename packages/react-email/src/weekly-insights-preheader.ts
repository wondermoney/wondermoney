import type { TransactionalEmailLanguage, WeeklyBudgetSummary } from "./types.js";

export const COPY = {
  en: {
    withBudget: "Spending, top category and budget status for the completed week.",
    withoutBudget: "Spending and top category for the completed week.",
    uncategorizedWithBudget: "Spending and budget status for the completed week.",
    uncategorizedWithoutBudget: "Spending for the completed week.",
  },
  pt: {
    withBudget: "Gastos, categoria principal e estado dos orçamentos da semana completa.",
    withoutBudget: "Gastos e categoria principal da semana completa.",
    uncategorizedWithBudget: "Gastos e estado dos orçamentos da semana completa.",
    uncategorizedWithoutBudget: "Gastos da semana completa.",
  },
  es: {
    withBudget: "Gastos, categoría principal y estado de los presupuestos de la semana completa.",
    withoutBudget: "Gastos y categoría principal de la semana completa.",
    uncategorizedWithBudget: "Gastos y estado de los presupuestos de la semana completa.",
    uncategorizedWithoutBudget: "Gastos de la semana completa.",
  },
  it: {
    withBudget: "Spese, categoria principale e stato dei budget della settimana conclusa.",
    withoutBudget: "Spese e categoria principale della settimana conclusa.",
    uncategorizedWithBudget: "Spese e stato dei budget della settimana conclusa.",
    uncategorizedWithoutBudget: "Spese della settimana conclusa.",
  },
  fr: {
    withBudget: "Dépenses, principal poste et état des budgets de la semaine écoulée.",
    withoutBudget: "Dépenses et principal poste de la semaine écoulée.",
    uncategorizedWithBudget: "Dépenses et état des budgets de la semaine écoulée.",
    uncategorizedWithoutBudget: "Dépenses de la semaine écoulée.",
  },
  de: {
    withBudget: "Ausgaben, größte Kategorie und Budgetstand der abgeschlossenen Woche.",
    withoutBudget: "Ausgaben und größte Kategorie der abgeschlossenen Woche.",
    uncategorizedWithBudget: "Ausgaben und Budgetstand der abgeschlossenen Woche.",
    uncategorizedWithoutBudget: "Ausgaben der abgeschlossenen Woche.",
  },
} as const satisfies Record<TransactionalEmailLanguage, Record<string, string>>;

export function getWeeklyInsightsPreheader(
  budgetSummary: WeeklyBudgetSummary | undefined,
  language: TransactionalEmailLanguage = "pt",
  hasTopCategory = true,
): string {
  const t = COPY[language];
  if (!hasTopCategory) return budgetSummary ? t.uncategorizedWithBudget : t.uncategorizedWithoutBudget;
  return budgetSummary ? t.withBudget : t.withoutBudget;
}
