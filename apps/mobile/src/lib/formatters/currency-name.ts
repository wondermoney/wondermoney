import type { SheetOption } from '@/components/ui/sheet'

import names from './currency-names.json'

/** A currency as `/v1/account/currencies` lists it. `description` is its name in English. */
type Currency = Readonly<{ code: string; description?: string | null }>

const NAMES: Readonly<Record<string, Readonly<Record<string, string | null>> | undefined>> = names

/**
 * A currency's name in the reader's language, in the words web shows, from a file that
 * `pnpm currency-names` writes. The API's name stays for one the file has none for.
 */
export const currencyName = ({ code, description }: Currency, locale: string): string | null =>
  NAMES[locale]?.[code] ?? (description || null)

/** "CZK · Coroa checa", or the code alone where nobody has a name for it. */
export const currencyLabel = (currency: Currency, locale: string): string =>
  [currency.code, currencyName(currency, locale)].filter(Boolean).join(' · ')

/**
 * What finds a currency in a picker: its code, its name in the reader's language and its English one,
 * in the file's words as well as the API's, some of which have broken letters.
 */
export const currencyKeywords = (currency: Currency, locale: string): readonly string[] =>
  [...new Set([currency.code, currencyName(currency, locale), NAMES.en?.[currency.code], currency.description].filter((text): text is string => Boolean(text)))]

/** The options of a currency picker, for a `searchable` select. */
export const currencyOptions = (currencies: readonly (Currency & Readonly<{ currencyKey: number }>)[], locale: string): SheetOption<number>[] =>
  currencies.map((currency) => ({
    value: currency.currencyKey,
    label: currencyLabel(currency, locale),
    keywords: currencyKeywords(currency, locale),
  }))
