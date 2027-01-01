"use client";

import { useLocale } from "next-intl";
import { useMemo } from "react";

import type { Currency } from "@/lib/api/account/useCurrencies";
import { currencyKeywords } from "@/lib/utils/currency-names";
import { amountDecimals, normalizeFinancialLocale } from "@/lib/utils/formatCurrency";

/**
 * Options for the currency picker that sits inside a money field.
 *
 * The trigger carries the code alone — "EUR" — while the list keeps the full
 * "EUR (Euro)". Rendering the long form in the trigger makes the unit price
 * field unreadable: the label, the chevron and the amount fight over a few
 * dozen pixels and the currency clips.
 */
export function buildCurrencyOptions(currencies: Currency[] | undefined) {
  return currencies?.map((currency) => ({
    shortLabel: currency.code,
    label: `${currency.code} (${currency.description})`,
    value: currency.currencyKey.toString(),
    keywords: currencyKeywords(currency),
  }));
}

/**
 * The currency picker rendered as an inset chip rather than a full-height
 * block. A full-height hover fill would run to the very edge of the field and
 * paint over the wrapper's rounded border, so the control would look broken on
 * hover; an inset chip with its own radius cannot reach the border.
 */
export const CURRENCY_TRIGGER_CLASS =
  "h-8 min-w-0 rounded-md border-none px-2 font-mono text-sm";

/**
 * The empty-state hint for a money input, in the reader's number format.
 *
 * Every amount field hardcoded "00.00", which is not a number in any locale —
 * Portuguese and Spanish write 0,00, and the leading pair of zeroes is not a
 * shape money takes anywhere. It has the decimals of `currency`, or two when
 * the field does not know it.
 */
export function useAmountPlaceholder(currency?: string) {
  const locale = useLocale();
  const decimals = amountDecimals(currency);

  return useMemo(
    () =>
      new Intl.NumberFormat(normalizeFinancialLocale(locale) ?? locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(0),
    [decimals, locale],
  );
}
