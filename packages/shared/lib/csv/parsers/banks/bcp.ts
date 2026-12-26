import Big from 'big.js';
import { isDate, readLastRows } from './last-rows';
import { tellRepeatedRowsApart } from './repeated-rows';
import { type BankRow, type TransactionsParserResult, TransactionStatus } from './types';
import { extractDataFromTransactionDescription } from '../../../entities/transactions/extract-description';
import { generateInternalTransactionId } from '../../../entities/transactions/generate-internal-id';

export type MillenniumBcpTransaction = [
  Date, // date in format dd/mm/yyyy
  Date, // date in format dd/mm/yyyy
  string,
  number,
  string,
  number
];

const START_ROW = 13;
/** How many last rows may be the footer; the rows above them must all read. */
const LAST_ROWS = 1;

const toTransaction = (
  t: MillenniumBcpTransaction,
  transactionDate: Date,
  amount: Big,
  balance: Big
): BankRow => {
  const descriptionDirty = t[2];
  const { merchant, type } = extractDataFromTransactionDescription(
    'bcp',
    t[2]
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

const millenniumBcpParser = (
  data: MillenniumBcpTransaction[]
): TransactionsParserResult => {
  const rows = data.slice(START_ROW, -LAST_ROWS).map((t) => {
    return toTransaction(t, t[0], new Big(t[3]), new Big(t[5]));
  });
  const lastRows = readLastRows(
    rows,
    data.slice(START_ROW).slice(-LAST_ROWS),
    (t) => ({
      amount: t[3],
      balance: t[5],
      date: t[0],
      description: t[2],
      isFilledAsTransaction:
        isDate(t[0]) && isDate(t[1]) && typeof t[4] === 'string' && t[4].trim() !== '',
    }),
    toTransaction
  );
  return tellRepeatedRowsApart([...rows, ...lastRows]);
};

export default millenniumBcpParser;
