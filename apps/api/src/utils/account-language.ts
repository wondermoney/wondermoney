import { SupportedLanguages } from '@entity/Appuser';

/** An account language as the enum or as its string value (`'ES'`), which is how jobs carry it. */
export type AccountLanguage = `${SupportedLanguages}` | SupportedLanguages;

/** The languages every text the server writes for a person has copy in: emails, pushes, the calendar feed, the assistant. */
export const COPY_LOCALES = ['en', 'pt', 'es', 'it', 'fr', 'de'] as const;
export type CopyLocale = (typeof COPY_LOCALES)[number];

/**
 * The languages the web app has pages in: the first segment of every link into it. A sign-up can
 * start from any of them, so adding one here also opens accounts in that language: the account's
 * links, the sign-up locale and `Accept-Language` all follow. German copy is ready before the web
 * app is: until 'de' is here, a German account's links open the app in English.
 */
export const WEB_LOCALES = ['en', 'pt', 'es', 'it', 'fr'] as const satisfies readonly CopyLocale[];
export type WebLocale = (typeof WEB_LOCALES)[number];

/** Keyed by every enum value (`satisfies`); read by any string, so an unknown one misses. */
const LOCALE_BY_LANGUAGE: Readonly<Partial<Record<string, CopyLocale>>> = {
  [SupportedLanguages.DE]: 'de',
  [SupportedLanguages.EN]: 'en',
  [SupportedLanguages.ES]: 'es',
  [SupportedLanguages.FR]: 'fr',
  [SupportedLanguages.IT]: 'it',
  [SupportedLanguages.PT]: 'pt',
} satisfies Record<SupportedLanguages, CopyLocale>;

/** The `Intl` locale that formats dates and money beside copy in a locale. */
export const INTL_LOCALE: Readonly<Record<CopyLocale, string>> = { de: 'de-DE', en: 'en-GB', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', pt: 'pt-PT' };

/**
 * An amount as the emails write it: the account's currency in the copy's `Intl` locale
 * (`1820,00 €` in pt-PT, `US$1,820.00` in en-GB). `value` is a decimal string.
 */
export function formatEmailMoney(value: string, currencyCode: string, locale: string): string {
  return new Intl.NumberFormat(locale, { currency: currencyCode, currencyDisplay: 'symbol', style: 'currency' }).format(value as unknown as number);
}

/** The language a server-side text goes out in for this account (`ES` → `es`). Anything unknown reads as English. */
export function copyLocale(language: AccountLanguage): CopyLocale {
  return LOCALE_BY_LANGUAGE[language] ?? 'en';
}

/** The web locale that links into the app carry for this account: its own when the web app has it, English otherwise. */
export function accountLocale(language: AccountLanguage): WebLocale {
  const locale = copyLocale(language);
  return WEB_LOCALES.find((known) => known === locale) ?? 'en';
}

/** "3 December" in the copy's language; French writes the first as an ordinal ("1er décembre"), which `Intl` does not. */
export function formatEmailDay(date: Date, locale: CopyLocale, timeZone: string): string {
  const day = new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: 'numeric', month: 'long', timeZone }).format(date);
  return locale === 'fr' ? day.replace(/^1(?!\d)/u, '1er') : day;
}

/** A percentage from the facts ("12.5") beside copy: "12.5%", and in French and German "12,5 %" with a no-break space. */
export function formatEmailPercent(value: string, locale: CopyLocale): string {
  return locale === 'fr' || locale === 'de' ? `${value.replace('.', ',')}\u00a0%` : `${value}%`;
}
