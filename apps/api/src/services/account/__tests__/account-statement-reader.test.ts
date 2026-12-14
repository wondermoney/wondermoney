import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { columnName, handWrittenXlsx, STATEMENT_CELLS } from '@app/__tests__/__helpers__/xlsx-fixtures';
import type { StatementMapping } from '@service/account/account-statement-mapping.schema';
import { applyStatementMapping, findHeaderRow, inferFormats, isMappingComplete, parseStatementAmount, parseStatementDate, readStatementGrid, suggestColumnsByName } from '@service/account/account-statement-reader';

async function readAndSuggest(text: string, encoding: BufferEncoding = 'utf8') {
  const grid = await readStatementGrid(Buffer.from(text, encoding));
  const headerRowIndex = findHeaderRow(grid);
  const columns = suggestColumnsByName(grid, headerRowIndex);
  if (!isMappingComplete(columns)) throw new Error(`incomplete mapping: ${JSON.stringify(columns)}`);
  const mapping: StatementMapping = { columns, headerRowIndex, invertAmounts: false, ...inferFormats(grid, headerRowIndex, columns) };
  return { grid, mapping, result: applyStatementMapping(grid, mapping) };
}

const summarize = (rows: { amount: number; date: Date; description: string }[]) => rows.map((row) => [row.date.toISOString().slice(0, 10), row.description, row.amount]);

