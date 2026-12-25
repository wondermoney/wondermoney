import { useCallback } from 'react'

import { useFormatMoney } from '@/lib/formatters/money-display'

import { useAccounts } from './use-accounts'
import { viewerCurrencyCode } from './viewer-currency'

/**
 * What the example amounts, written at the size they have in euros, are multiplied by to look
 * like money in another currency: 1,200 is a month's rent in euros or dollars and a sandwich in
 * yen. A power of ten near the exchange rate, never a conversion, so the examples stay round and
 * need no rate. A currency that isn't listed shows the examples at their size in euros. Keep it
 * the same as web's (`lib/preview/useSampleMoney.ts`).
 */
const SAMPLE_SCALE: Readonly<Record<string, number>> = {
  AOA: 1000,
  DKK: 10,
  HNL: 10,
  HUF: 100,
  IDR: 10000,
  ISK: 100,
  JPY: 100,
  KRW: 1000,
  MNT: 1000,
  NOK: 10,
  SEK: 10,
}

/** An example amount at a believable size in `currency`. */
export const sampleAmount = (amount: number, currency: string): number => amount * (SAMPLE_SCALE[currency] ?? 1)

/**
 * Formats the example amounts of an empty page in the person's own currency, which the accounts
 * answer names even with no account in it. Blank without that answer, so nobody is shown another
 * currency; euros when it names none.
 */
export function useSampleMoney(locale: string): (amount: number) => string {
  const { data } = useAccounts()
  const formatMoney = useFormatMoney()
  const currency = data ? (viewerCurrencyCode(data) ?? 'EUR') : null
  return useCallback(
    (amount: number) => (currency === null ? '\u00A0' : formatMoney(sampleAmount(amount, currency), { locale, currency })),
    [currency, formatMoney, locale],
  )
}
