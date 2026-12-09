import { transactionImport } from '@wondermoney/shared';
import { Big } from 'big.js';

import { big, toNumber } from '@utils/money';

/**
 * The check a PDF statement carries itself: its opening balance plus every transaction on it is
 * its closing balance. A row the model missed, doubled or misread shows as a difference. It is
 * compared at the same four-decimal precision as the imported transactions.
 *
 * - `matched`: the balances add up.
 * - `mismatch`: they do not; `difference` is the closing balance less the opening balance and the
 *   rows, so a negative difference is money that left the account and no row shows.
 * - `unavailable`: a balance is missing or the statement uses more than one currency.
 */
export interface ReconcileInput {
  amounts: readonly number[];
  closingBalance: null | number;
  currency: null | string;
  mixedCurrencies?: boolean;
  openingBalance: null | number;
}

export interface StatementReconciliation {
  closingBalance: null | number;
  /** The statement's currency as printed; null when the pages name none. */
  currency: null | string;
  difference: null | number;
  openingBalance: null | number;
  /** The sum of the rows that read, if they use the same currency as the statement. */
  rowsTotal: null | number;
  status: StatementReconciliationStatus;
  unavailableReason?: 'mixed_currencies';
}

export type StatementReconciliationStatus = 'matched' | 'mismatch' | 'unavailable';

/** Use the shared import precision and round ties away from zero. */
export function reconcileStatement({ amounts, closingBalance, currency, mixedCurrencies, openingBalance }: ReconcileInput): StatementReconciliation {
  const balances = { closingBalance, currency, openingBalance };
  if (mixedCurrencies) {
    return { ...balances, difference: null, rowsTotal: null, status: 'unavailable', unavailableReason: 'mixed_currencies' };
  }
  const total = amounts.reduce((sum, amount) => sum.plus(roundStatementAmount(amount)), new Big(0));
  const rowsTotal = toNumber(total);
  if (openingBalance === null || closingBalance === null) {
    return { ...balances, difference: null, rowsTotal, status: 'unavailable' };
  }
  const difference = toNumber(roundStatementAmount(closingBalance).minus(roundStatementAmount(openingBalance)).minus(total));
  return { ...balances, difference, rowsTotal, status: difference === 0 ? 'matched' : 'mismatch' };
}

export function roundStatementAmount(value: number): Big {
  return big(value).round(transactionImport.IMPORT_AMOUNT_SCALE, Big.roundHalfUp);
}
