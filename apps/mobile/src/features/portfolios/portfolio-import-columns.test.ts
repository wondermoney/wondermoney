import { chooseImportColumn, confirmedImportSources, importColumnChoices, importColumnsWrite, importDirectionChoices, isImportColumnsComplete, type PortfolioImportColumnChoices } from './portfolio-import-columns'
import { portfolioImportColumnMappingWriteSchema } from './portfolio-import-contract'

const columnMapping = { currency: 'Money', quantity: 'Units', ticker: 'Paper', totalAmount: 'Amount', transactionDate: 'Day' }
const choices: PortfolioImportColumnChoices = columnMapping
const directionOf = (key: string) => importDirectionChoices({ quantity: 'Units', totalAmount: 'Amount' }).find((choice) => choice.labelKey.endsWith(key))!.value

describe('portfolio import column choices', () => {
  it.each([
    ['quantitySign', { derivedValues: { transactionType: 'quantitySign' } }],
    ['totalAmountSign', { derivedValues: { transactionType: 'totalAmountSign' } }],
    ['allBuys', { fixedValues: { transactionType: 'BUY' } }],
    ['allSales', { fixedValues: { transactionType: 'SELL' } }],
  ])('sends the %s choice in place of a transaction type column, and reads it back', (key, sent) => {
    const chosen = chooseImportColumn(choices, 'transactionType', directionOf(key))
    const write = importColumnsWrite(chosen)

    expect(isImportColumnsComplete(chosen)).toBe(true)
    expect(write).toEqual({ columnMapping, ...sent })
    expect(portfolioImportColumnMappingWriteSchema.parse(write)).toEqual(write)
    expect(importColumnChoices(write)).toEqual(chosen)
  })

  it('sends one fixed currency in place of a currency column, beside the direction', () => {
    const { currency: _, ...rest } = columnMapping
    const chosen = importColumnChoices({ columnMapping: rest, fixedValues: { currency: 'USD', transactionType: 'SELL' } })

    expect(isImportColumnsComplete(chosen)).toBe(true)
    expect(importColumnsWrite(chosen)).toEqual({ columnMapping: rest, fixedValues: { currency: 'USD', transactionType: 'SELL' } })
  })

  it('replaces a rule with a column and a column with a rule', () => {
    const byTotal = chooseImportColumn(choices, 'transactionType', directionOf('totalAmountSign'))
    const byColumn = chooseImportColumn(byTotal, 'transactionType', 'Side')

    expect(importColumnsWrite(byColumn)).toEqual({ columnMapping: { ...columnMapping, transactionType: 'Side' } })
    expect(importColumnsWrite(chooseImportColumn(byColumn, 'transactionType', directionOf('quantitySign')))).toEqual({ columnMapping, derivedValues: { transactionType: 'quantitySign' } })
  })

  it('offers a sign only while its column is mapped, and clears it with the column', () => {
    const byTotal = chooseImportColumn(choices, 'transactionType', directionOf('totalAmountSign'))
    const unmapped = chooseImportColumn(byTotal, 'totalAmount', '')

    expect(unmapped.transactionType).toBeUndefined()
    expect(isImportColumnsComplete({ ...unmapped, unitPrice: 'Cost' })).toBe(false)
    expect(importDirectionChoices(unmapped).map((choice) => choice.labelKey)).toEqual(['portfolioImport.directions.quantitySign', 'portfolioImport.directions.allBuys', 'portfolioImport.directions.allSales'])
    // Another column for the total keeps the choice, and so does unmapping a column it does not read.
    expect(chooseImportColumn(byTotal, 'totalAmount', 'Net').transactionType).toBe(byTotal.transactionType)
    expect(chooseImportColumn(byTotal, 'currency', '').transactionType).toBe(byTotal.transactionType)
  })

  it('leaves out a suggested rule it cannot offer', () => {
    const { totalAmount: _, ...rest } = columnMapping

    expect(importColumnChoices({ columnMapping: rest, derivedValues: { transactionType: 'totalAmountSign' } })).toEqual(rest)
    expect(importColumnChoices({ columnMapping, derivedValues: { transactionType: 'something_new' }, fixedValues: { currency: 'NET' } })).toEqual(columnMapping)
  })

  it('starts from the source the API would read first when a suggestion names several', () => {
    const suggested = { columnMapping: { ...columnMapping, transactionType: 'Side' }, derivedValues: { transactionType: 'quantitySign' } }

    expect(importColumnChoices(suggested).transactionType).toBe('Side')
    expect(importColumnChoices({ ...suggested, fixedValues: { transactionType: 'BUY' } }).transactionType).toBe(directionOf('allBuys'))
  })

  it('does not take a sign rule nobody chose for a choice', () => {
    expect(importColumnChoices({ columnMapping, transformations: { quantitySignIndicatesDirection: true } })).toEqual(columnMapping)
  })

  it.each([
    ['all sales and one currency', { columnMapping, fixedValues: { currency: 'USD', transactionType: 'SELL' } }, { currency: 'USD', direction: { labelKey: 'portfolioImport.directions.allSales' } }],
    ['a column, before a sign', { columnMapping: { ...columnMapping, transactionType: 'Side' }, derivedValues: { transactionType: 'quantitySign' } }, { direction: { column: 'Side' } }],
    ['two signs an earlier release kept', { columnMapping, derivedValues: { transactionType: 'totalAmountSign' }, transformations: { quantitySignIndicatesDirection: true } }, {}],
    ['the chosen sign', { columnMapping, derivedValues: { transactionType: 'totalAmountSign' } }, { direction: { labelKey: 'portfolioImport.directions.totalAmountSign' } }],
    ['a suggested sign nobody replaced', { columnMapping, derivedValues: {}, transformations: { negativeAmountMeansBuy: true } }, { direction: { labelKey: 'portfolioImport.directions.totalAmountSign' } }],
    ['a rule this app does not know', { columnMapping, confirmedAt: '2027-01-01', derivedValues: { transactionType: 'something_new' }, fixedValues: { currency: 7 } }, {}],
    ['no mapping', undefined, {}],
  ])('names what a confirmed mapping settles for every row: %s', (_, confirmed, sources) => {
    expect(confirmedImportSources(confirmed)).toEqual(sources)
  })

  it('never uses one column for two fields', () => {
    expect(isImportColumnsComplete({ ...choices, transactionType: 'Side' })).toBe(true)
    expect(isImportColumnsComplete({ ...choices, transactionType: 'Units' })).toBe(false)
  })
})
