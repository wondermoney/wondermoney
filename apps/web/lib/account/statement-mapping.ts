import type {
  StatementColumns,
  StatementMapping,
  StatementPreview,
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

/**
 * Whether the file, read as previewed, can go on to the review: it has
 * something to import, or it is the WonderMoney CSV template, which has no
 * columns to correct here, so the review says why its rows could not be read.
 */
export const canImportPreview = (
  preview: Pick<
    StatementPreview,
    "format" | "invalidRows" | "source" | "totalRows"
  >,
  mapping: StatementMapping | undefined,
): boolean =>
  preview.format === "generic-csv"
    ? preview.totalRows + preview.invalidRows > 0
    : preview.totalRows > 0 &&
      (preview.source === "bank" || isStatementMappingComplete(mapping));

const AMOUNT_FIELDS = ["amount", "debit", "credit", "direction"] as const;

/**
 * A mapping matched while the person was picking columns, with what they
 * changed since `initial` kept. A column they picked is taken from whichever
 * field the match gave it to. Returns `matched` itself when they changed nothing.
 *
 * The amount columns and the sign go together: once the person picked other
 * amount columns than the match, its `invertAmounts` and `direction` say
 * nothing about them, so theirs stand. The date and number formats belong to
 * the file, and the match has read its rows with them, so those stay the
 * match's unless the person changed them.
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
  for (const field of Object.keys(columns) as (keyof StatementColumns)[]) {
    if (field in picked || pickedColumns.includes(columns[field]))
      delete columns[field];
  }
  if (picked.amount !== undefined && picked.amount !== matched.columns.amount) {
    delete columns.debit;
    delete columns.credit;
    columns.direction = current.columns.direction;
  } else if (picked.debit !== undefined || picked.credit !== undefined) {
    delete columns.amount;
    delete columns.direction;
    columns.debit = current.columns.debit ?? columns.debit;
    columns.credit = current.columns.credit ?? columns.credit;
  }
  const merged = { ...columns, ...picked };
  for (const field of Object.keys(merged) as (keyof StatementColumns)[]) {
    if (merged[field] === undefined) delete merged[field];
  }
  const ownAmounts = AMOUNT_FIELDS.some(
    (field) => merged[field] !== matched.columns[field],
  );
  return {
    ...matched,
    ...(ownAmounts && { invertAmounts: current.invertAmounts }),
    ...formats,
    columns: merged,
  };
}
