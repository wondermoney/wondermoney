import { budgetReview } from '@wondermoney/shared/budget-recurrence'

import type { BudgetViewModel } from './budgets-view-model'
import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { useHousehold } from '@/features/household/use-household'
import { getBetterAuthStoragePrefix } from '@/lib/auth/cookie-prefix'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'

/** The month's review, or null while it can't be offered. */
export function useBudgetReview(budget: BudgetViewModel) {
  const { settled, current } = useBudgetReviewState(budget)
  return settled ? current : null
}

/**
 * For a form that is already open. `concealed`: the person may not see the figures. Without
 * `settled` the profile or household is being read again, so nothing new is offered.
 */
export function useBudgetReviewState(budget: BudgetViewModel | null) {
  const { hidden } = usePrivacyMode()
  const server = useServerSwitch()?.apiBaseUrl
  const demo = useProfileDemoFlag()
  const household = useHousehold()
  const concealed = hidden || demo === true
  const settled = demo === false && !household.isError && !household.isFetching
  if (concealed || !server || !budget) return { concealed, settled, current: null }
  const lines = budget.categories.flatMap(group => group.children)
  const review = budgetReview({
    household: household.data, accountKeys: budget.accounts.map(a => a.id), budgetId: budget.id,
    year: budget.year, month: budget.month, period: budget.period, currency: budget.currencyCode,
    complete: !budget.rolloverIncomplete && lines.every(line => line.recurrence !== null),
    lines,
  })
  if (!review) return { concealed, settled, current: null }
  const scope = `${getBetterAuthStoragePrefix(server)}.${review.key}`
  return { concealed, settled, current: { review, scope } }
}
