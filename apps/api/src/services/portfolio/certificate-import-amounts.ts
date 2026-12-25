import { roundMoney } from '@utils/money';

interface CertificateImportAmounts {
  /** What a redemption paid; left out when the row doesn't say, or says the principal. */
  amountReceived?: number;
  /** Why the row can't be imported as a new trade. */
  problem?: string;
  unitPrice: number;
}

/** Whether a file names one of the catalogue's Certificados de Aforro by its symbol. */
export function isSavingsCertificateSymbol(symbol: unknown): boolean {
  return typeof symbol === 'string' && /^CA-SERIE-[A-F]$/i.test(symbol);
}

/**
 * What a savings certificate's row of a trade history records, from the row as the import reads it.
 * Its quantity is the principal, in euros, and its unit price is 1, so the total repeats the
 * principal, except on a redemption, where it is the amount received. Exports sign it as the
 * quantity, so only its size counts.
 */
export function certificateImportAmounts(normalized: Record<string, unknown>, transactionType: string): CertificateImportAmounts {
  const { totalAmount, unitPriceFromTotal } = normalized;
  const unitPrice = unitPriceFromTotal === true ? 1 : Number(normalized['unitPrice']);
  if (typeof totalAmount !== 'number') return { unitPrice };
  const total = roundMoney(Math.abs(totalAmount));
  if (total === roundMoney(Number(normalized['quantity']))) return { unitPrice };
  if (transactionType !== 'SELL') return { problem: 'The total of a savings certificate can differ from its quantity only on a redemption (sale): leave the total empty or equal to the quantity', unitPrice };
  if (total === 0) return { problem: 'The amount received for a savings certificate must be greater than zero: enter what you were paid, or leave the total empty or equal to the quantity', unitPrice };
  return { amountReceived: total, unitPrice };
}
