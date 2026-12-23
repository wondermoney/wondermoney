import { amountLayoutOf, canImportPreview, isStatementMappingComplete, setStatementAmountLayout, setStatementColumn } from './statement-mapping'
import type { StatementColumns, StatementMapping } from './transaction-import-contract'

const mapping = (columns: StatementColumns): StatementMapping => ({ columns, dateFormat: 'DMY', decimalSeparator: ',', headerRowIndex: 0, invertAmounts: false })

describe('isStatementMappingComplete', () => {
  it.each<[StatementColumns, boolean]>([
    [{ date: 0, description: 1, amount: 2 }, true],
    [{ date: 0, description: 1, debit: 2 }, true],
    [{ date: 0, description: 1, credit: 3 }, true],
    [{ date: 0, description: 1 }, false],
    [{ date: 0, amount: 2 }, false],
    [{ description: 1, amount: 2 }, false],
  ])('%j is complete: %s', (columns, complete) => {
    expect(isStatementMappingComplete(mapping(columns))).toBe(complete)
  })
})

describe('canImportPreview', () => {
  it('needs rows, and the columns unless the bank\'s own parser read the file', () => {
    expect(canImportPreview({ source: 'bank', totalRows: 3 }, undefined)).toBe(true)
    expect(canImportPreview({ source: 'columns', totalRows: 3 }, mapping({ date: 0, description: 1, amount: 2 }))).toBe(true)
    expect(canImportPreview({ source: 'person', totalRows: 0 }, mapping({ date: 0, description: 1, amount: 2 }))).toBe(false)
    expect(canImportPreview({ source: 'none', totalRows: 0 }, mapping({}))).toBe(false)
    expect(canImportPreview({ source: 'person', totalRows: 3 }, mapping({ date: 0, description: 1 }))).toBe(false)
  })
})

describe('setStatementColumn', () => {
  it('takes the column from the field that had it', () => {
    expect(setStatementColumn(mapping({ date: 0, description: 1, amount: 2 }), 'description', 2).columns).toEqual({ date: 0, description: 2 })
  })

  it('moves a field to another column, and clears it', () => {
    expect(setStatementColumn(mapping({ date: 0, debit: 2 }), 'date', 4).columns).toEqual({ date: 4, debit: 2 })
    expect(setStatementColumn(mapping({ date: 0, debit: 2 }), 'debit', null).columns).toEqual({ date: 0 })
  })
})

describe('setStatementAmountLayout', () => {
  it('keeps the chosen column when the layout changes, both ways', () => {
    const one = mapping({ date: 0, description: 1, amount: 2, direction: 3 })
    const two = setStatementAmountLayout(one, 'two')
    expect(two.columns).toEqual({ date: 0, description: 1, debit: 2 })
    expect(amountLayoutOf(two)).toBe('two')
    expect(setStatementAmountLayout(two, 'one').columns).toEqual({ date: 0, description: 1, amount: 2 })
  })
})
