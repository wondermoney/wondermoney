/**
 * Numbers in the reader's locale, compact unless `options` says otherwise. See
 * `formatPercentage.ts` for why an `undefined` locale is wrong here.
 */
export const formatNumberForLocale = (
  val: number,
  locale: string,
  options: Intl.NumberFormatOptions = {
    notation: "compact",
    compactDisplay: "short",
  },
) => new Intl.NumberFormat(locale, options).format(val);