describe('reading a bank statement export', () => {
  it('reads a semicolon export in Windows-1252 with a preamble and a footer', async () => {
    const text = [
      'Consultar saldos e movimentos à ordem',
      'Conta;PT50 0000 0000 0000',
      '',
      'Data mov.;Data valor;Descrição;Débito;Crédito;Saldo contabilístico',
      '02-01-2026;02-01-2026;COMPRA 1234 PINGO DOCE LISBOA;12,40;;1.987,60',
      '03-01-2026;03-01-2026;TRF DE ACME LDA;;2.150,00;4.137,60',
      '15-01-2026;15-01-2026;COMPRA 1234 PINGO DOCE LISBOA;12,40;;4.125,20',
      '',
      'Saldo final;;;;;4.125,20',
    ].join('\r\n');

    const { mapping, result } = await readAndSuggest(text, 'latin1');

    expect(mapping).toMatchObject({ dateFormat: 'DMY', decimalSeparator: ',', headerRowIndex: 3 });
    expect(summarize(result.rows)).toEqual([
      ['2026-01-02', 'COMPRA 1234 PINGO DOCE LISBOA', -12.4],
      ['2026-01-03', 'TRF DE ACME LDA', 2150],
      ['2026-01-15', 'COMPRA 1234 PINGO DOCE LISBOA', -12.4],
    ]);
    expect(result.invalid).toEqual([]);
  });

  it('pairs unnamed amount and balance columns in the person\'s number format when the values leave it open', async () => {
    const text = ['Quando;O quê;Coluna A;Coluna B', '01-02-2026;ABC LDA;500;1.000', '02-02-2026;PADARIA;500;1.500', '03-02-2026;RENDA;-300;1.200', '04-02-2026;LOJA;-200;1.000', '05-02-2026;SALARIO;700;1.700'].join('\r\n');
    const grid = await readStatementGrid(Buffer.from(text));
    const headerRowIndex = findHeaderRow(grid);

    expect(suggestColumnsByName(grid, headerRowIndex, 'PT')).toMatchObject({ amount: 2, balance: 3 });
  });

  it('reads a comma export with a signed amount, month-first dates and a currency column', async () => {
    const text = 'Date,Description,Amount,Currency,Balance\n01/31/2026,"Coffee, Inc.",-4.50,USD,"1,095.50"\n02/01/2026,Payroll,"2,000.00",USD,"3,095.50"\n';

    const { mapping, result } = await readAndSuggest(text);

    expect(mapping).toMatchObject({ dateFormat: 'MDY', decimalSeparator: '.' });
    expect(result.rows.map((row) => [row.date.toISOString().slice(0, 10), row.amount, row.currency])).toEqual([['2026-01-31', -4.5, 'USD'], ['2026-02-01', 2000, 'USD']]);
  });

  it('signs an unsigned amount from a debit/credit marker column', async () => {
    const text = 'Fecha;Concepto;Importe;D/H\n05/01/2026;Mercadona;23,10;D\n06/01/2026;Nomina;1500,00;C\n07/01/2026;Bizum;10,00;D\n08/01/2026;Recibo luz;40,00;D\n';

    const { result } = await readAndSuggest(text);

    expect(result.rows.map((row) => row.amount)).toEqual([-23.1, 1500, -10, -40]);
  });

  it('reports a row with a date but no readable amount, between transactions', async () => {
    const text = 'Date;Description;Amount\n2026-01-01;A;-1,00\n2026-01-02;B;n/a\n2026-01-03;C;-3,00\n';

    const { result } = await readAndSuggest(text);

    expect(result.rows).toHaveLength(2);
    expect(result.invalid).toEqual([{ reason: 'Unreadable amount', row: 3 }]);
  });

  it('flags malformed grouping while keeping the valid statement amounts', async () => {
    const text = 'Date;Description;Amount\n2026-01-01;A;-1,200.75\n2026-01-02;B;1,234,56\n2026-01-03;C;-3.00\n2026-01-04;D;0,50\n';

    const { result } = await readAndSuggest(text);

    expect(result.rows.map((row) => row.amount)).toEqual([-1200.75, -3]);
    expect(result.invalid).toEqual([{ reason: 'Unreadable amount', row: 3 }, { reason: 'Unreadable amount', row: 5 }]);
  });

  it('flags an unreadable debit even when the credit for that row is numeric', async () => {
    const grid = await readStatementGrid(Buffer.from('Date;Description;Debit;Credit\n2026-01-01;A;1.20;\n2026-01-02;B;n/a;0\n2026-01-03;C;—;3.00\n'));
    const result = applyStatementMapping(grid, {
      columns: { credit: 3, date: 0, debit: 2, description: 1 }, dateFormat: 'YMD', decimalSeparator: '.', headerRowIndex: 0, invertAmounts: false,
    });

    expect(result.rows.map((row) => row.amount)).toEqual([-1.2, 3]);
    expect(result.invalid).toEqual([{ reason: 'Unreadable amount', row: 3 }]);
  });

  it('gives the same line the same id on every import, and repeated lines different ones', async () => {
    const text = 'Data;Descrição;Montante\n01-02-2026;CAFE;-1,20\n01-02-2026;CAFE;-1,20\n';

    const first = await readAndSuggest(text);
    const second = await readAndSuggest(text);

    const ids = first.result.rows.map((row) => row.internalTransactionId);
    expect(new Set(ids).size).toBe(2);
    expect(second.result.rows.map((row) => row.internalTransactionId)).toEqual(ids);
  });

  it('reads amounts with the currency code written against the number', async () => {
    const { result } = await readAndSuggest('Concepto\tFecha\tImporte\tSaldo\nBIZUM ENVIADO\t03/09/2026\t-15,00EUR\t2.000,00EUR\nTRANSF RECIBIDA\t04/09/2026\t100,00EUR\t2.100,00EUR\n');

    expect(result.rows.map((row) => row.amount)).toEqual([-15, 100]);
  });

  it('does not take a payment reference that repeats month to month as the line id', async () => {
    const text = 'Booking Date,Partner Name,Payment Reference,Amount (EUR)\n2026-09-02,ACME GmbH,Salary,3200.00\n2026-10-02,ACME GmbH,Salary,3200.00\n';

    const { result } = await readAndSuggest(text);

    expect(result.rows.every((row) => row.internalTransactionId.startsWith('stmt:'))).toBe(true);
    expect(new Set(result.rows.map((row) => row.internalTransactionId)).size).toBe(2);
  });

  it('finds unnamed columns by their values when there is one column of numbers', async () => {
    const { result } = await readAndSuggest('x;y;z\n2026-09-01;Café;-1,20\n2026-09-02;Renda;-700,00\n');

    expect(summarize(result.rows)).toEqual([['2026-09-01', 'Café', -1.2], ['2026-09-02', 'Renda', -700]]);
  });

  it.each([
    ['in date order', 'x;y;z;w\n2026-09-01;Padaria;996,80;-3,20\n2026-09-02;Ginásio;961,80;-35,00\n2026-09-03;Reembolso;981,80;20,00\n'],
    ['newest first', 'x;y;z;w\n2026-09-03;Reembolso;981,80;20,00\n2026-09-02;Ginásio;961,80;-35,00\n2026-09-01;Padaria;996,80;-3,20\n'],
  ])('tells the amount from the running balance by how the balance moves, %s', async (_order, text) => {
    const { mapping, result } = await readAndSuggest(text);

    expect(mapping.columns).toMatchObject({ amount: 3, balance: 2 });
    expect(result.rows.map((row) => row.amount).sort()).toEqual([-3.2, -35, 20].sort());
  });

  it('flips the sign when the statement writes spending as positive', async () => {
    const grid = await readStatementGrid(Buffer.from('Date,Description,Amount\n2026-03-01,Card purchase,25.00\n2026-03-02,Payment received,-100.00\n'));
    const mapping: StatementMapping = { columns: { amount: 2, date: 0, description: 1 }, dateFormat: 'YMD', decimalSeparator: '.', headerRowIndex: 0, invertAmounts: true };

    expect(applyStatementMapping(grid, mapping).rows.map((row) => row.amount)).toEqual([-25, 100]);
  });
});

