import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { DateBlock } from '@/components/ui/date-block'
import { EntityMark } from '@/components/ui/entity-mark'
import { FxStatusLabel } from '@/components/ui/fx-status-label'
import { ListRow } from '@/components/ui/list-row'
import { Text } from '@/components/ui/text'
import { InstallmentBadge } from '@/features/installments/installment-badge'
import { transactionDisplayDate } from '@/lib/dates/transaction-date'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { themeTokens } from '@/theme/tokens'

import { transactionTitle } from './transaction-title'
import type { TransactionViewModel } from './transactions-view-model'

/**
 * One of the latest transactions, as Home and the accounts overview list them: the day, the
 * category's mark, who it was with and the amount, green with its plus when money came in.
 */
export function LatestTransactionRow({ row, locale }: { row: TransactionViewModel; locale: string }) {
  const { t } = useTranslation()
  // With no exchange rate the row shows its original amount, marked "Not converted".
  const amount = row.fx.status === 'missing' ? row.fx.amount : row.amount
  const currency = row.fx.status === 'missing' ? row.fx.currency : row.currency
  return (
    <ListRow
      badge={row.installment ? <InstallmentBadge installment={row.installment} /> : undefined}
      density="comfortable"
      figure={<Amount currency={currency} delta={amount !== null && amount !== undefined && amount > 0} locale={locale} size="amountBase" value={amount} />}
      leading={(
        <View style={styles.lead}>
          <DateBlock date={transactionDisplayDate(row.date)} />
          <EntityMark {...(row.mark ?? { glyph: 'tag' })} testID="latest-transaction-mark" />
        </View>
      )}
      title={transactionTitle(row, t) ?? '—'}
    >
      <View style={styles.category}>
        <Text numberOfLines={1} tone="muted" variant="meta">{row.category ? translateCategoryName(row.category, t, row.categoryIsSystem) : t('home.latest.uncategorised')}</Text>
        <FxStatusLabel locale={locale} state={row.fx} testID="latest-transaction-fx-status" />
      </View>
    </ListRow>
  )
}

const { spacing } = themeTokens

const styles = StyleSheet.create({
  lead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  category: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing[3], rowGap: spacing[1] },
})
