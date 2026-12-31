import { BudgetCreateRoute } from '@/features/budgets/budget-create-route'
import { BudgetWriteGuard } from '@/features/budgets/budget-write-access'

export default function BudgetCreatePage() {
  return <BudgetWriteGuard><BudgetCreateRoute /></BudgetWriteGuard>
}
