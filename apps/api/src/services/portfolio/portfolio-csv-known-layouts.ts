import { type PortfolioColumnMapping, type PortfolioColumnMappingSuggestion, portfolioColumnMappingSuggestionSchema, type PortfolioColumnMappingTransformations, type PortfolioCsvLayout } from './portfolio-csv-column-mapping.schema';
import { normalizeCsvHeader } from './portfolio-csv-layout.utils';

interface KnownBrokerLayout {
  broker: string;
  /** Every column of the export, as `normalizeCsvHeader` spells it; the file must have exactly these. */
  headers: readonly string[];
  mapping: { [field in keyof PortfolioColumnMapping]?: string };
  transformations: PortfolioColumnMappingTransformations;
}

/**
 * Broker exports whose columns are fixed and known, so a file with exactly their header is mapped
 * without a model or a saved spec. How their cells are read (ISO date-times, `EUR 12.5` amounts,
 * rows that are not trades) is the mapper's ordinary behaviour, not special to the broker.
 */
const KNOWN_BROKER_LAYOUTS: readonly KnownBrokerLayout[] = [
  {
    // Revolut stocks account statement. `FX Rate` is left out: the amounts are already in `Currency`.
    broker: 'Revolut',
    headers: ['date', 'ticker', 'type', 'quantity', 'price per share', 'total amount', 'currency', 'fx rate'],
    mapping: { currency: 'currency', quantity: 'quantity', ticker: 'ticker', totalAmount: 'total amount', transactionDate: 'date', transactionType: 'type', unitPrice: 'price per share' },
    // Revolut writes `.` for decimals in every language. Stated, so `USD 1,000` is a thousand and not 1.
    transformations: { decimalSeparator: '.', thousandsSeparator: ',' },
  },
];

/** The complete mapping for a known broker export, each column spelled as the file spells it. */
export function knownBrokerLayoutSuggestion(headers: readonly string[], fileLayout: PortfolioCsvLayout): PortfolioColumnMappingSuggestion | undefined {
  const byNormalized = new Map(headers.map((header) => [normalizeCsvHeader(header), header]));
  if (byNormalized.size !== headers.length) return undefined;
  const layout = KNOWN_BROKER_LAYOUTS.find((known) => known.headers.length === byNormalized.size && known.headers.every((header) => byNormalized.has(header)));
  if (!layout) return undefined;
  const columnMapping = Object.fromEntries(Object.entries(layout.mapping).map(([field, header]) => [field, byNormalized.get(header)]));
  return portfolioColumnMappingSuggestionSchema.parse({ columnMapping, confidence: 1, detectedBroker: layout.broker, layout: fileLayout, transformations: layout.transformations, warnings: [] });
}
