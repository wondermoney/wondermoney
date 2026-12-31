import { cookies } from "next/headers";

import { CalculatorBudgetHandoffReview } from "@/components/budget/CalculatorBudgetHandoffReview";
import { CalculatorHandoffEmptyState } from "@/components/calculator-handoff/CalculatorHandoffEmptyState";
import { getBudgetsFull } from "@/lib/api/budget/useBudgetsFull";
import { getBudgetEditorApi } from "@/lib/budget/budget-write-access";
import {
  CALCULATOR_HANDOFF_COOKIE_NAME,
  decodeCalculatorHandoffCookie,
} from "@/lib/calculator-handoff/schema";

export default async function BudgetFromCalculatorPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const api = await getBudgetEditorApi(locale);

  const cookieStore = await cookies();
  const payload = decodeCalculatorHandoffCookie(
    cookieStore.get(CALCULATOR_HANDOFF_COOKIE_NAME)?.value,
  );

  if (!payload || payload.target !== "budget") {
    return <CalculatorHandoffEmptyState target="budget" />;
  }

  const { budgets } = await getBudgetsFull(api);

  return (
    <CalculatorBudgetHandoffReview
      handoff={payload}
      budgets={budgets ?? []}
    />
  );
}
