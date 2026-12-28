import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Text } from '@/components/ui/text'
import { formatTransactionDate } from '@/lib/dates/transaction-date'
import { themeTokens } from '@/theme/tokens'

import { OWN_DATE_LIMIT_DAYS, ownDateRange } from './own-date'

/**
 * The transaction's date. On one the bank sent (`bankDay` set), a date of the person's own: the
 * bank's shows under it while the two differ, with the way back to it.
 */
export function TransactionDateField({ bankDay, disabled, locale, onChange, refusal, value }: Readonly<{
  bankDay: string | null
  disabled: boolean
  locale: string
  onChange: (day: string | null) => void
  /** Why `value` can't be saved. */
  refusal: 'future' | 'tooFar' | null
  value: string | null
}>) {
  const { t } = useTranslation()
  // An open calendar keeps the day last picked in it, so going back to the bank's date starts a new one.
  const [returns, setReturns] = useState(0)
  const range = bankDay === null ? null : ownDateRange(bankDay)
  return (
    <View>
      <DateField
        disabled={disabled}
        error={refusal ? t(`transactions.ownDate.${refusal}`, { days: OWN_DATE_LIMIT_DAYS }) : undefined}
        key={returns}
        label={t('transactionCreate.date')}
        maximumDate={range?.max}
        minimumDate={range?.min}
        onChange={onChange}
        value={value}
      />
      {bankDay !== null && value !== bankDay ? (
        <View style={styles.bank}>
          <Text tone="muted" variant="meta">{t('transactions.ownDate.bankDate', { date: formatTransactionDate(bankDay, locale) })}</Text>
          <Button
            disabled={disabled}
            label={t('transactions.ownDate.useBankDate')}
            onPress={() => { setReturns((count) => count + 1); onChange(bankDay) }}
            size="sm"
            variant="link"
          />
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  bank: { marginTop: themeTokens.spacing[2], flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: themeTokens.spacing[3] },
})
