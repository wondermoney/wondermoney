import { BudgetEditRoute } from '@/features/budgets/budget-edit-route'
import { BudgetWriteGuard } from '@/features/budgets/budget-write-access'

export default function BudgetEditPage() {
  return <BudgetWriteGuard><BudgetEditRoute /></BudgetWriteGuard>
}
