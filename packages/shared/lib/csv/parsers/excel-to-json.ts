import * as XLSX from 'xlsx';

import {
  assertSpreadsheetWithinLimits,
  SpreadsheetLimitError,
  type SpreadsheetLimits,
} from './spreadsheet-guard';

export {
  MAX_BYTES_PER_CELL,
  MAX_STRING_LENGTH,
  SpreadsheetLimitError,
  type SpreadsheetLimits,
  sniffSpreadsheet,
  UnsupportedSpreadsheetError,
} from './spreadsheet-guard';

/** The rows and columns an imported file may have. The API's CSV upload limits use the same. */
export const DEFAULT_SPREADSHEET_LIMITS: Required<SpreadsheetLimits> = {
  maxColumns: 100,
  maxFieldLength: 1_000,
  maxRows: 10_000,
};

/**
 * Characters of text the rows may hold in all, once each cell is cut to `maxFieldLength`. Many
 * cells can name one long shared string; each is its own copy once the rows leave the reader.
 */
export const MAX_TEXT_CHARACTERS = 32 * 1024 * 1024;

/**
 * The first sheet of an xlsx, xls or HTML-table file as rows of cells (`null`
 * for an empty one), from the top row down.
 *
 * SheetJS builds every cell a file holds, and the grid `sheet_to_json` builds
 * spans the sheet's whole range, which comes from the file's own `<dimension>`
 * or from its farthest cell. So the file is checked against the limits before
 * SheetJS reads it (`assertSpreadsheetWithinLimits`: other formats, and text,
 * are refused with an `UnsupportedSpreadsheetError`), SheetJS reads no row
 * below `maxRows + 1`, and a sheet whose range is still taller or wider than
 * the limits is refused with a `SpreadsheetLimitError` before any row is built.
 */
const parseExcel = (
  file: Uint8Array,
  limits: SpreadsheetLimits = DEFAULT_SPREADSHEET_LIMITS,
) =>
  new Promise((resolve, reject) => {
    assertSpreadsheetWithinLimits(file, limits);
    const parsingOpts: XLSX.ParsingOptions = {
      cellDates: true,
      // Only what the rows need: the first sheet, its values and their text.
      cellFormula: false,
      cellHTML: false,
      cellNF: false,
      cellStyles: false,
      sheetRows: limits.maxRows + 1,
      sheets: 0,
      type: 'buffer',
    };
    const workBook = XLSX.read(file, parsingOpts);
    const firstSheetName = workBook.SheetNames[0];
    if (!firstSheetName) {
      return reject(new Error('No sheet found in the file'));
    }
    const firstSheet = workBook.Sheets[firstSheetName];
    if (!firstSheet) {
      return reject(new Error('No sheet found in the file'));
    }
    const overLimit = rangeOverLimit(firstSheet, limits);
    if (overLimit) {
      return reject(
        new SpreadsheetLimitError(
          overLimit,
          limits[overLimit === 'rows' ? 'maxRows' : 'maxColumns'],
        ),
      );
    }
    if (workBook.bookType === 'html') {
      retypeTextDates(firstSheet);
      keepNumberText(firstSheet);
    }
    const conversionOpts: XLSX.Sheet2JSONOpts = {
      header: 1,
      range: 0,
      defval: null,
    };
    const jsonData = XLSX.utils.sheet_to_json<unknown[]>(
      firstSheet,
      conversionOpts,
    );
    if (!jsonData || jsonData.length === 0) {
      return reject(new Error('No data found in the file'));
    }
    return resolve(
      cutText(
        jsonData,
        limits.maxFieldLength ?? DEFAULT_SPREADSHEET_LIMITS.maxFieldLength,
      ),
    );
  });

export default parseExcel;

/** Each text cell cut to `maxFieldLength`, refused past `MAX_TEXT_CHARACTERS` in all. */
function cutText(rows: unknown[][], maxFieldLength: number) {
  let characters = 0;
  for (const row of rows)
    for (let column = 0; column < row.length; column++) {
      const cell = row[column];
      if (typeof cell !== 'string') continue;
      const text =
        cell.length > maxFieldLength ? cell.slice(0, maxFieldLength) : cell;
      characters += text.length;
      if (characters > MAX_TEXT_CHARACTERS)
        throw new SpreadsheetLimitError('text', MAX_TEXT_CHARACTERS);
      row[column] = text;
    }
  return rows;
}

/**
 * Which limit the sheet's range breaks, if any. `!ref` is the range SheetJS
 * kept and `!fullref` the one the file declared when `sheetRows` cut it short.
 * Rows count from the top of the sheet, as `range: 0` reads them.
 */
