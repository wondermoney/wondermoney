"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback } from "react";

import { AMOUNT_MASK } from "@/lib/privacy/mask";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { normalizeFinancialLocale } from "@/lib/utils/formatCurrency";
import {
  useFormatCurrency,
  useFormatCurrencyForScreenReader,
} from "@/lib/utils/useFormatCurrency";

/**
 * A report figure as text (chart axes, tooltips, SVG labels), in the currency
 * the report's response names. `useFormatCurrency` reads a missing currency as
 * EUR; a report whose response names none (still loading, or an older API)
 * shows the plain figure instead, as mobile does, rather than a symbol the
 * amount may not be in. Masked in privacy mode either way.
 */
export function useFormatReportAmount() {
  const locale = useLocale();
  const { hidden } = usePrivacyMode();
  const formatMoney = useFormatCurrency();

  return useCallback(
    (
      value: number,
      currency: string | undefined,
      options?: Intl.NumberFormatOptions,
    ) => {
      if (currency) return formatMoney(value, currency, options);
      if (hidden) return AMOUNT_MASK;
      return new Intl.NumberFormat(normalizeFinancialLocale(locale), {
        maximumFractionDigits: 2,
        ...options,
      }).format(value);
    },
    [formatMoney, hidden, locale],
  );
}

/**
 * The spoken form of a report figure, as {@link useFormatReportAmount} reads
 * a missing currency: the plain figure, never a guessed currency's name.
 */
export function useFormatReportAmountForScreenReader() {
  const locale = useLocale();
  const { hidden } = usePrivacyMode();
  const t = useTranslations("privacy-mode");
  const formatSpoken = useFormatCurrencyForScreenReader();

  return useCallback(
    (
      value: number,
      currency: string | undefined,
      options?: Intl.NumberFormatOptions,
    ) => {
      if (currency) return formatSpoken(value, currency, options);
      if (hidden) return t("hidden-amount");
      return new Intl.NumberFormat(normalizeFinancialLocale(locale), {
        maximumFractionDigits: 2,
        minimumFractionDigits: 2,
        ...options,
      }).format(value);
    },
    [formatSpoken, hidden, locale, t],
  );
}
