import { useTranslation } from 'react-i18next'

import { Text } from '@/components/ui/text'
import { useFormatMoney } from '@/lib/formatters/money-display'

import type { HeldInBudgetDto } from './goals-contract'

/**
 * Under Available to assign: how much of that money budget categories already hold. For information
 * only, so it never changes the amount or its limit. Nothing without such money.
 */
export function HeldInBudget({ held, currency, locale }: { held: HeldInBudgetDto | null | undefined; currency: string; locale: string }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  if (!held) return null
  const line = t('goals.heldInBudget.line', { amount: formatMoney(held.amount, { locale, currency }) })
  return <Text testID="held-in-budget" tone="muted" variant="meta">{held.isComplete ? line : `${line} ${t('goals.heldInBudget.incomplete')}`}</Text>
}
