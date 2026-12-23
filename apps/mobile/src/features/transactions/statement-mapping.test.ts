import { amountLayoutOf, canImportPreview, isStatementMappingComplete, keepPickedColumns, setStatementAmountLayout, setStatementColumn } from './statement-mapping'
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
    expect(canImportPreview({ source: 'bank', invalidRows: 1, totalRows: 3 }, undefined)).toBe(true)
    expect(canImportPreview({ source: 'columns', invalidRows: 1, totalRows: 3 }, mapping({ date: 0, description: 1, amount: 2 }))).toBe(true)
    expect(canImportPreview({ source: 'person', invalidRows: 1, totalRows: 0 }, mapping({ date: 0, description: 1, amount: 2 }))).toBe(false)
    expect(canImportPreview({ source: 'none', invalidRows: 1, totalRows: 0 }, mapping({}))).toBe(false)
    expect(canImportPreview({ source: 'person', invalidRows: 1, totalRows: 3 }, mapping({ date: 0, description: 1 }))).toBe(false)
  })

  it('lets the WonderMoney template go on to the review when none of its rows could be read, but not when it has none', () => {
    const template = { format: 'generic-csv', source: 'bank', totalRows: 0 } as const
    expect(canImportPreview({ ...template, invalidRows: 1 }, undefined)).toBe(true)
    expect(canImportPreview({ ...template, invalidRows: 0 }, undefined)).toBe(false)
    expect(canImportPreview({ ...template, format: 'statement', invalidRows: 1 }, undefined)).toBe(false)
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

/** Web's cases (`statement-mapping.test.ts`): the same picks must import with the same signs. */
describe('keepPickedColumns', () => {
  const initial: StatementMapping = { columns: { date: 0 }, dateFormat: 'DMY', decimalSeparator: '.', headerRowIndex: 0, invertAmounts: false }
  const matched: StatementMapping = { columns: { amount: 2, balance: 4, date: 0, description: 1 }, dateFormat: 'YMD', decimalSeparator: ',', headerRowIndex: 3, invertAmounts: true }
  const directed: StatementMapping = { ...matched, columns: { amount: 2, date: 0, description: 1, direction: 3 } }

  it('takes the match as it stands when nothing was picked', () => {
    expect(keepPickedColumns(initial, initial, matched)).toBe(matched)
  })

  it.each<[string, { from?: StatementColumns; picks: StatementColumns; match?: StatementMapping; columns: StatementColumns; invertAmounts: boolean }]>([
    ['a picked column is taken from the field the match gave it to', { picks: { date: 0, description: 4 }, columns: { amount: 2, date: 0, description: 4 }, invertAmounts: true }],
    ['money out and money in replace a matched amount, and its sign', { picks: { credit: 3, date: 0, debit: 2 }, columns: { balance: 4, credit: 3, date: 0, debit: 2, description: 1 }, invertAmounts: false }],
    ['an amount replaces matched money out and money in, and their sign', { picks: { amount: 5, date: 0 }, match: { ...matched, columns: { credit: 3, date: 0, debit: 2, description: 1 } }, columns: { amount: 5, date: 0, description: 1 }, invertAmounts: false }],
    ['another amount drops the direction column the match read its own with', { picks: { amount: 5, date: 0 }, match: directed, columns: { amount: 5, date: 0, description: 1 }, invertAmounts: false }],
    ['another amount keeps the direction column found by name', { from: { amount: 2, date: 0, direction: 6 }, picks: { amount: 5, date: 0, direction: 6 }, match: directed, columns: { amount: 5, date: 0, description: 1, direction: 6 }, invertAmounts: false }],
    ['the amount the match also found keeps how the match signs it', { picks: { amount: 2, date: 0 }, match: directed, columns: directed.columns, invertAmounts: true }],
    ['picked money in keeps the money out found by name', { from: { date: 0, debit: 2 }, picks: { credit: 3, date: 0, debit: 2 }, match: { ...matched, columns: { amount: 5, date: 0, description: 1 } }, columns: { credit: 3, date: 0, debit: 2, description: 1 }, invertAmounts: false }],
  ])('%s', (_case, { from, picks, match = matched, columns, invertAmounts }) => {
    const start = { ...initial, columns: from ?? initial.columns }
    expect(keepPickedColumns(start, { ...start, columns: picks }, match)).toEqual({ ...match, columns, invertAmounts })
  })

  it('does not turn round the sign of matched money out and money in columns', () => {
    const split = { ...matched, columns: { credit: 3, date: 0, debit: 2, description: 1 } }
    expect(keepPickedColumns(initial, initial, split)).toEqual({ ...split, invertAmounts: false })
    expect(keepPickedColumns(initial, { ...initial, columns: { date: 0, description: 5 } }, split)).toMatchObject({ columns: { credit: 3, debit: 2, description: 5 }, invertAmounts: false })
  })

  it('keeps a date format or a sign the person changed', () => {
    expect(keepPickedColumns(initial, { ...initial, dateFormat: 'MDY', invertAmounts: true }, { ...matched, invertAmounts: false })).toEqual({ ...matched, dateFormat: 'MDY', invertAmounts: true })
  })
})
