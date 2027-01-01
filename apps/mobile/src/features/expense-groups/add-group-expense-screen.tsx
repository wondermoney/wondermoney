import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { DateBlock } from '@/components/ui/date-block'
import { EntityMark } from '@/components/ui/entity-mark'
import { FormBar } from '@/components/ui/form-bar'
import { List, ListRow } from '@/components/ui/list-row'
import { Modal } from '@/components/ui/modal'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { readOnlyAccountKeys } from '@/features/accounts/account-access'
import { useAccounts } from '@/features/accounts/use-accounts'
import { transactionTitle } from '@/features/transactions/transaction-title'
import type { TransactionFilters } from '@/features/transactions/transactions-contract'
import { formatShortDate } from '@/features/transactions/transactions-date-range'
import { splitCategoryCount } from '@/features/transactions/transactions-split-view-model'
import { mapTransactions, type TransactionViewModel } from '@/features/transactions/transactions-view-model'
import { useTransactions } from '@/features/transactions/use-transactions'
import { transactionDisplayDate } from '@/lib/dates/transaction-date'
import { formatTransactionMoney } from '@/lib/formatters/money-display'
import { useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { ExpenseGroupDto } from './expense-groups-contract'
import { groupExpenseChoices } from './expense-groups-view-model'
import { SplitWithGroupForm } from './split-with-group-screen'

/** Money out, without transfers, a page at a time: what web's picker asks for. */
const EXPENSES: TransactionFilters = { direction: 'out', excludeTransfers: true, limit: 25 }

type Props = Readonly<{
  group: ExpenseGroupDto
  locale: string
  onClose: () => void
}>

/**
 * "Add shared expense", full screen from a group's page: choose one of your transactions, then the
 * same "Split with group" form a transaction opens, already on this group. Closing the form goes
 * back to the list; saving closes both. Both are in one modal, since iOS leaves the lower of two
 * open when they close at once.
 */
export function AddGroupExpenseScreen({ group, locale, onClose }: Props) {
  const palette = usePalette()
  const [selected, setSelected] = useState<TransactionViewModel | null>(null)
  const [pending, setPending] = useState(false)
  const [dirty, setDirty] = useState(false)
  const back = useDiscardOnClose({ dirty, busy: pending, onClose: () => (selected ? setSelected(null) : onClose()) })
  return (
    <Modal animationType="slide" onRequestClose={() => void back()} presentationStyle="fullScreen" visible>
      {selected ? (
        <SplitWithGroupForm canWrite group={group} locale={locale} onClose={() => void back()} onDirtyChange={setDirty} onPendingChange={setPending} onSaved={onClose} transaction={selected} />
      ) : (
        <FullScreenSafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
          <ExpensePicker locale={locale} onClose={onClose} onSelect={setSelected} />
        </FullScreenSafeAreaView>
      )}
    </Modal>
  )
}

function ExpensePicker({ locale, onClose, onSelect }: Readonly<{ locale: string; onClose: () => void; onSelect: (transaction: TransactionViewModel) => void }>) {
  const { t } = useTranslation()
  const { hidden: amountsHidden } = usePrivacyMode()
  const transactions = useTransactions(EXPENSES)
  const accounts = useAccounts()
  const failed = transactions.isInitialFailure || accounts.isInitialFailure
  const retry = () => {
    if (transactions.isInitialFailure) void transactions.refetch()
    if (accounts.isInitialFailure) void accounts.refetch()
  }
  const nameOf = (row: TransactionViewModel) => transactionTitle(row, t) ?? t('transactions.unnamed')
  /** As the ledger marks one, since sharing it replaces the split. */
  const splitOf = (row: TransactionViewModel) => (row.isSplit ? t('transactions.split.summary', { count: splitCategoryCount(row.splits) }) : null)
  /** The row is one button: a screen reader hears all of it, "Tasca, -€60.00, Jul 18 · Daily account". */
  const labelOf = (row: TransactionViewModel) => [
    nameOf(row),
    row.storedAmount === null ? null : formatTransactionMoney(row.storedAmount, locale, row.settlementCurrency, amountsHidden),
    [formatShortDate(row.date, locale), row.accountName].filter(Boolean).join(' · '),
    splitOf(row),
  ].filter(Boolean).join(', ')
  const choices = groupExpenseChoices(mapTransactions({ transactions: transactions.data?.transactions ?? [] }), readOnlyAccountKeys(accounts.data?.accounts))
  return (
    <>
      <FormBar closeLabel={t('common.close')} onClose={onClose} testID="add-group-expense" title={t('expenseGroups.addExpense.title')} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text tone="muted" variant="meta">{t('expenseGroups.addExpense.description')}</Text>
        {failed ? (
          <LoadError onRetry={retry} />
        ) : !transactions.data || !accounts.data ? (
          <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('loading')}</Text>
        ) : (
          <>
            {choices.length === 0 ? (
              <Text tone="muted" variant="meta">{t(transactions.hasNextPage ? 'expenseGroups.addExpense.empty' : 'expenseGroups.addExpense.none')}</Text>
            ) : (
              <List>
                {choices.map((row, index) => (
                  <ListRow
                    accessibilityLabel={labelOf(row)}
                    density="comfortable"
                    figure={<Amount currency={row.settlementCurrency} locale={locale} size="amountBase" value={row.storedAmount} />}
                    key={row.id}
                    leading={(
                      <View style={styles.lead}>
                        <DateBlock date={transactionDisplayDate(row.date)} />
                        <EntityMark {...(row.mark ?? { glyph: 'tag' })} />
                      </View>
                    )}
                    meta={[row.accountName, splitOf(row)]}
                    onPress={() => onSelect(row)}
                    separated={index > 0}
                    testID={`add-group-expense-${row.id}`}
                    title={nameOf(row)}
                  />
                ))}
              </List>
            )}
            {transactions.isFetchNextPageError ? (
              <LoadError onRetry={() => void transactions.fetchNextPage()} />
            ) : transactions.hasNextPage ? (
              <Button disabled={transactions.isFetchingNextPage} label={t('expenseGroups.addExpense.more')} loading={transactions.isFetchingNextPage} onPress={() => void transactions.fetchNextPage()} variant="secondary" />
            ) : null}
          </>
        )}
      </ScrollView>
    </>
  )
}

function LoadError({ onRetry }: Readonly<{ onRetry: () => void }>) {
  const { t } = useTranslation()
  return (
    <View accessibilityRole="alert" style={styles.inline}>
      <Text tone="muted" variant="meta">{t('expenseGroups.settlement.loadError')}</Text>
      <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8], gap: themeTokens.spacing[6], ...paddedPageColumn },
  lead: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  inline: { gap: themeTokens.spacing[2], alignItems: 'flex-start' },
})
