import { budgetReview } from '@wondermoney/shared/budget-recurrence'

import type { BudgetViewModel } from './budgets-view-model'
import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { useHousehold } from '@/features/household/use-household'
import { getBetterAuthStoragePrefix } from '@/lib/auth/cookie-prefix'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'

export function useBudgetReview(budget: BudgetViewModel) {
  const { hidden } = usePrivacyMode()
  const server = useServerSwitch()?.apiBaseUrl
  const demo = useProfileDemoFlag()
  const household = useHousehold()
  if (hidden || demo !== false || !server || household.isError || household.isFetching) return null
  const lines = budget.categories.flatMap(group => group.children)
  const review = budgetReview({
    household: household.data, accountKeys: budget.accounts.map(a => a.id), budgetId: budget.id,
    year: budget.year, month: budget.month, period: budget.period, currency: budget.currencyCode,
    complete: !budget.rolloverIncomplete && lines.every(line => line.recurrence !== null),
    lines,
  })
  if (!review) return null
  const scope = `${getBetterAuthStoragePrefix(server)}.${review.key}`
  return { review, scope }
}
