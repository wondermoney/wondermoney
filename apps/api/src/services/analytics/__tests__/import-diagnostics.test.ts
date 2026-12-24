import { DriverException } from '@mikro-orm/core';
import { csv } from '@wondermoney/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { CsvLimitError, CsvObjectSizeError, parseCsvRows, SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import { PdfStatementError } from '@service/transaction-import/pdf-statement/pdf-statement-reader';
import { StatementUnreadableError } from '@service/transaction-import/statement-import-adapter';
import { BadRequestError } from '@utils/errors';
import logger from '@utils/logger';

import { databaseRefusalSentence, importReadFailureReason, importRowFailureClass, logImportReadFailure, summarizeImportFailures } from '../import-diagnostics';

/*
 * Why an import failed, as a fixed class worked out from the error's type and code. What the error
 * says (it can quote the file, a row or a database value) never comes out.
 */
const databaseError = (code: string) => Object.assign(new DriverException(new Error('duplicate key value: Key (description)=(PRIVATE) already exists')), { code });

describe('why a file could not be read', () => {
  it.each([
    ['too many columns', new CsvLimitError('m', 'columns'), 'too_many_columns'],
    ['too many rows', new CsvLimitError('m', 'rows'), 'too_many_rows'],
    ['a field too long', new CsvLimitError('m'), 'size_limit'],
    ['a file too large', new CsvObjectSizeError(1), 'size_limit'],
    ['another kind of spreadsheet', new csv.UnsupportedSpreadsheetError(), 'unsupported_file'],
    ['no spreadsheet reader free', new SpreadsheetBusyError(), 'rate_limited'],
    ['columns nobody could find', new StatementUnreadableError('columns_not_found'), 'columns_not_found'],
    ['an unreadable statement with no cause', new StatementUnreadableError('unreadable'), 'unreadable'],
    ['an unreadable statement, for its cause', new StatementUnreadableError('unreadable', { cause: new CsvLimitError('m', 'columns') }), 'too_many_columns'],
    ['a PDF with too many pages', new PdfStatementError('too_many_pages'), 'too_many_pages'],
    ['a PDF with no lines', new PdfStatementError('no_rows'), 'empty_file'],
    ['a page the model could not read', new PdfStatementError('extraction_failed', { cause: new Error('PRIVATE') }), 'extraction_failed'],
    ['a storage error', Object.assign(new Error('PRIVATE'), { $metadata: {} }), 'storage'],
    ['a database error', databaseError('57014'), 'server_error'],
    ['anything else', new Error('PRIVATE'), 'unknown'],
    ['not an error', undefined, 'unknown'],
  ] as const)('classes %s', (_, error, reason) => {
    expect(importReadFailureReason(error)).toBe(reason);
  });

  it('classes the limits the CSV reader itself applies', () => {
    const thrownBy = (read: () => unknown) => {
      try {
        return void read();
      } catch (error) {
        return error;
      }
    };
    expect(importReadFailureReason(thrownBy(() => parseCsvRows('a,b,c\n1,2,3', { maxColumns: 2 })))).toBe('too_many_columns');
    expect(importReadFailureReason(thrownBy(() => parseCsvRows('a\n1\n2\n3', { maxRows: 1 })))).toBe('too_many_rows');
  });

  it('ends on an error that is its own cause', () => {
    const error = new Error('loop');
    error.cause = error;
    expect(importReadFailureReason(error)).toBe('unknown');
  });
});

describe('why a row was refused', () => {
  it.each([
    ['a constraint', databaseError('23505'), 'constraint'],
    ['a value the column does not take', databaseError('22001'), 'invalid_value'],
    ['another database error', databaseError('40001'), 'database'],
    ['a sale of more than is held', new BadRequestError('Sell quantity exceeds available holdings for this portfolio'), 'exceeds_holdings'],
    ['an unknown currency', new Error('Currency not found: PRIVATE'), 'invalid_currency'],
    ['a stored sentence', 'Unreadable amount', 'invalid_amount'],
    ['a trade on a day still to come', 'Date cannot be in the future', 'invalid_date'],
    ['a stored field error', 'settlementCurrency: Too small', 'invalid_currency'],
    ['a stored sentence of another field', 'privateField: secret', 'unknown'],
    ['a missing asset, before other missing values', 'Missing financial asset', 'missing_asset'],
    ['another missing value', 'Missing required field: x', 'missing_value'],
    ['anything else', new Error('PRIVATE'), 'unknown'],
    ['no reason kept', undefined, 'unknown'],
  ] as const)('classes %s', (_, error, expected) => {
    expect(importRowFailureClass(error)).toBe(expected);
  });

  it.each(['23505', '22001', '40001'])('classes the sentence kept for a database refusal (%s) as the refusal itself', (code) => {
    const sentence = databaseRefusalSentence(databaseError(code));
    expect(sentence).not.toContain('PRIVATE');
    expect(importRowFailureClass(sentence)).toBe(importRowFailureClass(databaseError(code)));
  });

  it('classes a row check by the field it refused', () => {
    const { error } = z.object({ settlementAmount: z.number() }).safeParse({ settlementAmount: 'PRIVATE' });
    expect(importRowFailureClass(error)).toBe('invalid_amount');
  });
});

describe('the summary of the rows refused', () => {
  it('gives the commonest class and a range', () => {
    expect(summarizeImportFailures(['invalid_amount', 'invalid_date', 'invalid_amount'])).toEqual({ failed_rows: '2_9', failure_class: 'invalid_amount' });
  });

  it('gives the same class on a tie whatever the order, and a known one before unknown', () => {
    expect(summarizeImportFailures(['invalid_amount', 'invalid_date']).failure_class).toBe(summarizeImportFailures(['invalid_date', 'invalid_amount']).failure_class);
    expect(summarizeImportFailures(['unknown', 'database']).failure_class).toBe('database');
  });

  it('gives why the import stopped over why its rows were refused', () => {
    expect(summarizeImportFailures(['invalid_date'], { stoppedFor: 'account_access' })).toEqual({ failed_rows: '1', failure_class: 'account_access' });
  });
});

describe('the log of a file that could not be read', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('carries the class and nothing the error says', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    logImportReadFailure({ error: new StatementUnreadableError('unreadable', { cause: databaseError('23505') }), format: 'statement', kind: 'transactions' });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ failureClass: 'server_error', format: 'statement' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE');
  });

  it('never throws', () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => { throw new Error('log is gone'); });
    expect(() => { logImportReadFailure({ format: 'ofx', kind: 'transactions', reason: 'unreadable' }); }).not.toThrow();
  });
});
