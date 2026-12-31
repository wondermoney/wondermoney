import type { Currency } from "@/lib/api/account/useCurrencies";

import { isCurrencyCode, normalizeFinancialLocale } from "./formatCurrency";

/**
 * The currencies named in the reader's language, in the order the server sent them. The server only
 * has English names; its name stays when the browser has none, and stays searchable either way.
 */
export function withCurrencyNames(
  currencies: Currency[],
  locale: string,
): Currency[] {
  const tag = normalizeFinancialLocale(locale) ?? locale;
  const names = new Intl.DisplayNames(tag, {
    type: "currency",
    fallback: "none",
  });
  return currencies.map((currency) => {
    // `of` throws on anything but three letters.
    const name = isCurrencyCode(currency.code) && names.of(currency.code);
    return {
      ...currency,
      // A list entry, where Portuguese and Spanish would otherwise start in lower case.
      description: name
        ? name.charAt(0).toLocaleUpperCase(tag) + name.slice(1)
        : currency.description,
      englishName: currency.description,
    };
  });
}

const withoutAccents = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // Letters of their own to Unicode, not accented ones: "złoty", "đồng".
    .replace(/ł/g, "l")
    .replace(/đ/g, "d");

/** What finds a currency in a picker: its code and its names, typed with their accents or without. */
export const currencyKeywords = (currency: Currency): string[] => {
  const names = [
    currency.description,
    currency.englishName ?? currency.description,
  ];
  return [
    ...new Set([currency.code, ...names, ...names.map(withoutAccents)]),
  ];
};
