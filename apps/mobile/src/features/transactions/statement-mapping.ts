import type { StatementColumnField, StatementColumns, StatementMapping, StatementPreviewDto } from './transaction-import-contract'

/*
 * The column step's rules, web's (`statement-mapping.ts` and `StatementPreview.tsx`): which
 * columns an import needs, and how a choice in one picker changes the others.
 */

/** Whether a mapping names every column the import needs. */
export function isStatementMappingComplete(mapping: StatementMapping | undefined): mapping is StatementMapping {
  if (!mapping) return false
  const { amount, credit, date, debit, description } = mapping.columns
  return date !== undefined && description !== undefined && (amount !== undefined || debit !== undefined || credit !== undefined)
}

/** Whether the file, read as previewed, has something to import. */
export function canImportPreview(preview: Pick<StatementPreviewDto, 'source' | 'totalRows'>, mapping: StatementMapping | undefined): boolean {
  return preview.totalRows > 0 && (preview.source === 'bank' || isStatementMappingComplete(mapping))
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
