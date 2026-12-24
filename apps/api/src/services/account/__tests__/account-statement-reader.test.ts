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

  describe('one column named for both debit and credit', () => {
    const read = async (text: string) => (await readAndSuggest(text)).result;
    const amounts = async (text: string) => {
      const result = await read(text);
      expect(result.invalid).toEqual([]);
      return result.rows.map((row) => row.amount);
    };
    const combined = (rows: string) => `Data;Descrição;Débito/Crédito;Saldo\n${rows}`;

    it.each(['Débito/Crédito', 'Debit/Credit', 'Cargo/Abono', 'Importe (cargo/abono)', 'Soll/Haben'])('reads "%s" as the signed amount', async (name) => {
      expect(await amounts(`Data;Descrição;${name};Saldo\n01/02/2026;Compra;-10,00;90,00\n15/02/2026;Salário;1.500,00;1.590,00\n16/02/2026;Renda;-500,00;1.090,00\n`)).toEqual([-10, 1500, -500]);
    });

    it.each([
      ['a card balance that grows with spending', '01/02/2026;Loja;-10,00;110,00\n02/02/2026;Loja;-20,00;130,00\n', [-10, -20]],
      ['debit words', '01/02/2026;Loja;10,00 DR;110,00\n02/02/2026;Loja;20,00 DR;130,00\n', [-10, -20]],
      ['brackets', '01/02/2026;Loja;(10,00);110,00\n02/02/2026;Loja;(20,00);130,00\n', [-10, -20]],
      ['a plus', '01/02/2026;Venda;+10,00;90,00\n02/02/2026;Juros;+20,00;70,00\n', [10, 20]],
      ['credit words', '01/02/2026;Venda;10,00 CR;90,00\n02/02/2026;Juros;20,00 CR;70,00\n', [10, 20]],
    ])('reads the sign the file states, whatever the balance does: %s', async (_case, rows, expected) => {
      expect(await amounts(combined(rows))).toEqual(expected);
    });

    it.each([
      ['there is no balance', 'Data;Descrição;Débito/Crédito\n01/02/2026;Compra;10,00\n15/02/2026;Renda;500,00\n', [-10, -500]],
      ['the balance is what a card owes', combined('01/02/2026;Loja;10,00;110,00\n02/02/2026;Loja;20,00;130,00\n03/02/2026;Loja;30,00;160,00\n'), [-10, -20, -30]],
      ['the balance is the one before each row, on one date', combined('01/02/2026;A;10,00;1000,00\n01/02/2026;B;20,00;990,00\n01/02/2026;C;30,00;970,00\n01/02/2026;D;40,00;940,00\n'), [-10, -20, -30, -40]],
      ['equal amounts go both ways', combined('01/02/2026;A;50,00;100,00\n02/02/2026;B;50,00;150,00\n03/02/2026;C;50,00;100,00\n04/02/2026;D;50,00;150,00\n'), [-50, -50, -50, -50]],
      ['the bank prints one balance a day', combined('01/02/2026;A;10,00;990,00\n02/02/2026;B;20,00;970,00\n03/02/2026;C;30,00;\n03/02/2026;D;40,00;900,00\n'), [-10, -20, -30, -40]],
      ['only a plus or a word says money in', combined('01/02/2026;A;10,00;5,00\n02/02/2026;B;+20,00;6,00\n03/02/2026;C;30,00 CR;7,00\n'), [-10, 20, 30]],
    ])('reads unsigned amounts as money out, as a debit column, when %s', async (_case, text, expected) => {
      expect(await amounts(text)).toEqual(expected);
    });

    it('signs its unsigned amounts from a marker column', async () => {
      expect(await amounts('Data;Descrição;Débito/Crédito;Tipo\n01/02/2026;Compra;10,00;D\n02/02/2026;Salário;1.500,00;C\n03/02/2026;Loja;5,00;D\n04/02/2026;Renda;500,00;D\n')).toEqual([-10, 1500, -5, -500]);
    });
  });

  it.each(['Debit', 'Credit'])('reads a lone "%s" column that holds both signs as the signed amount when the balance moves by them', async (name) => {
    const oldestFirst = ['2026-02-01,Shop,-10.00,990.00', '2026-02-02,Salary,1500.00,2490.00', '2026-02-03,Rent,-500.00,1990.00', '2026-02-04,Refund,5.00,1995.00', '2026-02-05,Shop,-20.00,1975.00'];
    for (const lines of [oldestFirst, [...oldestFirst].reverse()]) {
      const { mapping, result } = await readAndSuggest([`Date,Description,${name},Balance`, ...lines, ''].join('\n'));
      expect(mapping.columns).toMatchObject({ amount: 2, balance: 3 });
      expect(result.rows.map((row) => row.amount).sort((a, b) => a - b)).toEqual([-500, -20, -10, 5, 1500]);
    }
  });

  it('reads a lone debit column by its signs over the whole file, however far down the first unsigned amount is', async () => {
    let balance = 5000;
    const lines = Array.from({ length: 70 }, (_, i) => `2026-01-${String(1 + Math.floor(i / 3)).padStart(2, '0')},Shop ${i},-${10 + i}.00,${(balance -= 10 + i)}.00`);
    const { result } = await readAndSuggest(['Date,Description,Debit,Balance', ...lines, `2026-01-30,Salary,1500.00,${balance + 1500}.00`, ''].join('\n'));
    expect(result.rows.at(-1)?.amount).toBe(1500);
    expect(result.rows.slice(0, -1).every((row) => row.amount < 0)).toBe(true);
  });

  it('keeps the purchases of a card whose balance is what is owed as money out', async () => {
    const { mapping, result } = await readAndSuggest('Date,Description,Debit,Balance\n2026-01-01,Shop,10.00,110.00\n2026-01-02,Shop,20.00,130.00\n2026-01-03,Refund,-5.00,125.00\n2026-01-04,Shop,40.00,165.00\n');
    expect(mapping.columns).toMatchObject({ debit: 2 });
    expect(result.rows.filter((row) => row.description === 'Shop').map((row) => row.amount)).toEqual([-10, -20, -40]);
  });

  it.each([
    ['one reversal after equal fees', ['10.00,990.00', '10.00,980.00', '10.00,970.00', '-10.00,980.00']],
    ['as many reversals as fees', ['10.00,990.00', '10.00,980.00', '-10.00,990.00', '-10.00,1000.00']],
    ['a reversal between equal fees', ['10.00,990.00', '-10.00,1000.00', '10.00,990.00', '10.00,980.00', '10.00,970.00']],
  ])('keeps a lone debit column as money out with %s, oldest or newest first', async (_case, cells) => {
    const lines = cells.map((cell, i) => `2026-0${i + 1}-01,Fee,${cell}`);
    for (const ordered of [lines, [...lines].reverse()]) {
      const { mapping, result } = await readAndSuggest(['Date,Description,Debit,Balance', ...ordered, ''].join('\n'));
      expect(mapping.columns).toMatchObject({ debit: 2 });
      expect(result.rows.every((row) => row.amount === -10)).toBe(true);
    }
  });

  it('leaves unsigned amounts of a lone debit column as money out when no balance says the signs are the direction', async () => {
    const spending = await readAndSuggest('Date,Description,Debit,Balance\n2026-02-01,Shop,10.00,990.00\n2026-02-02,Rent,500.00,490.00\n2026-02-03,Refund,-5.00,495.00\n');
    const noBalance = await readAndSuggest('Date,Description,Debit\n2026-02-01,Shop,10.00\n2026-02-02,Rent,500.00\n2026-02-03,Shop,-5.00\n');
    for (const { mapping, result } of [spending, noBalance]) {
      expect(mapping.columns).toMatchObject({ debit: 2 });
      expect(result.rows.slice(0, 2).map((row) => row.amount)).toEqual([-10, -500]);
    }
  });

  it.each(['Debit', 'Credit'])('reads a lone "%s" column by the direction words beside its amounts, found by name or picked by the person', async (name) => {
    const { grid, mapping, result } = await readAndSuggest(`Date,Description,${name}\n2026-02-01,Shop,10.00 DR\n2026-02-02,Salary,1500.00 CR\n2026-02-03,Shop,5.00 DR\n`);
    const { date, description } = mapping.columns;
    const picked = applyStatementMapping(grid, { ...mapping, columns: { date, description, [name.toLowerCase()]: 2 } });

    expect(result.rows.map((row) => row.amount)).toEqual([-10, 1500, -5]);
    expect(picked.rows.map((row) => row.amount)).toEqual([-10, 1500, -5]);
  });

  it('lets a word overrule its debit or credit column when the other holds no money', async () => {
    const { mapping, result } = await readAndSuggest('Data;Descrição;Débito;Crédito\n01/02/2026;Estorno;5,00 CR;\n02/02/2026;Correção;;7,00 DR\n03/02/2026;Estorno;5,00 CR;0,00\n04/02/2026;Correção;0,00;7,00 DR\n05/02/2026;Loja;3,00 DR;\n06/02/2026;Venda;;4,00 CR\n07/02/2026;Loja;2,00;\n08/02/2026;Acerto;5,00 CR;7,00 DR\n');

    expect(mapping.columns).toMatchObject({ credit: 3, debit: 2 });
    expect(result.invalid).toEqual([]);
    expect(result.rows.map((row) => row.amount)).toEqual([5, -7, 5, -7, -3, 4, -2, 2]);
  });

  it('does not turn round a cell whose word states its direction when spending is written as positive', async () => {
    const { grid, mapping } = await readAndSuggest('Date,Description,Amount\n2026-02-01,Shop,10.00\n2026-02-02,Shop,25.00\n2026-02-03,Payment,300.00 CR\n2026-02-04,Fee,4.00 DR\n');

    expect(applyStatementMapping(grid, { ...mapping, invertAmounts: true }).rows.map((row) => row.amount)).toEqual([-10, -25, 300, -4]);
  });

  it('still reads separate debit and credit columns, and a lone unsigned debit column, as money out and in', async () => {
    const split = await readAndSuggest('Data;Descrição;Débito;Crédito;Saldo\n01/02/2026;Compra;10,00;;90,00\n02/02/2026;Salário;;1.500,00;1.590,00\n');
    const lone = await readAndSuggest('Date,Description,Debit,Balance\n2026-02-01,Shop,10.00,90.00\n2026-02-02,Rent,50.00,40.00\n');

    expect(split.mapping.columns).toMatchObject({ credit: 3, debit: 2 });
    expect(split.result.rows.map((row) => row.amount)).toEqual([-10, 1500]);
    expect(lone.mapping.columns).toMatchObject({ debit: 2 });
    expect(lone.result.rows.map((row) => row.amount)).toEqual([-10, -50]);
  });

  it.each([
    ['a U+2212 minus and apostrophe thousands', '\u22127,00', '-1\u2019234,56', [-7, -1234.56]],
    ['reais', 'R$ 10,00', '-R$ 1.234,56', [10, -1234.56]],
    ['zlotys', '10,00 zł', '-1 234,56 zł', [10, -1234.56]],
    ['kronor', '10,00 kr', '-1 234,56 kr', [10, -1234.56]],
    ['liras', '₺10,00', '-₺12,00', [10, -12]],
    ['CR and DR', '10,00 CR', '12,00 DR', [10, -12]],
    ['DEB and CRE', '10,00 DEB', '12,00 CRE', [-10, 12]],
    ['D and C against the number', '10,00D', '12,00C', [-10, 12]],
  ])('finds the amount column and reads every row written with %s', async (_format, first, second, expected) => {
    const { result } = await readAndSuggest(`Data;Descrição;Montante\n13/02/2026;Loja;${first}\n14/02/2026;Outra;${second}\n`);

    expect(result.invalid).toEqual([]);
    expect(result.rows.map((row) => row.amount)).toEqual(expected);
  });

  it('reports dated rows after the last transaction whose amount cannot be read, and passes over the totals', async () => {
    const { result } = await readAndSuggest('Data;Descrição;Montante\n13/02/2026;Loja;-1,00\n14/02/2026;Loja;-2,00\n15/02/2026;Loja;-3,00\n16/02/2026;Loja;-4,00\n16/02/2026;Loja;-5,00\n17/02/2026;Loja;~7,00 pts\n18/02/2026;Loja;1250 pontos\n;Total;-10,00 pontos\nEmitido em 18/02/2026;;\n');

    expect(result.rows).toHaveLength(5);
    expect(result.invalid).toEqual([{ reason: 'Unreadable amount', row: 7 }, { reason: 'Unreadable amount', row: 8 }]);
  });

  it.each(['n/a', '?', '12a', 'pendente'])('lists a dated last row whose amount is "%s"', async (amount) => {
    const { result } = await readAndSuggest(`Data;Descrição;Montante\n13/02/2026;Loja;-1,00\n14/02/2026;Loja;-2,00\n15/02/2026;Loja;-3,00\n16/02/2026;Loja;-4,00\n17/02/2026;Loja;${amount}\n`);

    expect(result.rows).toHaveLength(4);
    expect(result.invalid).toEqual([{ reason: 'Unreadable amount', row: 6 }]);
  });

  it('lists a dated last row with an unreadable debit or credit', async () => {
    const { result } = await readAndSuggest('Data;Descrição;Débito;Crédito\n13/02/2026;Loja;1,00;\n14/02/2026;Venda;;2,00\n15/02/2026;Loja;3,00;\n16/02/2026;Venda;;4,00\n17/02/2026;Loja;n/a;\n18/02/2026;Venda;;n/a\n');

    expect(result.rows).toHaveLength(4);
    expect(result.invalid.map(({ row }) => row)).toEqual([6, 7]);
  });

  it('passes over closing lines with no amount, dated or not, and undated ones whatever they hold', async () => {
    const { result } = await readAndSuggest('Data;Descrição;Montante;Saldo\n13/02/2026;Loja;-1,00;99,00\n14/02/2026;Loja;-2,00;97,00\n15/02/2026;Loja;-3,00;94,00\n16/02/2026;Loja;-4,00;90,00\n17/02/2026;Loja;-5,00;85,00\n28/02/2026;Saldo final;;85,00\n28/02/2026;Saldo disponível;-;85,00\n;Total;n/a;85,00\nEmitido em 28/02/2026;;ver condições;\n');

    expect(result.rows).toHaveLength(5);
    expect(result.invalid).toEqual([]);
  });

  it('keeps passing over an undated total that stands before a dated last row it lists', async () => {
    const { result } = await readAndSuggest('Data;Descrição;Montante\n13/02/2026;Loja;-1,00\n14/02/2026;Loja;-2,00\n15/02/2026;Loja;-3,00\n;Total;-6,00\n16/02/2026;Pendente;n/a\n');

    expect(result.rows).toHaveLength(3);
    expect(result.invalid).toEqual([{ reason: 'Unreadable amount', row: 6 }]);
  });

  it('gives a line the id it had before more amount formats were read', async () => {
    const { result } = await readAndSuggest('Data;Descrição;Montante\n01-02-2026;CAFE;-1,20 €\n01-02-2026;CAFE;-1,20 €\n02-02-2026;Renda;EUR 1.234,56-\n');
    const combined = await readAndSuggest('Data;Descrição;Débito/Crédito;Saldo\n01-02-2026;CAFE;-1,20;98,80\n02-02-2026;Salário;1.500,00;1.598,80\n');

    expect(result.rows.map((row) => row.internalTransactionId)).toEqual(['stmt:5gaoKEupIQzcbakb8rJFh-cyAG9WeZO5', 'stmt:4HVcCHywu9ObFAJLIKcRvPb5t3ODFL90', 'stmt:7eZUGi2J44ppoHfWX5ZI6beBnUgU2thY']);
    expect(combined.result.rows[0]?.internalTransactionId).toBe('stmt:5gaoKEupIQzcbakb8rJFh-cyAG9WeZO5');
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
    ['\u22127,00', ',', -7],
    ['CHF 1\u2019234.50', '.', 1234.5],
    ['US$ 10.00', '.', 10],
    ['10.00 C$', '.', 10],
    ['10,00 kr.', ',', 10],
    ['10,00 EUR DR', ',', -10],
    ['10,00 DR EUR', ',', -10],
    ['-10,00 CRE', ',', -10],
    ['(10,00) CR', ',', -10],
    ['10,00- CR', ',', -10],
    ['+10,00 DEB', ',', 10],
    ['(10,00) DR', ',', -10],
    ['DEB 10,00', ',', -10],
    ['CRE 10,00', ',', 10],
  ] as const)('reads %s with %s as the decimal separator', (value, separator, expected) => {
    expect(parseStatementAmount(value, separator)?.amount).toBe(expected);
  });

  it.each(['', 'abc', '1,2,3,4x', '--', 'DR', '10,00 XY', 'D1234'])('rejects %j as an amount', (value) => {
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
