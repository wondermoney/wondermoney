import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestStatementMapping } = vi.hoisted(() => ({ requestStatementMapping: vi.fn() }));
vi.mock('@service/account/account-statement-mapping-openai', () => ({ requestStatementMapping }));
// The two readers, watched: the bank's own parser reads through the spreadsheet reader, and the
// fallback reads the file by its columns.
vi.mock('@service/account/csv-upload-boundary.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@service/account/csv-upload-boundary.service')>();
  return { ...actual, parseSpreadsheetRows: vi.fn(actual.parseSpreadsheetRows) };
});
vi.mock('@service/account/account-statement-reader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@service/account/account-statement-reader')>();
  return { ...actual, readStatementGrid: vi.fn(actual.readStatementGrid) };
});

import { handWrittenXlsx, STATEMENT_CELLS } from '@app/__tests__/__helpers__/xlsx-fixtures';
import { detectStatement, toStatementPreview } from '@service/account/account-statement-detection.service';
import { readStatementGrid } from '@service/account/account-statement-reader';
import { parseSpreadsheetRows } from '@service/account/csv-upload-boundary.service';

// Two number columns no name or value tells apart (the second is not a running balance): only the
// model, or the person, can map them.
const UNNAMED = Buffer.from('k1;k2;k3;k4\n2026-01-02;Groceries;-12,40;55,00\n2026-01-03;Salary;2000,00;71,00\n');
const NAMED = Buffer.from('Date;Description;Amount\n2026-01-02;Groceries;-12,40\n');

