"use client";

import { useLocale } from "next-intl";
import { useCallback } from "react";

import { normalizeFinancialLocale } from "@/lib/utils/formatCurrency";
import { formatNumberForLocale } from "@/lib/utils/formatNumber";

/** `formatNumber` bound to the active locale. See `useFormatPercentage`. */
export function useFormatNumber() {
  const locale = useLocale();

  return useCallback(
    (val: number, options?: Intl.NumberFormatOptions) =>
      formatNumberForLocale(
        val,
        normalizeFinancialLocale(locale) ?? locale,
        options,
      ),
    [locale],
  );
}

