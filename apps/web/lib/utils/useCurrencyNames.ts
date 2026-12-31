"use client";

import { useLocale } from "next-intl";
import { useCallback } from "react";

import type { Currency } from "@/lib/api/account/useCurrencies";

import { withCurrencyNames } from "./currency-names";

/** A query's `select` that names the currencies in its answer in the reader's language. */
export function useCurrencyNames<T extends { currencies: Currency[] }>() {
  const locale = useLocale();
  return useCallback(
    (data: T): T => ({
      ...data,
      currencies: withCurrencyNames(data.currencies, locale),
    }),
    [locale],
  );
}
