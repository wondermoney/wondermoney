import { useTranslation } from 'react-i18next'

import { Text } from '@/components/ui/text'
import type { AmountsCompleteness } from '@/lib/api/completeness'

/** A balance chart's or total's completeness (`GET /v1/account` and `balance-series`): it counts accounts, not rows. */
export type AccountsCompleteness = Readonly<{
  currencyCode: string
  isComplete: boolean
  /** True on a balance series when at least one incomplete account still counts on some days (e.g. today). */
  partialDays?: boolean
  unconvertedAccounts: number
  unconvertedCurrencies: readonly string[]
}>

/** "GBP and USD": Intl.ListFormat where the engine has it, a comma-separated list where it doesn't. */
export function formatCurrencyList(currencies: readonly string[], locale: string): string {
  try {
    if (typeof Intl.ListFormat === 'function') return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(currencies)
  } catch {
    // An unsupported locale falls through to the plain list.
  }
  return currencies.join(', ')
}

/**
 * Web's `UnconvertedAmountsNotice`: says that a total or chart leaves rows/accounts out because
 * their currency has no exchange rate yet, so a partial figure never reads as a whole one. Renders
 * nothing when complete or the API sent no completeness. For accounts, `scope` distinguishes the
 * Total balance header (`'total'`) from the Balance growth chart (`'chart'`).
 */
export function UnconvertedAmountsNote({
  completeness,
  scope = 'chart',
  testID = 'unconverted-amounts-note',
}: {
  completeness: AccountsCompleteness | AmountsCompleteness | null | undefined
  scope?: 'chart' | 'total'
  testID?: string
}) {
  const { t, i18n } = useTranslation()
  if (!completeness || completeness.isComplete !== false) return null

  const accounts = 'unconvertedAccounts' in completeness
  const count = accounts ? completeness.unconvertedAccounts : completeness.unconvertedTransactions ?? 0
  const currencies = completeness.unconvertedCurrencies ?? []
  const partialDays = accounts && scope === 'chart' && completeness.partialDays === true
  const key = accounts
    ? scope === 'total'
      ? currencies.length > 0 ? 'unconvertedAmounts.accountsTotalWithCurrencies' : 'unconvertedAmounts.accountsTotalNoCurrency'
      : partialDays
        ? currencies.length > 0 ? 'unconvertedAmounts.accountsPartialWithCurrencies' : 'unconvertedAmounts.accountsPartialNoCurrency'
        : currencies.length > 0 ? 'unconvertedAmounts.accountsWithCurrencies' : 'unconvertedAmounts.accountsNoCurrency'
    : currencies.length > 0 ? 'unconvertedAmounts.withCurrencies' : 'unconvertedAmounts.noCurrency'
  const message = currencies.length > 0
    ? t(key, { count, currencies: formatCurrencyList(currencies, i18n.resolvedLanguage ?? i18n.language ?? 'en') })
    : t(key, { count })

  return <Text testID={testID} tone="muted" variant="meta">{message}</Text>
}
