import type { PortfolioImportColumnMappingWrite } from './portfolio-import-contract'

type ColumnMapping = PortfolioImportColumnMappingWrite['columnMapping']
export type PortfolioImportColumnField = keyof ColumnMapping
/** What each field is read from: a column of the file, or for the direction and the currency one of the values below. */
export type PortfolioImportColumnChoices = ColumnMapping
/** The part of the confirmed mapping the person decides. */
export type PortfolioImportColumnsWrite = Pick<PortfolioImportColumnMappingWrite, 'columnMapping' | 'derivedValues' | 'fixedValues'>

/** What tells buys from sells when no column does. A sign is read from its own column, so it is offered only while that is mapped. */
const DIRECTIONS: readonly { value: string; labelKey: string; column?: PortfolioImportColumnField; write: Pick<PortfolioImportColumnsWrite, 'derivedValues' | 'fixedValues'> }[] = [
  { value: '__derived_transaction_type:quantitySign__', labelKey: 'portfolioImport.directions.quantitySign', column: 'quantity', write: { derivedValues: { transactionType: 'quantitySign' } } },
  { value: '__derived_transaction_type:totalAmountSign__', labelKey: 'portfolioImport.directions.totalAmountSign', column: 'totalAmount', write: { derivedValues: { transactionType: 'totalAmountSign' } } },
  { value: '__fixed_transaction_type:BUY__', labelKey: 'portfolioImport.directions.allBuys', write: { fixedValues: { transactionType: 'BUY' } } },
  { value: '__fixed_transaction_type:SELL__', labelKey: 'portfolioImport.directions.allSales', write: { fixedValues: { transactionType: 'SELL' } } },
]

/** The currencies the API takes for a whole file: those with a European Central Bank rate. */
const CURRENCIES = ['EUR', 'USD', 'JPY', 'GBP', 'AUD', 'CAD', 'CHF', 'SEK', 'NOK', 'BRL', 'DKK', 'CNY', 'CZK', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'KRW', 'MXN', 'MYR', 'NZD', 'PHP', 'PLN', 'RON', 'SGD', 'THB', 'TRY', 'ZAR'] as const
export const IMPORT_CURRENCY_CHOICES = CURRENCIES.map((currency) => ({ currency, value: `__fixed_currency:${currency}__` }))

export function importDirectionChoices(choices: PortfolioImportColumnChoices) {
  return DIRECTIONS.filter(({ column }) => !column || choices[column])
}

/** The choices a mapping starts from, in the order the API reads a file: a fixed value, then a column, then a sign. */
export function importColumnChoices(mapping?: PortfolioImportColumnMappingWrite): PortfolioImportColumnChoices {
  if (!mapping) return {}
  const { columnMapping, derivedValues, fixedValues } = mapping
  const direction = importDirectionChoices(columnMapping).find(({ write }) => fixedValues?.transactionType
    ? write.fixedValues?.transactionType === fixedValues.transactionType
    : !columnMapping.transactionType && derivedValues?.transactionType !== undefined && write.derivedValues?.transactionType === derivedValues.transactionType)
  const currency = IMPORT_CURRENCY_CHOICES.find((choice) => choice.currency === fixedValues?.currency)
  return {
    ...columnMapping,
    ...(direction ? { transactionType: direction.value } : {}),
    ...(currency ? { currency: currency.value } : {}),
  }
}

/** The choices after one field changes; an empty value unmaps it, and with it a direction read from its sign. */
export function chooseImportColumn(choices: PortfolioImportColumnChoices, field: PortfolioImportColumnField, value: string): PortfolioImportColumnChoices {
  const next = { ...choices, [field]: value || undefined }
  const direction = DIRECTIONS.find((choice) => choice.value === next.transactionType)
  return direction?.column && !next[direction.column] ? { ...next, transactionType: undefined } : next
}

/** The choices as the API takes them: a fixed or derived value never goes beside a column for the same field. */
export function importColumnsWrite(choices: PortfolioImportColumnChoices): PortfolioImportColumnsWrite {
  const direction = DIRECTIONS.find(({ value }) => value === choices.transactionType)
  const currency = IMPORT_CURRENCY_CHOICES.find(({ value }) => value === choices.currency)?.currency
  const columnMapping = { ...choices }
  if (direction) delete columnMapping.transactionType
  if (currency) delete columnMapping.currency
  const fixedValues = { ...(currency ? { currency } : {}), ...direction?.write.fixedValues }
  return {
    columnMapping,
    ...(direction?.write.derivedValues ? { derivedValues: direction.write.derivedValues } : {}),
    ...(Object.keys(fixedValues).length ? { fixedValues } : {}),
  }
}

/** Whether the file can be read: every required field has a source, and no column serves two fields. */
export function isImportColumnsComplete(choices: PortfolioImportColumnChoices): boolean {
  const sources = Object.values(choices).filter(Boolean)
  return Boolean(choices.transactionDate && choices.quantity && choices.currency && choices.transactionType
    && (choices.unitPrice || choices.totalAmount) && (choices.isin || choices.ticker || choices.assetName))
    && new Set(sources).size === sources.length
}

export function isOnlyImportDirectionMissing(choices: PortfolioImportColumnChoices): boolean {
  return !choices.transactionType && isImportColumnsComplete({ ...choices, transactionType: '__fixed_transaction_type:BUY__' })
}
