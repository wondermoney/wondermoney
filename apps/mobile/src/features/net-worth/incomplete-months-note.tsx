import { useTranslation } from 'react-i18next'

import { Text } from '@/components/ui/text'

import { incompleteMonths } from './net-worth-history-view-model'

/**
 * Web's `IncompleteMonthsNote`: under a month-by-month chart, names the months whose total leaves
 * something out, once for them all. Renders nothing when every month is whole.
 */
export function IncompleteMonthsNote({ points }: { points: readonly Readonly<{ date: string; isComplete?: boolean }>[] }) {
  const { t, i18n } = useTranslation()
  const months = incompleteMonths(points, i18n.resolvedLanguage ?? i18n.language ?? 'en')
  if (!months) return null
  return <Text testID="incomplete-months-note" tone="muted" variant="meta">{t('netWorthHistory.incompleteMonths', { months })}</Text>
}
