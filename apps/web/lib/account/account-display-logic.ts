import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

export function getAccountsCashflowCurrencyCode(
  fallbackCurrencyCode: SupportedCurrencyCodes,
): SupportedCurrencyCodes {
  return fallbackCurrencyCode;
}
