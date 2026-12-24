export { extractDataFromTransactionDescription } from '../entities/transactions/extract-description';

export { default as getBankParser } from './parsers/banks';
export {
  DEFAULT_SPREADSHEET_LIMITS,
  MAX_BYTES_PER_CELL,
  MAX_STRING_LENGTH,
  MAX_TEXT_CHARACTERS,
  default as parseExcel,
  sniffSpreadsheet,
  SpreadsheetLimitError,
  type SpreadsheetLimits,
  UnsupportedSpreadsheetError,
} from './parsers/excel-to-json';
export { bankRowText, OWN_ID_SEPARATOR } from './parsers/banks/repeated-rows';
export * from './parsers/banks/types';

export { default as getBrokerParser } from './parsers/brokers';
export * from './parsers/brokers/types';

export { parse as parseCsv } from 'csv-parse';
