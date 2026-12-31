import { BudgetAddCategoryRoute } from '@/features/budgets/budget-add-category-route'
import { BudgetWriteGuard } from '@/features/budgets/budget-write-access'

export default function BudgetAddCategoryPage() {
  return <BudgetWriteGuard><BudgetAddCategoryRoute /></BudgetWriteGuard>
}