describe('working out how to read a statement', () => {
  beforeEach(() => {
    requestStatementMapping.mockReset();
    vi.mocked(parseSpreadsheetRows).mockClear();
    vi.mocked(readStatementGrid).mockClear();
  });

  it('refuses a spreadsheet past the row limit for an account at a bank with its own parser, without reading it again by its columns', async () => {
    await expect(detectStatement({ bankName: 'bpi', buffer: handWrittenXlsx({ cells: STATEMENT_CELLS, dimension: 'A1:XFD1048576' }) })).rejects.toThrow('CSV exceeds max row count of 10000');

    expect(parseSpreadsheetRows).toHaveBeenCalledTimes(1);
    expect(readStatementGrid).not.toHaveBeenCalled();
  });

  it('reads a text file for an account at a bank with its own parser by its columns, never as a spreadsheet', async () => {
    const detection = await detectStatement({ bankName: 'bpi', buffer: NAMED });

    expect(detection.source).toBe('columns');
    expect(parseSpreadsheetRows).not.toHaveBeenCalled();
  });

  it('counts a dated last row with no readable amount as unreadable in the preview', async () => {
    const buffer = Buffer.from('Date;Description;Amount\n2026-01-02;A;-1,40\n2026-01-03;B;-2,40\n2026-01-04;C;-3,40\n2026-01-05;D;-4,40\n2026-01-06;E;n/a\n;Total;\n');

    expect(toStatementPreview(await detectStatement({ buffer }), 'EUR')).toMatchObject({ invalidRows: 1, source: 'columns', totalRows: 4 });
  });

  it('maps by column names without spending a model call', async () => {
    const spend = vi.fn().mockResolvedValue(true);

    const detection = await detectStatement({ buffer: NAMED, model: { allowed: true, spend } });

    expect(detection.source).toBe('columns');
    expect(spend).not.toHaveBeenCalled();
  });

  it('asks the model when the names do not settle it, spending one call of the allowance', async () => {
    requestStatementMapping.mockResolvedValue({ columns: { amount: 2, date: 0, description: 1 }, headerRowIndex: 0, spendingIsPositive: false });
    const spend = vi.fn().mockResolvedValue(true);

    const detection = await detectStatement({ buffer: UNNAMED, model: { allowed: true, spend } });

    expect(detection.source).toBe('model');
    expect(detection.applied?.rows.map((row) => row.amount)).toEqual([-12.4, 2000]);
    expect(spend).toHaveBeenCalledTimes(1);
  });

  it('leaves the columns to the person when the allowance is used up', async () => {
    const detection = await detectStatement({ buffer: UNNAMED, model: { allowed: true, spend: vi.fn().mockResolvedValue(false) } });

    expect(toStatementPreview(detection, 'EUR')).toMatchObject({ aiNotUsedReason: 'ai_allowance_exhausted', source: 'none' });
    expect(requestStatementMapping).not.toHaveBeenCalled();
  });

  it('keeps saying the dates could be either order once the person set the columns, until a date settles it', async () => {
    const read = async (dates: string[], dateFormat: 'DMY' | 'MDY') => {
      const buffer = Buffer.from(['Date;Description;Amount', ...dates.map((date) => `${date};Shop;-1,00`)].join('\n'));
      const mapping = { columns: { amount: 2, date: 0, description: 1 }, dateFormat, decimalSeparator: ',' as const, headerRowIndex: 0, invertAmounts: false };
      return toStatementPreview(await detectStatement({ buffer, mapping }), 'EUR');
    };

    expect(await read(['03/04/2026', '05/06/2026'], 'DMY')).toMatchObject({ ambiguousDateFormat: true, firstDate: '2026-04-03', source: 'person' });
    expect(await read(['03/04/2026', '05/06/2026'], 'MDY')).toMatchObject({ ambiguousDateFormat: true, firstDate: '2026-03-04', mapping: { dateFormat: 'MDY' } });
    expect(await read(['03/04/2026', '25/06/2026'], 'DMY')).toMatchObject({ ambiguousDateFormat: false });
  });

  it('leaves the columns to the person when the account may not use AI', async () => {
    const spend = vi.fn().mockResolvedValue(true);

    const detection = await detectStatement({ buffer: UNNAMED, model: { allowed: false, spend } });

    expect(detection.source).toBe('none');
    expect(detection.aiNotUsedReason).toBeUndefined();
    expect(spend).not.toHaveBeenCalled();
  });

  it('says a verified email is needed only when the model would have been asked', async () => {
    const model = { allowed: false, notUsedReason: 'email_verification_required' as const, spend: vi.fn() };

    const unnamed = toStatementPreview(await detectStatement({ buffer: UNNAMED, model }), 'EUR');
    const named = toStatementPreview(await detectStatement({ buffer: NAMED, model }), 'EUR');

    expect(unnamed).toMatchObject({ aiNotUsedReason: 'email_verification_required', source: 'none' });
    expect(named).toMatchObject({ source: 'columns' });
    expect(named.aiNotUsedReason).toBeUndefined();
    expect(model.spend).not.toHaveBeenCalled();
  });

  it('gives no reason when the model was asked and its answer could not be used', async () => {
    requestStatementMapping.mockRejectedValue(new Error('provider down'));

    const detection = await detectStatement({ buffer: UNNAMED, model: { allowed: true, spend: vi.fn().mockResolvedValue(true) } });

    expect(detection.source).toBe('none');
    expect(detection.aiNotUsedReason).toBeUndefined();
  });

  it('corrects a model answer that the values contradict, keeping its choice of amount over balance', async () => {
    // Date and description swapped, no header row, and the amount offered twice: the values settle all three.
    requestStatementMapping.mockResolvedValue({ columns: { amount: 2, balance: 3, date: 1, debit: 2, description: 0 }, headerRowIndex: -1, spendingIsPositive: false });

    const detection = await detectStatement({ buffer: UNNAMED, model: { allowed: true, spend: vi.fn().mockResolvedValue(true) } });

    expect(detection.source).toBe('model');
    expect(detection.mapping?.columns).toEqual({ amount: 2, balance: 3, date: 0, description: 1 });
    expect(detection.applied?.rows.map((row) => [row.description, row.amount])).toEqual([['Groceries', -12.4], ['Salary', 2000]]);
  });

  it('finds the amount beside the balance the model named, when it put the amount on the wrong column', async () => {
    requestStatementMapping.mockResolvedValue({ columns: { amount: 1, balance: 3, description: 2, reference: 0 }, headerRowIndex: -1, spendingIsPositive: false });

    const detection = await detectStatement({ buffer: UNNAMED, model: { allowed: true, spend: vi.fn().mockResolvedValue(true) } });

    expect(detection.mapping?.columns).toMatchObject({ amount: 2, balance: 3, date: 0, description: 1 });
  });

  it('reads a lone money-in column that holds both signs as the signed amount', async () => {
    requestStatementMapping.mockResolvedValue({ columns: { credit: 2, date: 0, description: 1 }, headerRowIndex: 0, spendingIsPositive: false });

    const detection = await detectStatement({ buffer: UNNAMED, model: { allowed: true, spend: vi.fn().mockResolvedValue(true) } });

    expect(detection.applied?.rows.map((row) => row.amount)).toEqual([-12.4, 2000]);
  });

  it.each([
    ['is no debit or credit marker', ['Card', 'Transfer', 'Card', 'Card'], [-10, -50, -500, -5]],
    ['is one', ['D', 'D', 'C', 'D'], [-10, -50, 500, -5]],
  ])('signs an unsigned column named for both debit and credit by the marker column the model named only when it %s', async (_case, [a, b, c, d], expected) => {
    // Four short descriptions look like a marker column, so the names leave the description to the model.
    requestStatementMapping.mockResolvedValue({ columns: { date: 0, debit: 2, description: 1, direction: 3 }, headerRowIndex: 0, spendingIsPositive: false });
    const buffer = Buffer.from(`k1;k2;Debit/Credit;k4\n2026-01-02;Shop;10,00;${a}\n2026-01-03;Rent;50,00;${b}\n2026-01-04;Pay;500,00;${c}\n2026-01-05;Shop;5,00;${d}\n`);

    const detection = await detectStatement({ buffer, model: { allowed: true, spend: vi.fn().mockResolvedValue(true) } });

    expect(detection.source).toBe('model');
    expect(detection.applied?.rows.map((row) => row.amount)).toEqual(expected);
  });

  it('turns the sign round for a single amount column, never for money out and money in columns', async () => {
    const model = { allowed: true, spend: vi.fn().mockResolvedValue(true) };
    const split = Buffer.from('k1;k2;k3;k4\n2026-01-02;Groceries;50,00;\n2026-01-03;Salary;;2000,00\n2026-01-04;Rent;700,00;\n');

    requestStatementMapping.mockResolvedValue({ columns: { credit: 3, date: 0, debit: 2, description: 1 }, headerRowIndex: 0, spendingIsPositive: true });
    const twoColumns = await detectStatement({ buffer: split, model });
    requestStatementMapping.mockResolvedValue({ columns: { amount: 2, date: 0, description: 1 }, headerRowIndex: 0, spendingIsPositive: true });
    const oneColumn = await detectStatement({ buffer: UNNAMED, model });

    expect(twoColumns.source).toBe('model');
    expect(twoColumns.mapping).toMatchObject({ columns: { credit: 3, debit: 2 }, invertAmounts: false });
    expect(twoColumns.applied?.rows.map((row) => row.amount)).toEqual([-50, 2000, -700]);
    expect(oneColumn.applied?.rows.map((row) => row.amount)).toEqual([12.4, -2000]);
  });

  it('does not trust a model answer that reads none of the rows', async () => {
    requestStatementMapping.mockResolvedValue({ columns: { amount: 1, date: null, description: 0 }, headerRowIndex: 0, spendingIsPositive: false });
    const unreadable = Buffer.from('k1;k2;k3;k4\nmonday;Groceries;-12,40;987,60\ntuesday;Salary;2000,00;2987,60\n');

    const detection = await detectStatement({ buffer: unreadable, model: { allowed: true, spend: vi.fn().mockResolvedValue(true) } });

    expect(detection.source).toBe('none');
  });
});

