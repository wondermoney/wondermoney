import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, StyleSheet, View } from 'react-native'

import { pageColumn } from '@/components/ui/content-column'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { PageHeader } from '@/components/ui/page-header'
import { RowsSkeleton } from '@/features/net-worth/home-sections'
import { LatestTransactionRow } from '@/features/transactions/latest-transaction-row'
import { mapTransactions } from '@/features/transactions/transactions-view-model'
import { themeTokens } from '@/theme/tokens'

import { ExampleError, examplePageStyles } from './example-page'
import { EXAMPLE_TRANSACTION_DAYS, useExampleTransactions } from './use-example'

/** The example household's last month of transactions: what came in, what went out, and each row. */
export function ExampleTransactions() {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const { data, isError, refetch } = useExampleTransactions()
  const rows = useMemo(() => (data ? mapTransactions(data) : []), [data])
  const currency = data?.completeness?.currencyCode ?? rows[0]?.currency ?? null
  return (
    <FlatList
      contentContainerStyle={examplePageStyles.content}
      data={rows}
      keyExtractor={(row) => String(row.id)}
      ListHeaderComponent={(
        <View style={styles.head}>
          <PageHeader description={t('exampleData.lastDays', { days: EXAMPLE_TRANSACTION_DAYS })} title={t('navigation.transactions')} />
          {data ? (
            <LeadStats>
              <LeadStat currency={currency} label={t('transactions.moneyIn')} locale={locale} value={data.moneyIn ?? null} />
              <LeadStat currency={currency} label={t('transactions.moneyOut')} locale={locale} value={data.moneyOut == null ? null : -data.moneyOut} />
            </LeadStats>
          ) : isError ? <ExampleError onRetry={() => void refetch()} /> : <RowsSkeleton label={t('transactions.loading')} rows={8} />}
        </View>
      )}
      renderItem={({ item }) => <View style={styles.row}><LatestTransactionRow locale={locale} row={item} /></View>}
      testID="example-transactions"
    />
  )
}

const styles = StyleSheet.create({
  head: { ...pageColumn, gap: themeTokens.spacing[6], paddingBottom: themeTokens.spacing[6] },
  row: pageColumn,
})
