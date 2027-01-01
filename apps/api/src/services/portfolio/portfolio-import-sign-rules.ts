import type { PortfolioColumnMapping, PortfolioColumnMappingTransformations, PortfolioImportDerivedValues, PortfolioImportFixedValues } from './portfolio-csv-column-mapping.schema';
import { nonTradeRowSkip } from './portfolio-csv-column-mapping.utils';

type Cell = number | string | undefined;

/** The type of trade a broker's label names; undefined for any other label. */
export function labelledTransactionType(label: string | undefined): 'BUY' | 'DIVIDEND' | 'SELL' | undefined {
  // Revolut names a trade by its side and then its order type: `BUY - MARKET`, `SELL - LIMIT`.
  const normalized = label?.trim().toUpperCase().replace(/^(BUY|SELL) - (?:MARKET|LIMIT|STOP|STOP[ -]LIMIT|TRAILING STOP)$/, '$1');
  if (normalized === 'BUY' || normalized === 'B' || normalized === 'PURCHASE' || normalized === 'MARKET BUY' || normalized === 'LIMIT BUY') return 'BUY';
  if (normalized === 'SELL' || normalized === 'S' || normalized === 'SALE' || normalized === 'MARKET SELL' || normalized === 'LIMIT SELL') return 'SELL';
  if (normalized === 'DIVIDEND' || normalized === 'DIV' || normalized === 'CASH DIVIDEND' || normalized === 'DIVIDEND (ORDINARY)' || normalized === 'DIVIDEND (RETURN OF CAPITAL)') return 'DIVIDEND';
  return undefined;
}

/**
 * The mapping's formatting rules without a suggested sign rule the file does not support.
 *
 * The model suggests `quantitySignIndicatesDirection` and `negativeAmountMeansBuy` from the column
 * names alone, and no client shows them, so nobody has chosen them; a person's own choice is a
 * fixed or derived transaction type, and with one these rules decide nothing. A rule counts when
 * its column has both signs among the file's trades. A column with one sign only is not proof that
 * it is signed at all: then the other column must have one sign too, and say the same direction.
 * With no other sign to compare, a minus is taken as written and a plus is not.
 */
export function withoutUnsupportedSignRules(rows: Record<string, Cell>[], mapping: { columnMapping: PortfolioColumnMapping; derivedValues?: PortfolioImportDerivedValues; fixedValues?: PortfolioImportFixedValues; transformations: PortfolioColumnMappingTransformations }): PortfolioColumnMappingTransformations {
  const { negativeAmountMeansBuy, quantitySignIndicatesDirection, ...rest } = mapping.transformations;
  if (!negativeAmountMeansBuy && !quantitySignIndicatesDirection) return mapping.transformations;
  if (mapping.fixedValues?.transactionType || mapping.derivedValues?.transactionType) return mapping.transformations;

  const cell = (row: Record<string, Cell>, field: keyof PortfolioColumnMapping) => mapping.columnMapping[field] ? row[mapping.columnMapping[field]] : undefined;
  const labelOf = (row: Record<string, Cell>) => cell(row, 'transactionType')?.toString().trim() ?? '';
  const isFilled = (row: Record<string, Cell>, field: keyof PortfolioColumnMapping) => Boolean(cell(row, field)?.toString().trim());
  const trades = rows.filter((row) => {
    const label = labelOf(row);
    const isTradeLabel = !label || (!nonTradeRowSkip(label, { movesShares: true }) && ['BUY', 'SELL'].includes(labelledTransactionType(label) ?? ''));
    return isTradeLabel && signOf(cell(row, 'quantity')) !== 0 && isFilled(row, 'transactionDate') && (isFilled(row, 'isin') || isFilled(row, 'ticker') || isFilled(row, 'assetName'));
  });
  // Every trade names its own direction, or there is none to read.
  if (trades.every((row) => labelOf(row))) return mapping.transformations;

  const directions = (field: 'quantity' | 'totalAmount', minus: 'BUY' | 'SELL') => {
    const signs = new Set(trades.map((row) => signOf(cell(row, field))).filter((sign) => sign !== 0));
    return [...signs].map((sign) => (sign < 0) === (minus === 'BUY') ? 'BUY' : 'SELL');
  };
  const byQuantity = directions('quantity', 'SELL');
  const byTotal = directions('totalAmount', 'BUY');
  const isSupported = (own: string[], other: string[], minus: 'BUY' | 'SELL') =>
    own.length === 2 || (own.length === 1 && (other.length === 0 ? own[0] === minus : other.length === 1 && own[0] === other[0]));

  return {
    ...rest,
    ...(negativeAmountMeansBuy && isSupported(byTotal, byQuantity, 'BUY') ? { negativeAmountMeansBuy } : {}),
    ...(quantitySignIndicatesDirection && isSupported(byQuantity, byTotal, 'SELL') ? { quantitySignIndicatesDirection } : {}),
  };
}

/** A number cell's sign whatever its separators: a minus before or after it, or brackets. Empty and zero cells have none. */
function signOf(value: Cell): -1 | 0 | 1 {
  if (typeof value === 'number') return value < 0 ? -1 : value > 0 ? 1 : 0;
  const text = value?.trim() ?? '';
  if (!/[1-9]/.test(text)) return 0;
  return /^\D*[-\u2212]/.test(text) || /[-\u2212]\D*$/.test(text) || /^\(.*\)$/.test(text) ? -1 : 1;
}