function rangeOverLimit(
  sheet: XLSX.WorkSheet,
  limits: SpreadsheetLimits,
): 'columns' | 'rows' | undefined {
  for (const ref of [sheet['!ref'], sheet['!fullref']]) {
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);
    if (range.e.r + 1 > limits.maxRows) return 'rows';
    if (range.e.c - range.s.c + 1 > limits.maxColumns) return 'columns';
  }
  return undefined;
}

/*
 * Text-cell dates, kept as SheetJS 0.18 read them.
 *
 * In HTML tables (the "xls" some banks export), every cell is text and
 * SheetJS guesses which ones are dates. 0.20 rewrote that guess: it reads
 * "01-09-2026" as year-month-day and lands in 1907, leaves "30.09.2026" as
 * text, turns "2026-09-30T10:00:00Z" and "12:30" into dates and "#N/A" into an
 * empty cell. Binary formats (xlsx, xls) store real date serials and read the
 * same in both versions.
 *
 * So for HTML, every cell SheetJS left as text, a date or an error is
 * re-read from its source text (`w`) with 0.18's rule, which keeps imports of
 * the same file unchanged. Numbers are handed back as text (`keepNumberText`)
 * and booleans are left alone.
 */

function retypeTextDates(sheet: XLSX.WorkSheet) {
  for (const [address, cell] of Object.entries(sheet) as [
    string,
    XLSX.CellObject,
  ][]) {
    if (address.startsWith('!') || typeof cell.w !== 'string') continue;
    if (cell.t !== 's' && cell.t !== 'd' && cell.t !== 'e') continue;
    // A number that stayed text was marked as text by the file (HTML data-t).
    if (cell.t === 's' && isNumericText(cell.w)) continue;
    const date = legacyTextDate(cell.w);
    if (date) {
      cell.t = 'd';
      // sheet_to_json hands dates back in local time (utc_to_local), so store
      // the UTC date with the same wall-clock fields; 0.18 returned `date`.
      cell.v = new Date(
        Date.UTC(
          date.getFullYear(),
          date.getMonth(),
          date.getDate(),
          date.getHours(),
          date.getMinutes(),
          date.getSeconds(),
          date.getMilliseconds(),
        ),
      );
    } else if (cell.t !== 's') {
      cell.t = 's';
      cell.v = cell.w;
      // A date format on a text cell makes sheet_to_json read it as a serial.
      delete cell.z;
    }
  }
}

/*
 * Text-cell numbers, kept as the file wrote them.
 *
 * An HTML table holds text, and SheetJS reads any text that looks like a
 * number with US conventions: "-12,50" becomes -1250, "1.234,00" becomes
 * 1.234 and "-1.200,00" becomes -1.2, so a Portuguese or Spanish bank's
 * export read a hundred or a thousand times off. Each such cell is handed back
 * as its source text (`w`), as a CSV of the same table would be, for the
 * importer to read with the file's own decimal separator.
 */
function keepNumberText(sheet: XLSX.WorkSheet) {
  for (const [address, cell] of Object.entries(sheet) as [
    string,
    XLSX.CellObject,
  ][]) {
    if (address.startsWith('!') || cell.t !== 'n') continue;
    if (typeof cell.w !== 'string') continue;
    cell.t = 's';
    cell.v = cell.w;
    delete cell.z;
  }
}

/** SheetJS's `fuzzynum` test, as 0.20 runs it (without 0.18's slow regex). */
function isNumericText(text: string) {
  const plain = Number(text);
  if (!Number.isNaN(plain)) return Number.isFinite(plain);
  if (!/\d/.test(text)) return false;
  const stripped = text.replace(/(\d),(\d)/g, '$1$2').replace(/[$%]/g, '');
  return (
    !Number.isNaN(Number(stripped)) ||
    !Number.isNaN(Number(stripped.replace(/[(]([^()]*)[)]/, '$1')))
  );
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * SheetJS 0.18.5's `fuzzydate` and `parseDate`: the text as `new Date` reads
 * it, when it looks like a date.
 */
function legacyTextDate(text: string): Date | undefined {
  const date = new Date(text);
  const year = date.getFullYear() - 1900;
  const month = date.getMonth();
  const day = date.getDate();
  if (Number.isNaN(day)) return undefined;
  let lower = text.toLowerCase();
  if (/jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/.test(lower)) {
    lower = lower
      .replace(/[^a-z]/g, '')
      .replace(/([^a-z]|^)[ap]m?([^a-z]|$)/, '');
    if (lower.length > 3 && !MONTHS.includes(lower)) return undefined;
  } else if (/[a-z]/.test(lower)) return undefined;
  if (year < 0 || year > 8099) return undefined;
  if ((month > 0 || day > 1) && year !== 101) return date;
  if (/[^-0-9:,/\\]/.test(text)) return undefined;
  return date;
}
