import Big from 'big.js';
import { isDashedDate, isDate, readLastRows } from './last-rows';
import { tellRepeatedRowsApart } from './repeated-rows';
import { type BankRow, type TransactionsParserResult, TransactionStatus } from './types';
import { extractDataFromTransactionDescription } from '../../../entities/transactions/extract-description';
import { generateInternalTransactionId } from '../../../entities/transactions/generate-internal-id';

export type BankinterTransaction = [
  string, // date in format dd-mm-yyyy
  Date,
  string,
  string,
  number,
  string,
  number,
  string,
  string
];

const START_ROW = 8;
/** How many last rows may be the footer; the rows above them must all read. */
const LAST_ROWS = 2;

const toTransaction = (
  t: BankinterTransaction,
  transactionDate: Date,
  amount: Big,
  balance: Big
): BankRow => {
  const descriptionDirty = t[2];
  const { merchant, type } = extractDataFromTransactionDescription(
    'bankinter',
    descriptionDirty
  );
  const currency = t[5];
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

const bankinterParser = (
  data: BankinterTransaction[]
): TransactionsParserResult => {
  const rows = data.slice(START_ROW, -LAST_ROWS).map((t) => {
    const [day, month, year] = t[0]
      .split('-')
      .map((n) => Number.parseInt(n, 10));
    return toTransaction(t, new Date(year!, month! - 1, day), new Big(t[4]), new Big(t[6]));
  });
  const lastRows = readLastRows(
    rows,
    data.slice(START_ROW).slice(-LAST_ROWS),
    (t) => ({
      amount: t[4],
      balance: t[6],
      currency: t[5] ?? null,
      date: t[0],
      description: t[2],
      isFilledAsTransaction:
        isDashedDate(t[0]) && isDate(t[1]) && /^[A-Z]{3}$/.test(t[5]),
    }),
    toTransaction
  );
  return tellRepeatedRowsApart([...rows, ...lastRows]);
};

export default bankinterParser;
