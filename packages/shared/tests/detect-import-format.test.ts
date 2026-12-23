import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { detectImportFormat } from '../lib/import/detect-format';

const bytes = (text: string) => new TextEncoder().encode(text);
const fixture = (folder: string) => {
  const directory = join(__dirname, 'fixtures', folder);
  return new Uint8Array(readFileSync(join(directory, readdirSync(directory)[0]!)));
};

const CSV = bytes('Date;Description;Amount\n2026-01-02;Shop;-1,00\n');
const TEMPLATE = bytes('date,amount,merchant,internalTransactionId,transactionTypeKey\n2026-01-02,1,Shop,a,3\n');

describe('the format that reads a file', () => {
  it.each(['ofx', 'qif', 'camt053', 'ynab', 'actual'] as const)('is %s by its content, when it was taken for a statement', (format) => {
    expect(detectImportFormat(fixture(format))).toBe(format);
  });

  it('is the content\'s when the file was named for another format', () => {
    expect(detectImportFormat(fixture('ofx'), 'camt053')).toBe('ofx');
    expect(detectImportFormat(fixture('ofx'), 'qif')).toBe('ofx');
    expect(detectImportFormat(fixture('qif'), 'ofx')).toBe('qif');
  });

  it('is the older template, by columns no bank export has', () => {
    expect(detectImportFormat(TEMPLATE)).toBe('generic-csv');
  });

  it('stays what the client took it for when nothing recognises it', () => {
    expect(detectImportFormat(CSV)).toBe('statement');
    expect(detectImportFormat(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe('statement');
    expect(detectImportFormat(CSV, 'ofx')).toBe('ofx');
  });
});
