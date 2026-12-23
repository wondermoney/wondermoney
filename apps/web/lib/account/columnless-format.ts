/**
 * A format whose rows need no columns: the review reads them straight away.
 */
const COLUMNLESS_FORMATS = ["ofx", "qif", "camt053", "ynab", "actual"] as const;
export type ColumnlessFormat = (typeof COLUMNLESS_FORMATS)[number];

/**
 * The preview's format when it has no columns to show. An older server sends no
 * format, and a newer one can send one this app does not know: neither is one.
 */
export const columnlessFormat = (
  format: string | undefined,
): ColumnlessFormat | undefined =>
  COLUMNLESS_FORMATS.find((known) => known === format);
