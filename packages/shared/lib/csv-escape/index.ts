/**
 * Shared RFC 4180 CSV escaping and spreadsheet formula-injection neutralization.
 *
 * Exported CSVs carry text the viewer does not always control: household partner portfolio or
 * category names, merchant names, and bank-feed transaction descriptions. Opening a CSV in Excel,
 * LibreOffice Calc, or Google Sheets evaluates cells starting with formula characters (`=`, `+`,
 * `-`, `@`, or leading whitespace / control characters smuggling them). Prefixing with a single
 * quote renders the cell inert text before RFC 4180 quoting runs.
 *
 * This module has no dependencies so the API, web, and mobile can share one implementation
 * (`@wondermoney/shared/csv-escape`).
 */

/**
 * Leading characters a spreadsheet treats as the start of a formula (or DDE command): `=`, `+`,
 * `-`, `@`, a leading tab or CR (which parsers strip before evaluating), or ASCII whitespace
 * preceding one of the four formula triggers.
 */
const CSV_FORMULA_PREFIX = /^(?:[\t\r]|[ \t\r\n]*[=+\-@])/;

/**
 * A plain signed decimal literal using a dot decimal mark. Negative amounts (`-12.34`) start with
 * `-` but can never be evaluated as a formula, and quoting them would break numeric spreadsheet
 * imports and round-trip contracts — so they are exempt.
 */
const CSV_NUMERIC_LITERAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * Neutralizes spreadsheet formula injection on a single CSV cell value without applying RFC 4180
 * quoting. Idempotent: a value already prefixed with `'` is returned unchanged.
 *
 * Strictly unary so it can be passed directly to `Array.prototype.map`.
 */
export function neutralizeCsvFormula(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  return CSV_FORMULA_PREFIX.test(raw) && !CSV_NUMERIC_LITERAL.test(raw) ? `'${raw}` : raw;
}

/**
 * RFC 4180 escaping plus a formula-injection prefix guard.
 *
 * Strictly unary so it can be passed directly to `Array.prototype.map`.
 */
export function csvEscape(value: unknown): string {
  const str = neutralizeCsvFormula(value);
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

/**
 * Serializes a header row and tabular data into a UTF-8 BOM-prefixed, RFC 4180 CSV string with
 * formula-injection protection on both header and data cells.
 */
export function toCsv(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines = [header.map(csvEscape).join(','), ...rows.map((row) => row.map(csvEscape).join(','))];
  return `\uFEFF${lines.join('\n')}\n`;
}

/**
 * Serializes record-shaped rows (with an optional ordered column list) into RFC 4180 CSV text
 * (without a BOM) with formula-injection protection on every header and cell.
 */
export function serializeCsvRows<T extends Record<string, unknown>>(
  rows: readonly T[],
  columns?: readonly string[],
): string {
  const header =
    columns ??
    Array.from(
      rows.reduce((keys, row) => {
        for (const key of Object.keys(row)) keys.add(key);
        return keys;
      }, new Set<string>()),
    );
  if (header.length === 0) return '';
  return [
    header.map(csvEscape).join(','),
    ...rows.map((row) => header.map((col) => csvEscape(row[col])).join(',')),
  ].join('\n');
}

/**
 * The text of a CSV file a client writes itself: {@link serializeCsvRows} after a UTF-8 BOM, so
 * Excel opens the file with the correct encoding.
 */
export function csvFileText<T extends Record<string, unknown>>(
  rows: readonly T[],
  columns?: readonly string[],
): string {
  return `\uFEFF${serializeCsvRows(rows, columns)}`;
}