describe('reading a spreadsheet statement within the import limits', () => {
  const tooManyRows = 'CSV exceeds max row count of 10000';
  const tooManyColumns = 'CSV exceeds max column count of 100';

  it('reads a small xlsx statement', async () => {
    await expect(readStatementGrid(handWrittenXlsx({ cells: STATEMENT_CELLS, dimension: 'A1:C2' }))).resolves.toEqual([
      ['Date', 'Description', 'Amount'],
      ['02/01/2026', 'Coffee', -2.4],
    ]);
  });

  it('reads number cells by their value, never by the person\'s language, in a three-decimal currency', async () => {
    const file = handWrittenXlsx({ cells: { A1: 'Date', A2: '02/01/2026', A3: '03/01/2026', B1: 'Description', B2: 'Coffee', B3: 'Refund', C1: 'Amount', C2: -1.234, C3: 2.345 } });
    const grid = await readStatementGrid(file);
    const headerRowIndex = findHeaderRow(grid);
    const columns = suggestColumnsByName(grid, headerRowIndex, 'PT');
    if (!isMappingComplete(columns)) throw new Error(`incomplete mapping: ${JSON.stringify(columns)}`);
    const mapping: StatementMapping = { columns, headerRowIndex, invertAmounts: false, ...inferFormats(grid, headerRowIndex, columns, 'PT') };

    expect(applyStatementMapping(grid, mapping).rows.map((row) => row.amount)).toEqual([-1.234, 2.345]);
  });

  it('infers the separator from text amounts alongside numeric balances', async () => {
    // Amounts as text with a decimal comma, balances as number cells with three decimals.
    const file = handWrittenXlsx({ cells: { A1: 'Date', A2: '02/01/2026', A3: '03/01/2026', B1: 'Description', B2: 'Coffee', B3: 'Refund', C1: 'Amount', C2: '-12,50', C3: '20,00', D1: 'Balance', D2: 1.234, D3: 21.234 } });
    const grid = await readStatementGrid(file);
    const headerRowIndex = findHeaderRow(grid);
    const columns = suggestColumnsByName(grid, headerRowIndex, 'EN');
    if (!isMappingComplete(columns)) throw new Error(`incomplete mapping: ${JSON.stringify(columns)}`);
    const mapping: StatementMapping = { columns, headerRowIndex, invertAmounts: false, ...inferFormats(grid, headerRowIndex, columns, 'EN') };

    expect(applyStatementMapping(grid, mapping).rows.map((row) => row.amount)).toEqual([-12.5, 20]);
    expect(mapping.decimalSeparator).toBe(',');
  });

  it('reads three-decimal number cells by their value whatever text sits elsewhere in the sheet', async () => {
    // A title row in comma style above number-cell amounts that say nothing about the separator.
    const file = handWrittenXlsx({ cells: { A1: 'Saldo inicial', A2: 'Date', A3: '02/01/2026', A4: '03/01/2026', B1: '1.000,000', B2: 'Description', B3: 'Coffee', B4: 'Refund', C2: 'Amount', C3: -1.234, C4: 2.345 } });
    const grid = await readStatementGrid(file);
    const headerRowIndex = findHeaderRow(grid);
    const columns = suggestColumnsByName(grid, headerRowIndex, 'EN');
    if (!isMappingComplete(columns)) throw new Error(`incomplete mapping: ${JSON.stringify(columns)}`);
    const mapping: StatementMapping = { columns, headerRowIndex, invertAmounts: false, ...inferFormats(grid, headerRowIndex, columns, 'EN') };

    expect(applyStatementMapping(grid, mapping).rows.map((row) => row.amount)).toEqual([-1.234, 2.345]);
  });

  it('infers the separator from mapped text amounts below the header', async () => {
    const file = handWrittenXlsx({ cells: { A1: 'Total', A2: 'Date', A3: '02/01/2026', A4: '03/01/2026', B1: '1,234.56', B2: 'Description', B3: 'Coffee', B4: 'Refund', C2: 'Amount', C3: '-12,50', C4: '20,00', D2: 'Balance', D3: 1.234, D4: 21.234 } });
    const grid = await readStatementGrid(file);
    const headerRowIndex = findHeaderRow(grid);
    const columns = suggestColumnsByName(grid, headerRowIndex, 'EN');
    if (!isMappingComplete(columns)) throw new Error(`incomplete mapping: ${JSON.stringify(columns)}`);
    const mapping: StatementMapping = { columns, headerRowIndex, invertAmounts: false, ...inferFormats(grid, headerRowIndex, columns, 'EN') };

    expect(applyStatementMapping(grid, mapping).rows.map((row) => row.amount)).toEqual([-12.5, 20]);
  });

  it.each(['inferred', 'manual'])('reads mixed spreadsheet amounts with the %s decimal setting', async (mode) => {
    const file = handWrittenXlsx({
      cells: {
        A1: 'Total', A2: 'Date', A3: '2026-01-02', A4: '2026-01-03',
        B1: '1,234.56', B2: 'Description', B3: 'Coffee', B4: 'Refund',
        C2: 'Amount', C3: '-12,50', C4: 1.234,
      },
    });
    const grid = await readStatementGrid(file);
    const headerRowIndex = findHeaderRow(grid);
    const columns = suggestColumnsByName(grid, headerRowIndex, 'EN');
    if (!isMappingComplete(columns)) throw new Error(`incomplete mapping: ${JSON.stringify(columns)}`);
    const mapping: StatementMapping = { columns, headerRowIndex, invertAmounts: false, ...inferFormats(grid, headerRowIndex, columns, 'EN') };
    if (mode === 'manual') mapping.decimalSeparator = ',';

    expect(applyStatementMapping(grid, mapping).rows.map((row) => row.amount)).toEqual([-12.5, 1.234]);
  });

  it('reads an HTML-table statement\'s amounts as the bank wrote them, with a decimal comma', async () => {
    const html = '<html><body><table><tr><td>Data mov.</td><td>Descrição</td><td>Montante</td><td>Saldo</td></tr><tr><td>15-01-2026</td><td>Cafe</td><td>-12,50</td><td>1.234,00</td></tr><tr><td>16-01-2026</td><td>Renda</td><td>-1.200,00</td><td>34,00</td></tr></table></body></html>';
    const grid = await readStatementGrid(Buffer.from(html));
    const headerRowIndex = findHeaderRow(grid);
    const columns = suggestColumnsByName(grid, headerRowIndex, 'PT');
    if (!isMappingComplete(columns)) throw new Error(`incomplete mapping: ${JSON.stringify(columns)}`);
    const mapping: StatementMapping = { columns, headerRowIndex, invertAmounts: false, ...inferFormats(grid, headerRowIndex, columns, 'PT') };

    expect(applyStatementMapping(grid, mapping).rows.map((row) => row.amount)).toEqual([-12.5, -1200]);
  });

  // A sheet's range, its repeated rows or its packed cells, not the file's size, decide what a
  // spreadsheet would build: a few hundred bytes can name millions of cells, and are refused first.
  it.each([
    ['declares the whole sheet', { cells: STATEMENT_CELLS, dimension: 'A1:XFD1048576' }, tooManyRows],
    ['declares 100,000 rows of 100 columns', { cells: STATEMENT_CELLS, dimension: 'A1:CV100000' }, tooManyRows],
    ['holds one cell far below the last row', { cells: { ...STATEMENT_CELLS, CV100000: 'x' } }, tooManyRows],
    ['holds one cell in the last column', { cells: { ...STATEMENT_CELLS, XFD1: 'x' } }, tooManyColumns],
    ['declares one cell but holds rows of 16,384', { cells: Object.fromEntries(Array.from({ length: 16_384 }, (_, column) => [`${columnName(column)}2`, 1])), dimension: 'A1:A1' }, tooManyColumns],
  ])('refuses a small xlsx that %s, as it refuses a CSV', async (_, file, message) => {
    await expect(readStatementGrid(handWrittenXlsx(file))).rejects.toThrow(message);
  });

  it('refuses a zip that is not an xlsx, such as an OpenDocument sheet', async () => {
    const ods = zipSync({ 'content.xml': strToU8('<office:document-content/>'), 'META-INF/manifest.xml': strToU8('<manifest/>'), mimetype: strToU8('application/vnd.oasis.opendocument.spreadsheet') });

    await expect(readStatementGrid(Buffer.from(ods))).rejects.toThrow('Unsupported spreadsheet format');
  });

  it('reads text as delimited text, never as a spreadsheet format the text might look like', async () => {
    const sylk = 'ID;PWXL\nC;Y1;X1000000000;K"x"\nE\n';

    await expect(readStatementGrid(Buffer.from(sylk))).resolves.toEqual([['ID', 'PWXL'], ['C', 'Y1', 'X1000000000', 'K"x"'], ['E']]);
    await expect(readStatementGrid(Buffer.from('<table ;>\n1,2,3\n'))).resolves.toEqual([['<table ;>'], ['1', '2', '3']]);
  });

  it('refuses a CSV past the row limit with the same error', async () => {
    const text = ['Date,Description,Amount', ...Array.from({ length: 10_000 }, () => '2026-01-02,Coffee,-2.40')].join('\n');

    await expect(readStatementGrid(Buffer.from(text))).rejects.toThrow(tooManyRows);
  });
});

