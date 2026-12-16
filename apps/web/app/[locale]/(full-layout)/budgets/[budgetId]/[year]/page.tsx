import { notFound } from "next/navigation";

import { getServerApi } from "@/lib/api/api-server";
import { getBudget } from "@/lib/api/budget/getBudget";
import { getBudgetTemplateByYear } from "@/lib/api/budget/useBudgetTemplateByYear";
import { getBudgetTemplateByYearUntilMonth } from "@/lib/api/budget/useBudgetTemplateByYearUntilMonth";
import { budgetYearToDateMonth } from "@/lib/budget/period";

import BudgetYearClient from "./budget-year-client";

interface PageProps {
  params: Promise<{
    locale: string;
    budgetId: string;
    year: string;
  }>;
}

export default async function BudgetYearPage({ params }: PageProps) {
  const { locale, budgetId, year } = await params;

  const budgetKey = Number(budgetId);
  const yearNum = Number(year);

  if (!budgetKey || !yearNum) {
    notFound();
  }

  const api = await getServerApi(locale);
  // Year to date runs through December of a past year and through the current
  // budget month (its start day decides which) of this year; a year that has
  // not started has none.
  const { budget } = await getBudget(budgetKey, api);
  const toDateMonth = budgetYearToDateMonth(
    yearNum,
    budget.periodStartDay,
    new Date(),
  );

  const [budgetCategoriesData, budgetCategoriesUntilNowData] =
    await Promise.all([
      getBudgetTemplateByYear({ budgetKey, year: yearNum }, api),
      toDateMonth === null
        ? null
        : getBudgetTemplateByYearUntilMonth(
            { budgetKey, year: yearNum, currentMonth: toDateMonth },
            api,
          ),
    ]);

  return (
    <BudgetYearClient
      budgetKey={budgetKey}
      year={yearNum}
      budgetCategoriesData={budgetCategoriesData}
      budgetCategoriesUntilNowData={budgetCategoriesUntilNowData}
    />
  );
}
