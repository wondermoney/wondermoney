import { describe, expect, it } from 'vitest';

import { fillSpreadsheetQueue, handWrittenXlsx, STATEMENT_CELLS } from '@app/__tests__/__helpers__/xlsx-fixtures';
import { SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import { statementImportAdapter, StatementUnreadableError } from '@service/transaction-import/statement-import-adapter';

describe('the statement import adapter', () => {
  it('passes on a busy spreadsheet reader, so the import is tried again rather than failed as unreadable', async () => {
    const queue = fillSpreadsheetQueue();

    await expect(statementImportAdapter.parse(handWrittenXlsx({ cells: STATEMENT_CELLS }), { accountCurrency: 'EUR' })).rejects.toBeInstanceOf(SpreadsheetBusyError);
    await queue;
  }, 60_000);

  it('fails a file past the limits as unreadable', async () => {
    await expect(statementImportAdapter.parse(handWrittenXlsx({ cells: STATEMENT_CELLS, dimension: 'A1:XFD1048576' }), { accountCurrency: 'EUR' })).rejects.toBeInstanceOf(StatementUnreadableError);
  });

  it.each([
    ['CSV', Buffer.from('Date;Description;Amount\n2026-01-03;Coffee;-3.50\n2026-01-04;Malformed;1,234,56\n')],
    ['XLSX', handWrittenXlsx({ cells: { ...STATEMENT_CELLS, A2: '2026-01-03', A3: '2026-01-04', B3: 'Malformed', C2: -3.50, C3: '1,234,56' } })],
    ['CSV with a dated last row that states no amount', Buffer.from('Date;Description;Amount\n2026-01-03;Coffee;-3.50\n2026-01-04;Pending;n/a\n')],
  ])('passes unreadable %s amounts to import review beside valid transactions', async (_format, statement) => {
    const parsed = await statementImportAdapter.parse(statement, {
      accountCurrency: 'EUR',
      mapping: { columns: { amount: 2, date: 0, description: 1 }, dateFormat: 'YMD', decimalSeparator: '.', headerRowIndex: 0, invertAmounts: false },
    });

    expect(parsed.rows).toEqual([
      expect.objectContaining({ normalized: expect.objectContaining({ amount: -3.50, currency: 'EUR' }), sourceRow: 2 }),
      { error: 'Unreadable amount', raw: {}, sourceRow: 3 },
    ]);
  });
});
