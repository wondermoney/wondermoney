"use client";

import BudgetsEmptyState from "@/components/budget/BudgetsEmptyState";
import { useRouter } from "@/i18n/navigation";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

export function CreateBudgetEmptyButton() {
  const router = useRouter();
  const { canWrite } = useHouseholdWriteAccess();

  const handleCreateBudget = () => {
    router.push("/budgets/wizard");
  };

  return (
    <BudgetsEmptyState
      onCreateBudget={canWrite ? handleCreateBudget : undefined}
    />
  );
}
