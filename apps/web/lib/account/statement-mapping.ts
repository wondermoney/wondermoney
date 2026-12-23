import type {
  StatementColumns,
  StatementMapping,
} from "@/lib/api/account/usePreviewAccountCsvImport";

/** Whether a mapping names every column the import needs. */
export const isStatementMappingComplete = (
  mapping: StatementMapping | undefined,
): mapping is StatementMapping =>
  mapping !== undefined &&
  mapping.columns.date !== undefined &&
  mapping.columns.description !== undefined &&
  (mapping.columns.amount !== undefined ||
    mapping.columns.debit !== undefined ||
    mapping.columns.credit !== undefined);

const AMOUNT_FIELDS = ["amount", "debit", "credit", "direction"] as const;

/**
 * A mapping matched while the person was picking columns, with what they
 * changed since `initial` kept. A column they picked is taken from whichever
 * field the match gave it to, and an amount they picked decides whether amounts
 * are in one column or two. Returns `matched` itself when they changed nothing.
 */
export function keepPickedColumns(
  initial: StatementMapping,
  current: StatementMapping,
  matched: StatementMapping,
): StatementMapping {
  const picked: StatementColumns = {};
  for (const field of Object.keys(
    current.columns,
  ) as (keyof StatementColumns)[]) {
    const column = current.columns[field];
    if (column !== undefined && column !== initial.columns[field])
      picked[field] = column;
  }
  const formats: Partial<StatementMapping> = {
    ...(current.dateFormat !== initial.dateFormat && {
      dateFormat: current.dateFormat,
    }),
    ...(current.decimalSeparator !== initial.decimalSeparator && {
      decimalSeparator: current.decimalSeparator,
    }),
    ...(current.invertAmounts !== initial.invertAmounts && {
      invertAmounts: current.invertAmounts,
    }),
  };
  const pickedColumns = Object.values(picked);
  if (pickedColumns.length === 0 && Object.keys(formats).length === 0)
    return matched;

  const columns = { ...matched.columns };
  if (picked.amount !== undefined) {
    for (const field of AMOUNT_FIELDS) delete columns[field];
  } else if (picked.debit !== undefined || picked.credit !== undefined) {
    delete columns.amount;
    delete columns.direction;
  }
  for (const field of Object.keys(columns) as (keyof StatementColumns)[]) {
    if (pickedColumns.includes(columns[field])) delete columns[field];
  }
  return { ...matched, ...formats, columns: { ...columns, ...picked } };
}
