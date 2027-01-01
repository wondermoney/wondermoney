import { roundToCurrency } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'

import { Text } from '@/components/ui/text'
import { useFormatMoney } from '@/lib/formatters/money-display'

import type { HeldInBudgetDto } from './goals-contract'

/**
 * Under Available to assign: how much budget categories already hold, and whether that money is in
 * the available amount or is more than it. For information only, so it never changes the amount or
 * its limit. Nothing without such money.
 */
export function HeldInBudget({ held, available, currency, locale }: {
  held: HeldInBudgetDto | null | undefined
  /** The available amount, as it is shown above the line and in the same currency. */
  available: number
  currency: string
  locale: string
}) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  if (!held) return null
  const isMore = roundToCurrency(held.amount, currency) > available
  const line = t(isMore ? 'goals.heldInBudget.moreThanAvailable' : 'goals.heldInBudget.line', { amount: formatMoney(held.amount, { locale, currency }) })
  return <Text testID="held-in-budget" tone="muted" variant="meta">{held.isComplete ? line : `${line} ${t('goals.heldInBudget.incomplete')}`}</Text>
}
