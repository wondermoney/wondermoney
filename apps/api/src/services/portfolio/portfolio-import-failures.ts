import { DATABASE_REFUSAL_SENTENCES, databaseRefusalSentence } from '@service/analytics/import-diagnostics';
import { isDatabaseError } from '@utils/database-error';

import { BEFORE_MIN_PORTFOLIO_DAY_MESSAGE, FUTURE_PORTFOLIO_DAY_MESSAGE } from './portfolio-date-bounds';

export const WORKER_FAILURE = 'The import stopped unexpectedly. Try again later.';
export const MAINTENANCE_FAILURE = 'The transactions were saved, but the portfolio could not be updated';
export const ASSET_FAILURE = 'The assets could not be matched automatically';
export const STORAGE_FAILURE = 'The uploaded file could not be retrieved. Try again later.';
/** Of an import that wrote some rows and left the others out, with a reason on each of those. */
export const PARTLY_IMPORTED = 'Some rows were not imported';
export const ROW_FAILURE = 'This row could not be imported';

/**
 * Old sessions can contain driver or parser messages in the same fields as a validation.
 * Only pass through the importer's own sentences, including when reading an old row.
 */
const VALIDATIONS = new Set([
  ...Object.values(DATABASE_REFUSAL_SENTENCES),
  'A transaction with this identity already exists',
  BEFORE_MIN_PORTFOLIO_DAY_MESSAGE,
  'Cost must be greater than zero', 'Currency not found', 'decimalSeparator and thousandsSeparator must differ unless thousandsSeparator is none', 'Fee currency not found',
  'Financial broker not found', 'Financial transaction type not found', FUTURE_PORTFOLIO_DAY_MESSAGE, 'Insufficient quantity to sell',
  'Invalid date', 'Invalid derived unitPrice', 'Invalid quantity',
  'Invalid settlementCurrency', 'Invalid transactionDate', 'Invalid transaction type',
  'Invalid unitPrice', 'mapped number is empty',
  'Missing acquisition date', 'Missing financial asset', 'Missing internalTransactionId',
  'Missing required asset identity', 'Missing required average cost or total cost', 'Missing required currency',
  'Missing required quantity', 'Missing required transactionDate', 'Original currency not found',
  'Portfolio not found', 'Quantity must be greater than zero', 'Savings Certificate transactions must have unitPrice = 1 (quantity is the subscribed principal in euros)',
  'Sell quantity exceeds available holdings for this portfolio',
  'The amount received for a savings certificate is in euros, so its settlement currency must be EUR',
  'The amount received for a savings certificate must be greater than zero: enter what you were paid, or leave the total empty or equal to the quantity',
  'The total of a savings certificate can differ from its quantity only on a redemption (sale): leave the total empty or equal to the quantity',
  'Unable to derive transaction type',
]);

/** A validation may name a header or a value from the person's own row. Never accept arbitrary trailing text. */
export function portfolioRowFailure(error: unknown, raw?: Record<string, unknown>, fallback = ROW_FAILURE): string {
  if (isDatabaseError(error)) return databaseRefusalSentence(error);
  const message = error instanceof Error ? error.message : error;
  if (typeof message !== 'string') return fallback;
  if (VALIDATIONS.has(message) || /^(?:Currency not found: (?:[A-Z]{3}|\d+)|Financial transaction type not found: (?:BUY|SELL|DIVIDEND|\d+)|Missing required field: (?:date|assetSymbol|transactionTypeId|quantity|unitPrice|settlementCurrencyId|internalTransactionId))$/.test(message)) return message;
  if (message.startsWith('invalid mapped number: ')) {
    return Object.values(raw ?? {}).some((cell) => message === `invalid mapped number: ${cell}`) ? message : 'invalid mapped number';
  }
  if (message.startsWith('Amount currency differs from the currency column: ')) {
    return Object.keys(raw ?? {}).some((key) => message === `Amount currency differs from the currency column: ${key}`) ? message : 'Amount currency differs from the currency column';
  }
  return fallback;
}

/** Limit messages include the configured bound, never part of the uploaded file. */
export function uploadFailure(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (/^NO_VALUE_PROVIDED_FOR_INPUT_HTTP_LABEL:?_?KEY\.?$/i.test(value)) return 'Portfolio import upload key is missing';
  if (/^(?:CSV exceeds max (?:row|column) count of \d+|CSV field exceeds max length of \d+|CSV object exceeds max size of \d+ bytes|Portfolio import upload (?:bucket|key) is missing)$/.test(value)) return value;
  if (/^(?:Spreadsheet unpacks past the max size of \d+ bytes|Spreadsheet holds text past the max length of \d+ characters)$/.test(value)) return value;
  if (value === 'The file could not be read within the import limits' || value === 'Unsupported spreadsheet format' || value === 'Spreadsheet could not be read within the import limits') return value;
  return undefined;
}
