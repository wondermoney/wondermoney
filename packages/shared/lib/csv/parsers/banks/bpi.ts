import Big from 'big.js';
import { isDashedDate, readLastRows } from './last-rows';
import { tellRepeatedRowsApart } from './repeated-rows';
import { type BankRow, type TransactionsParserResult, TransactionStatus } from './types';
import { extractDataFromTransactionDescription } from '../../../entities/transactions/extract-description';
import { generateInternalTransactionId } from '../../../entities/transactions/generate-internal-id';

export type BpiTransaction = [string, string, string, number, number];
// first string is date in format dd-mm-yyyy
// second string is date in format dd-mm-yyyy, but mostly empty string

const START_ROW = 13;
/** How many last rows may be the footer; the rows above them must all read. */
const LAST_ROWS = 3;

const isBlank = (cell: unknown) => cell == null || (typeof cell === 'string' && cell.trim() === '');

const toTransaction = (
  t: BpiTransaction,
  transactionDate: Date,
  amount: Big,
  balance: Big
): BankRow => {
  const descriptionDirty = t[2];
  const { merchant, type } = extractDataFromTransactionDescription(
    'bpi',
    descriptionDirty
  );
  const currency = 'EUR';
  const internalTransactionId = generateInternalTransactionId(
    transactionDate,
    amount.toNumber()
  );
  return {
    transactionDate,
    transactionType: type,
    transactionMerchant: merchant,
    originalAmount: amount,
    originalCurrency: currency,
    settlementAmount: amount,
    settlementCurrency: currency,
    transactionStatus: TransactionStatus.BOOKED,
    balance,
    descriptionDirty,
    internalTransactionId,
  };
};

const bpiParser = (
  data: BpiTransaction[]
): TransactionsParserResult => {
  const rows = data.slice(START_ROW, -LAST_ROWS).map((t) => {
    const [day, month, year] = t[0]
      .split('-')
      .map((x) => Number.parseInt(x, 10));
    return toTransaction(t, new Date(year!, month! - 1, day), new Big(t[3]), new Big(t[4]));
  });
  const lastRows = readLastRows(
    rows,
    data.slice(START_ROW).slice(-LAST_ROWS),
    (t) => ({
      amount: t[3],
      balance: t[4],
      date: t[0],
      description: t[2],
      isFilledAsTransaction:
        isDashedDate(t[0]) && (isBlank(t[1]) || isDashedDate(t[1])),
    }),
    toTransaction
  );
  return tellRepeatedRowsApart([...rows, ...lastRows]);
};

export default bpiParser;
