import { BudgetIncomeRoute } from '@/features/budgets/budget-income-route'
import { BudgetWriteGuard } from '@/features/budgets/budget-write-access'

export default function BudgetIncomePage() {
  return <BudgetWriteGuard><BudgetIncomeRoute /></BudgetWriteGuard>
}
