import { useTranslation } from 'react-i18next'
import { View } from 'react-native'

import { Text } from '@/components/ui/text'

import type { InstallmentStatus } from './installments-contract'

/** A calendar day from the API (`YYYY-MM-DD`) in `locale`; noon UTC keeps it on its own day everywhere. */
export function formatPlanDay(value: string, locale: string, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  const date = new Date(`${value.slice(0, 10)}T12:00:00.000Z`)
  if (!Number.isFinite(date.getTime())) return value
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(date)
  } catch {
    return value.slice(0, 10)
  }
}

/** Paid, Upcoming or Not matched, in words: only the one to act on has a colour. Nothing for a status this build does not know. */
export function InstallmentStatusText({ status, testID }: { status: InstallmentStatus | null; testID?: string }) {
  const { t } = useTranslation()
  if (!status) return null
  return (
    <View testID={testID}>
      <Text tone={status === 'unmatched' ? 'warning' : 'muted'} variant="label">{t(`installments.status.${status}`)}</Text>
    </View>
  )
}
