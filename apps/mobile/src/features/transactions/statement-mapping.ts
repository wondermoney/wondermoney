import type { StatementColumnField, StatementColumns, StatementMapping, StatementPreviewDto } from './transaction-import-contract'

/*
 * The column step's rules, web's (`statement-mapping.ts` and `StatementPreview.tsx`): which
 * columns an import needs, how a choice in one picker changes the others, and what stays of the
 * person's choices when the file is matched again.
 */

/** Whether a mapping names every column the import needs. */
export function isStatementMappingComplete(mapping: StatementMapping | undefined): mapping is StatementMapping {
  if (!mapping) return false
  const { amount, credit, date, debit, description } = mapping.columns
  return date !== undefined && description !== undefined && (amount !== undefined || debit !== undefined || credit !== undefined)
}

/**
 * Whether the file, read as previewed, can go on to the review: it has something to import, or it is
 * the WonderMoney CSV template, which has no columns to correct here, so the review says why its
 * rows could not be read.
 */
export function canImportPreview(preview: Pick<StatementPreviewDto, 'format' | 'invalidRows' | 'source' | 'totalRows'>, mapping: StatementMapping | undefined): boolean {
  if (preview.format === 'generic-csv') return preview.totalRows + preview.invalidRows > 0
  return preview.totalRows > 0 && (preview.source === 'bank' || isStatementMappingComplete(mapping))
}

/** Whether two mappings read a file the same way. */
export function sameStatementMapping(one: StatementMapping | undefined, other: StatementMapping | undefined): boolean {
  if (!one || !other) return one === other
  const fields = Object.keys({ ...one.columns, ...other.columns }) as StatementColumnField[]
  return fields.every((field) => one.columns[field] === other.columns[field])
    && one.dateFormat === other.dateFormat && one.decimalSeparator === other.decimalSeparator
    && one.headerRowIndex === other.headerRowIndex && one.invertAmounts === other.invertAmounts
}

/** `column: null` clears the field. A column holds one field: picking it takes it from wherever it was. */
export function setStatementColumn(mapping: StatementMapping, field: StatementColumnField, column: number | null): StatementMapping {
  const columns: StatementColumns = Object.fromEntries(Object.entries(mapping.columns).filter(([other, index]) => other !== field && index !== column))
  if (column !== null) columns[field] = column
  return { ...mapping, columns }
}

/** `one`: a signed amount in one column. `two`: money out and money in, each in its own. */
export type StatementAmountLayout = 'one' | 'two'

export function amountLayoutOf(mapping: StatementMapping): StatementAmountLayout {
  const { amount, credit, debit } = mapping.columns
  return amount === undefined && (debit !== undefined || credit !== undefined) ? 'two' : 'one'
}

/** The amount columns under another layout, keeping the column already chosen. */
export function setStatementAmountLayout(mapping: StatementMapping, layout: StatementAmountLayout): StatementMapping {
  const { amount, credit, debit, direction, ...rest } = mapping.columns
  const next: StatementColumns = layout === 'two'
    ? { ...rest, debit: debit ?? amount, credit }
    : { ...rest, amount: amount ?? debit ?? credit, direction }
  const columns: StatementColumns = Object.fromEntries(Object.entries(next).filter(([, index]) => index !== undefined))
  return { ...mapping, columns }
}

const AMOUNT_FIELDS = ['amount', 'debit', 'credit', 'direction'] as const satisfies readonly StatementColumnField[]

/**
 * A mapping matched while the person was picking columns, with what they changed since `initial`
 * kept (web's `keepPickedColumns`). A column they picked is taken from whichever field the match
 * gave it to. Returns `matched` itself when there is nothing to change.
 *
 * The amount columns and the sign go together: once the person picked other amount columns than
 * the match, its `invertAmounts` and `direction` say nothing about them, so theirs stand. The date
 * and number formats belong to the file, and the match has read its rows with them, so those stay
 * the match's unless the person changed them.
 *
 * Money out and money in columns already say the sign, so a match's `invertAmounts` is dropped for
 * them; an API from before it did that itself would import a purchase as money in.
 */
export function keepPickedColumns(initial: StatementMapping, current: StatementMapping, match: StatementMapping): StatementMapping {
  const matched = match.invertAmounts && amountLayoutOf(match) === 'two' ? { ...match, invertAmounts: false } : match
  const picked: StatementColumns = {}
  for (const field of Object.keys(current.columns) as StatementColumnField[]) {
    const column = current.columns[field]
    if (column !== undefined && column !== initial.columns[field]) picked[field] = column
  }
  const formats: Partial<StatementMapping> = {
    ...(current.dateFormat !== initial.dateFormat ? { dateFormat: current.dateFormat } : {}),
    ...(current.decimalSeparator !== initial.decimalSeparator ? { decimalSeparator: current.decimalSeparator } : {}),
    ...(current.invertAmounts !== initial.invertAmounts ? { invertAmounts: current.invertAmounts } : {}),
  }
  const pickedColumns = Object.values(picked)
  if (pickedColumns.length === 0 && Object.keys(formats).length === 0) return matched

  const columns: StatementColumns = { ...matched.columns }
  for (const field of Object.keys(columns) as StatementColumnField[]) {
    const column = columns[field]
    if (field in picked || (column !== undefined && pickedColumns.includes(column))) delete columns[field]
  }
  if (picked.amount !== undefined && picked.amount !== matched.columns.amount) {
    delete columns.debit
    delete columns.credit
    columns.direction = current.columns.direction
  } else if (picked.debit !== undefined || picked.credit !== undefined) {
    delete columns.amount
    delete columns.direction
    columns.debit = current.columns.debit ?? columns.debit
    columns.credit = current.columns.credit ?? columns.credit
  }
  const merged: StatementColumns = Object.fromEntries(Object.entries({ ...columns, ...picked }).filter(([, column]) => column !== undefined))
  const ownAmounts = AMOUNT_FIELDS.some((field) => merged[field] !== matched.columns[field])
  return { ...matched, ...(ownAmounts ? { invertAmounts: current.invertAmounts } : {}), ...formats, columns: merged }
}
