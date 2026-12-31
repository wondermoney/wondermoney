/**
 * A label as it reads inside a phrase: "Year to date" becomes "Price, year to date". German nouns
 * keep their capital wherever they stand, so there only the first letter changes ("Seit
 * Jahresbeginn" becomes "seit Jahresbeginn"). Use it with labels that do not start with a noun.
 */
export const midPhrase = (label: string, locale: string): string =>
  locale.startsWith("de")
    ? label.charAt(0).toLocaleLowerCase(locale) + label.slice(1)
    : label.toLocaleLowerCase(locale);