describe('statement values', () => {
  it.each([
    ['1.234,56', ',', 1234.56],
    ['-1.234,56', ',', -1234.56],
    ['1 234,56 €', ',', 1234.56],
    ['12,50-', ',', -12.5],
    ['(12.50)', '.', -12.5],
    ['$1,234.56', '.', 1234.56],
    ['+3.00', '.', 3],
    ['EUR -7,99', ',', -7.99],
  ] as const)('reads %s with %s as the decimal separator', (value, separator, expected) => {
    expect(parseStatementAmount(value, separator)).toBe(expected);
  });

  it.each(['', 'abc', '1,2,3,4x', '--'])('rejects %j as an amount', (value) => {
    expect(parseStatementAmount(value, ',')).toBeUndefined();
  });

  it.each([['0,50', '.'], ['1,234,56', '.'], ['12.34', ','], ['12 34,56', ',']] as const)(
    'rejects %s under the selected %s convention', (value, separator) => {
      expect(parseStatementAmount(value, separator)).toBeUndefined();
    },
  );

  it.each([
    ['31/01/2026', 'DMY', '2026-01-31'],
    ['01/31/2026', 'MDY', '2026-01-31'],
    ['2026-01-31', 'DMY', '2026-01-31'],
    ['2026-01-31 14:02:11', 'DMY', '2026-01-31'],
    ['31.01.26', 'DMY', '2026-01-31'],
    ['20260131', 'DMY', '2026-01-31'],
  ] as const)('reads %s as %s', (value, format, expected) => {
    expect(parseStatementDate(value, format)?.toISOString().slice(0, 10)).toBe(expected);
  });

  it('rejects a day that does not exist', () => {
    expect(parseStatementDate('31/02/2026', 'DMY')).toBeUndefined();
  });
});
