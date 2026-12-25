/** The most rows a spreadsheet can hold: no count of a file's rows goes past it. */
const MOST_ROWS = 1_048_576;

const PLAIN_NUMBER = /^(?:#|n[.º°o]*)?\s*(\d+|\d{1,3}(?:[.,\s]\d{3})+)(?:[.,]0+)?[.)]?$/i;

/**
 * Whether an id is a small plain number, as a column that only counts rows gives: `1`, `001`,
 * `1.0`, `1.`, `#1`, `1,000`. Small is at most the rows a spreadsheet can hold, in at most as many
 * digits (seven), so any row's number is one, wherever the count starts and whatever it leaves out.
 *
 * A bank may number transactions so too, and nothing in one file tells the two apart. Such an id is
 * therefore weak evidence, in a file that has no other kind: a count of rows gives none. It marks a row as imported only beside what the row says. A longer or
 * non-numeric id is the source's own.
 */
export function isSmallNumber(value: string): boolean {
  const digits = PLAIN_NUMBER.exec(value.trim())?.[1]?.replace(/\D/g, '');
  return digits !== undefined && digits.length <= String(MOST_ROWS).length && Number(digits) <= MOST_ROWS;
}
