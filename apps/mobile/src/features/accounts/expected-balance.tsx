import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Icon } from '@/components/ui/icon'
import { List, ListRow } from '@/components/ui/list-row'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { useLargeText } from '@/components/ui/use-large-text'
import { formatTransactionDate } from '@/lib/dates/transaction-date'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { ExpectedBalanceDto } from './accounts-contract'

export type ExpectedBalanceEntry = ExpectedBalanceDto['entries'][number]

/**
 * The expected balance, one quiet line under the bank's: what the account holds with the entries the
 * bank has not sent yet. It opens to the sum behind it, from the bank's balance to the total, in the
 * account's currency; an entry opens its transaction.
 */
export function ExpectedBalance({ bankBalance, currency, expected, locale, onOpenEntry, ownerCurrency }: Readonly<{
  /** The bank's own balance, in the account's currency. */
  bankBalance: number | null
  currency: string
  expected: ExpectedBalanceDto
  locale: string
  /** Omitted, the entries are only listed. */
  onOpenEntry?: (entry: ExpectedBalanceEntry) => void
  /** The currency the balance above leads with, when that is not the account's. */
  ownerCurrency?: string
}>) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const palette = usePalette()
  const largeText = useLargeText()
  const [open, setOpen] = useState(false)
  // At large text an amount takes a line of its own, so the name beside it is not cut.
  const placed = (amount: ReactNode, converted?: ReactNode) => (largeText ? { children: <>{amount}{converted}</> } : { figure: amount, figureMeta: converted })
  // In the currency of the balance it is read against; with no rate for an entry, in the account's.
  const owned = ownerCurrency !== undefined && expected.appuserCurrencyBalance !== null
    ? { currency: ownerCurrency, value: expected.appuserCurrencyBalance } : null
  const shown = owned ?? { currency, value: expected.balance }
  const label = t('accountDetail.expectedBalance.title')

  return (
    <>
      <Pressable
        accessibilityLabel={`${label}, ${formatMoney(shown.value, { currency: shown.currency, locale })}`}
        accessibilityRole="button"
        hitSlop={SLOP}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.line, pressed && styles.pressed]}
        testID="account-expected-balance"
      >
        <Text style={styles.shrink} tone="muted" variant="meta">{label}</Text>
        <Amount currency={shown.currency} locale={locale} size="amount" value={shown.value} />
        <Icon color={palette.mutedForeground} name="chevron-right" size={14} />
      </Pressable>
      <Sheet closeLabel={t('common.close')} onClose={() => setOpen(false)} testID="expected-balance-sheet" title={label} visible={open}>
        <Text tone="muted" variant="meta">{t('accountDetail.expectedBalance.description')}</Text>
        <List>
          <ListRow
            accessibilityLabel={`${t('accountDetail.expectedBalance.bankBalance')}, ${bankBalance === null ? t('accounts.balanceUnavailable') : formatMoney(bankBalance, { currency, locale })}`}
            {...placed(<Amount currency={currency} locale={locale} value={bankBalance} />)}
            title={t('accountDetail.expectedBalance.bankBalance')}
          />
          {expected.entries.map((entry) => {
            const name = entry.merchantName?.trim() || entry.description?.trim() || t('transactions.unnamed')
            const date = formatTransactionDate(entry.transactionDate, locale)
            // As on the ledger, money in has its plus and money out its minus.
            const amount = `${entry.amount > 0 ? '+' : ''}${formatMoney(entry.amount, { currency, locale })}`
            return (
              <ListRow
                accessibilityLabel={[name, amount, date].join(', ')}
                {...placed(<Amount currency={currency} delta={entry.amount > 0} locale={locale} value={entry.amount} />)}
                key={entry.transactionKey}
                meta={[date]}
                onPress={onOpenEntry ? () => { setOpen(false); onOpenEntry(entry) } : undefined}
                separated
                testID="expected-balance-entry"
                title={name}
              />
            )
          })}
          <ListRow
            accessibilityLabel={[label, formatMoney(expected.balance, { currency, locale }), owned ? formatMoney(owned.value, { currency: owned.currency, locale }) : null].filter(Boolean).join(', ')}
            {...placed(
              <Amount currency={currency} locale={locale} size="amountLarge" value={expected.balance} />,
              owned ? <Amount currency={owned.currency} locale={locale} size="amountSmall" value={owned.value} /> : undefined,
            )}
            separated
            testID="expected-balance-total"
            title={label}
          />
        </List>
      </Sheet>
    </>
  )
}

const { spacing, touchTarget } = themeTokens
const LINE_HEIGHT = 28
/** The line draws small and still offers a finger the 44pt minimum. */
const SLOP = (touchTarget.minimum - LINE_HEIGHT) / 2

const styles = StyleSheet.create({
  line: { minHeight: LINE_HEIGHT, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing[2] },
  pressed: { opacity: 0.6 },
  shrink: { flexShrink: 1 },
})