describe('bank CSV previews', () => {
  it.each([
    ['UTF-8', ';', (text: string) => Buffer.from(text)],
    ['UTF-16LE', '\t', (text: string) => Buffer.from(text, 'utf16le')],
    ['UTF-16BE', '|', (text: string) => Buffer.from(text, 'utf16le').swap16()],
  ] as const)('reads a marked %s export with a preamble, quoted separator and decimal comma', async (_, separator, encode) => {
    const buffer = encode(['\uFEFFExtract', ['Data movimento', 'Descrição', 'Montante', 'Saldo'].join(separator), ['25/04/2026', `"Café${separator} chá"`, '-12,45', '987,55'].join(separator)].join('\r\n'));
    const spend = vi.fn();
    const preview = toStatementPreview(await detectStatement({ buffer, model: { allowed: true, spend } }), 'EUR');
    expect(preview).toMatchObject({
      mapping: { columns: { amount: 2, date: 0, description: 1 }, decimalSeparator: ',', headerRowIndex: 1 },
      sample: [{ amount: -12.45, date: '2026-04-25', description: separator === '\t' ? 'Café chá' : `Café${separator} chá` }],
      source: 'columns',
    });
    expect(spend).not.toHaveBeenCalled();
  });

  it('distinguishes an Italian transaction amount from an unrelated numeric column and the balance', async () => {
    const buffer = Buffer.from('Data operazione,Causale,Importo,Saldo,Codice\n2026-04-25,Spesa,-12.45,987.55,1234');
    expect(toStatementPreview(await detectStatement({ buffer }), 'EUR')).toMatchObject({ sample: [{ amount: -12.45, description: 'Spesa' }], source: 'columns' });
  });

  it('leaves competing amounts for the person, even with AI enabled, then previews their choice', async () => {
    const buffer = Buffer.from('Date;Description;Amount;Amount\n03/04/2026;Shop;8.00;-12.45');
    const spend = vi.fn();
    const preview = toStatementPreview(await detectStatement({ buffer, model: { allowed: true, spend } }), 'EUR');
    expect(preview.source).toBe('none');
    expect(preview.mapping?.columns).toEqual({ date: 0, description: 1 });
    expect(preview.headers).toEqual(['Date', 'Description', 'Amount (3)', 'Amount (4)']);
    expect(preview.sample).toEqual([]);
    expect(spend).not.toHaveBeenCalled();
    if (!preview.mapping) throw new Error('Expected editable columns');
    const mapping = { ...preview.mapping, columns: { amount: 3, date: 0, description: 1 }, dateFormat: 'MDY' as const };
    expect(toStatementPreview(await detectStatement({ buffer, mapping }), 'EUR')).toMatchObject({ sample: [{ amount: -12.45, date: '2026-03-04' }] });
  });

  it('does not pick the first of two unnamed date columns', async () => {
    const buffer = Buffer.from('A;B;Description;Amount\n03/04/2026;04/04/2026;Shop;-8.00');
    const preview = toStatementPreview(await detectStatement({ buffer }), 'EUR');
    expect(preview.source).toBe('none');
    expect(preview.mapping?.columns).toEqual({ amount: 3, description: 2 });
  });

  it('flags amounts whose value depends on the number format, including after correction', async () => {
    const buffer = Buffer.from('Date;Description;Amount\n03/04/2026;Shop;-1.234');
    const preview = toStatementPreview(await detectStatement({ buffer, language: 'PT' }), 'EUR');
    expect(preview).toMatchObject({ ambiguousDateFormat: true, ambiguousDecimalSeparator: true, sample: [{ amount: -1234 }] });
    if (!preview.mapping) throw new Error('Expected editable columns');
    const mapping = { ...preview.mapping, columns: { amount: 2, date: 0, description: 1 }, decimalSeparator: '.' as const };
    expect(toStatementPreview(await detectStatement({ buffer, mapping }), 'EUR')).toMatchObject({ ambiguousDecimalSeparator: true, sample: [{ amount: -1.234 }] });
    for (const extra of ['0.375', '11.00']) {
      const settled = Buffer.concat([buffer, Buffer.from(`\n25/04/2026;Shop;${extra}`)]);
      expect(toStatementPreview(await detectStatement({ buffer: settled, language: 'PT' }), 'EUR')).toMatchObject({ ambiguousDecimalSeparator: false, sample: [{ amount: -1.234 }, { amount: Number(extra) }] });
    }
  });

  it.each([
    [Buffer.from('%PDF-1.7\n'), 'import_file_unsupported'],
    [Buffer.from('no columns'), 'import_file_columns_not_found'],
    [Buffer.from('Date;Description;Amount\n'), 'import_file_columns_not_found'],
    [Buffer.from([0xff, 0xfe, 65]), 'import_file_unreadable'],
    [Buffer.from([0xef, 0xbb, 0xbf, 0xff]), 'import_file_unreadable'],
    [Buffer.from('\uFEFFdate,amount,merchant,internalTransactionId,transactionTypeKey,description\n2026-03-04,8,Shop,9,1,Food', 'utf16le'), 'import_file_unsupported'],
  ] as const)('stops an unusable file before matching (%#)', async (buffer, code) => {
    const spend = vi.fn();
    const preview = async () => toStatementPreview(await detectStatement({ buffer, model: { allowed: true, spend } }), 'EUR');
    await expect(preview()).rejects.toMatchObject({ code });
    expect(spend).not.toHaveBeenCalled();
  });
});
