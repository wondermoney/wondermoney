/**
 * A label as it reads inside a phrase: "Monthly" becomes "Bill, monthly". German nouns keep their
 * capital wherever they stand, so there only the first letter changes ("Alle zwei Wochen" becomes
 * "alle zwei Wochen"). Use it with labels that do not start with a noun. Web's `midPhrase`.
 */
export const midPhrase = (label: string, locale: string): string =>
  locale.startsWith('de')
    ? label.charAt(0).toLocaleLowerCase(locale) + label.slice(1)
    : label.toLocaleLowerCase(locale)
