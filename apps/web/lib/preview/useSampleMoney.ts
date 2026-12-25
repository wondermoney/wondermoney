"use client";

import { useCallback } from "react";

import useAccounts from "@/lib/api/account/useAccounts";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

/**
 * What the example amounts, written at the size they have in euros, are
 * multiplied by to look like money in another currency: 1,200 is a month's rent
 * in euros or dollars and a sandwich in yen. A power of ten near the exchange
 * rate, never a conversion, so the examples stay round and need no rate.
 * A currency that isn't listed shows the examples at their size in euros.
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
};

/** An example amount at a believable size in `currency`. */
export const sampleAmount = (amount: number, currency: string) =>
  amount * (SAMPLE_SCALE[currency] ?? 1);

/**
 * Formats the example amounts of an empty page in the reader's own currency,
 * which the accounts answer names even with no account in it. Blank until that
 * answer arrives, so nobody is shown another currency first; euros when it
 * names none.
 */
export function useSampleMoney() {
  const { data, isPending } = useAccounts();
  const formatCurrency = useFormatCurrency();
  const currency = data?.currencyCode ?? "EUR";

  return useCallback(
    (amount: number, options?: Intl.NumberFormatOptions) =>
      isPending
        ? "\u00A0"
        : formatCurrency(sampleAmount(amount, currency), currency, options),
    [currency, formatCurrency, isPending],
  );
}
