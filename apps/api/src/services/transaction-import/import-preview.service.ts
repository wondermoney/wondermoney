import type { EntityManager } from '@mikro-orm/postgresql';
import { transactionImport } from '@wondermoney/shared';

import { detectStatement, type DetectStatementInput, type StatementDetection, type StatementPreview, toStatementPreview } from '@service/account/account-statement-detection.service';

import { genericCsvOptions } from './generic-csv-options';

export type ImportFilePreview = StatementPreview & {
  /** The format the import reads the file with (`detectImportFormat`), whatever its name said. */
  format: transactionImport.ImportFormat;
};

/**
 * How an uploaded file reads before it is staged, through the reader the import will use:
 *
 *   statement     its columns, found or as the person set them (`detectStatement`)
 *   generic-csv   the older WonderMoney CSV template: its own adapter, with the instance's type
 *                 codes, which decide each amount's sign. Its columns are fixed, so there is no
 *                 `mapping`, and one sent for it is ignored, as the import ignores it
 *   any other     no columns to settle, so nothing is read here: the review shows its rows
 */
export async function previewImportFile(em: EntityManager, input: DetectStatementInput & { accountCurrency: string }): Promise<ImportFilePreview> {
  const { accountCurrency, ...statement } = input;
  const bytes = new Uint8Array(input.buffer);
  const format = transactionImport.detectImportFormat(bytes);
  if (format === 'statement') return { ...toStatementPreview(await detectStatement(statement), accountCurrency), format };
  if (format === 'generic-csv') return { ...toStatementPreview(await readTemplate(em, bytes, accountCurrency), accountCurrency), format };
  return { ambiguousDateFormat: false, format, headers: [], invalidRows: 0, sample: [], source: 'none', totalRows: 0 };
}

/** The template's rows as its adapter reads them. `bank`: read by the format's own parser, which needs no columns. */
async function readTemplate(em: EntityManager, bytes: Uint8Array, accountCurrency: string): Promise<StatementDetection> {
  const { rows } = await transactionImport.genericCsvImportAdapter.parse(bytes, { accountCurrency, ...(await genericCsvOptions(em)) });
  return {
    ambiguousDateFormat: false,
    applied: {
      invalid: rows.flatMap((row) => (row.normalized ? [] : [{ reason: row.error ?? '', row: row.sourceRow }])),
      rows: rows.flatMap(({ normalized, sourceRow }) => (normalized ? [{ amount: normalized.amount, currency: normalized.currency, date: new Date(normalized.date), description: normalized.merchant || normalized.description, internalTransactionId: normalized.externalId, sourceRow }] : [])),
    },
    headers: [],
    source: 'bank',
  };
}
