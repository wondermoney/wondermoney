import { csv, importReasonFromReadCode } from '@wondermoney/shared';
import type { Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  detectStatement: vi.fn(),
  findOne: vi.fn(),
  getLimitedCsvObjectBuffer: vi.fn(),
  toStatementPreview: vi.fn(),
  validateCsvObjectKey: vi.fn(),
}));

vi.mock('../../../app.js', () => ({ DI: { em: { findOne: mocks.findOne, nativeUpdate: vi.fn() } } }));
vi.mock('@service/account/account-statement-detection.service', () => ({
  detectStatement: mocks.detectStatement,
  toStatementPreview: mocks.toStatementPreview,
}));
vi.mock('@service/account/csv-upload-boundary.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@service/account/csv-upload-boundary.service')>()),
  getLimitedCsvObjectBuffer: mocks.getLimitedCsvObjectBuffer,
  validateCsvObjectKey: mocks.validateCsvObjectKey,
}));
vi.mock('@validators/parser', () => ({ zParse: vi.fn((_schema: unknown, req: unknown) => Promise.resolve(req)) }));

import { CsvLimitError } from '@service/account/csv-upload-boundary.service';
import { ERROR_CODE } from '@utils/errors';
import logger from '@utils/logger';

import { previewAccountCsvImport } from '../imports';

const user = { appuserKey: 71 };

function request(preferences: Record<string, unknown>) {
  return {
    body: { key: 'account-41-upload.csv' },
    params: { accountId: '41' },
    tenant: { tenantKey: 113 },
    user: { ...user, preferences },
  } as unknown as Request;
}

/*
 * A person who hid AI still imports a statement: the preview reads the file with the column
 * names and values and leaves the mapping to them, exactly as it does once the daily allowance
 * is used up. No model call is made.
 */
describe('account CSV preview with AI hidden', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('AI_BASE_URL', 'http://localhost:11434/v1');
    vi.stubEnv('AI_MODEL', 'llama3.1');
    mocks.findOne.mockResolvedValue({ accountFinancialInstitutionKey: null, currencyKey: { code: 'EUR' } });
    mocks.validateCsvObjectKey.mockReturnValue(true);
    mocks.getLimitedCsvObjectBuffer.mockResolvedValue(Buffer.from('Date;Description;Amount\n2026-01-02;Shop;-1,00\n'));
    mocks.detectStatement.mockResolvedValue({ headers: [], invalidRows: 0, sample: [], source: 'none', totalRows: 0 });
    mocks.toStatementPreview.mockReturnValue({ source: 'none', totalRows: 0 });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('reads the file without a model call and still previews it', async () => {
    const json = vi.fn();

    await previewAccountCsvImport(request({ aiHidden: true }), { json } as unknown as Response, vi.fn());

    expect(mocks.detectStatement).toHaveBeenCalledWith(expect.objectContaining({ model: expect.objectContaining({ allowed: false }) }));
    expect(json).toHaveBeenCalledWith({ format: 'statement', source: 'none', totalRows: 0 });
  });

  it('allows the model again once the switch is off', async () => {
    const json = vi.fn();

    await previewAccountCsvImport(request({ aiHidden: false }), { json } as unknown as Response, vi.fn());

    expect(mocks.detectStatement).toHaveBeenCalledWith(expect.objectContaining({ model: expect.objectContaining({ allowed: true }) }));
    expect(json).toHaveBeenCalled();
  });

  it('does not let the model be asked on a server with no AI provider', async () => {
    vi.stubEnv('AI_BASE_URL', '');
    vi.stubEnv('AI_MODEL', '');
    const json = vi.fn();

    await previewAccountCsvImport(request({ aiHidden: false }), { json } as unknown as Response, vi.fn());

    expect(mocks.detectStatement).toHaveBeenCalledWith(expect.objectContaining({ model: expect.objectContaining({ allowed: false }) }));
    expect(json).toHaveBeenCalledWith({ format: 'statement', source: 'none', totalRows: 0 });
  });

  it('tells an unverified account why AI was not asked, but not one that hid AI', async () => {
    vi.stubEnv('AI_REQUIRES_VERIFIED_EMAIL', 'true');
    const unverified = (preferences: Record<string, unknown>) => ({ ...request(preferences), authUser: { user: { emailVerified: false } } }) as unknown as Request;
    const response = { json: vi.fn() } as unknown as Response;

    await previewAccountCsvImport(unverified({ aiHidden: false }), response, vi.fn());
    await previewAccountCsvImport(unverified({ aiHidden: true }), response, vi.fn());

    const [visible, hidden] = mocks.detectStatement.mock.calls.map(([input]) => (input as { model: { allowed: boolean; notUsedReason?: string } }).model);
    expect(visible).toMatchObject({ allowed: false, notUsedReason: 'email_verification_required' });
    expect(hidden).toMatchObject({ allowed: false });
    expect(hidden?.notUsedReason).toBeUndefined();
  });

  it('answers busy as a 429 to retry, not as an unreadable file', async () => {
    const { SpreadsheetBusyError } = await import('@service/account/csv-upload-boundary.service');
    mocks.detectStatement.mockRejectedValue(new SpreadsheetBusyError());
    const next = vi.fn();

    await previewAccountCsvImport(request({ aiHidden: false }), { json: vi.fn() } as unknown as Response, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ retryAfter: expect.any(Number), status: 429 }));
  });

  describe('a file it cannot read', () => {
    const preview = async () => {
      const next = vi.fn();
      const warn = vi.spyOn(logger, 'warn');
      await previewAccountCsvImport(request({ aiHidden: false }), { json: vi.fn() } as unknown as Response, next);
      const logged = warn.mock.calls.filter(([, message]) => message === 'Import file could not be read').map(([line]) => line);
      warn.mockRestore();
      return { error: next.mock.calls[0]?.[0] as { code: string; message: string; status: number }, logged };
    };

    it.each<[string, Error, string, string]>([
      ['too many rows', new CsvLimitError('CSV exceeds max row count of 10000', 'rows'), 'import_file_too_many_rows', 'too_many_rows'],
      ['too many columns', new CsvLimitError('CSV exceeds max column count of 100', 'columns'), 'import_file_too_many_columns', 'too_many_columns'],
      ['a format it does not read', new csv.UnsupportedSpreadsheetError(), 'import_file_unsupported', 'unsupported_file'],
      ['a broken CSV', Object.assign(new Error('Quote Not Closed: "PRIVATE SHOP"'), { code: 'CSV_QUOTE_NOT_CLOSED' }), 'import_file_unreadable', 'unreadable'],
      ['a cause it does not know', new Error('PRIVATE SHOP -12.50'), 'bad_request', 'unknown'],
    ])('answers %s as the same 400 with a code, and logs the class alone', async (_case, thrown, code, failureClass) => {
      mocks.detectStatement.mockRejectedValue(thrown);
      const { error, logged } = await preview();

      // The status and message older clients read stay as they were.
      expect(error).toMatchObject({ code, message: thrown.message, status: 400 });
      expect(logged).toEqual([{ correlationId: undefined, failureClass, format: 'statement', importSessionId: undefined, kind: 'transactions' }]);
    });

    it('says a file that cannot be fetched is unavailable, not unreadable', async () => {
      mocks.getLimitedCsvObjectBuffer.mockRejectedValue(new Error('NoSuchKey account-41-upload.csv'));
      const { error, logged } = await preview();

      expect(error).toMatchObject({ code: 'import_file_unavailable', status: 400 });
      expect(logged).toEqual([expect.objectContaining({ failureClass: 'storage' })]);
      expect(JSON.stringify(logged)).not.toContain('account-41');
    });

    it('uses only codes the clients can turn into a reason', () => {
      const codes = Object.values(ERROR_CODE).filter((code) => code.startsWith('import_file_'));
      expect(codes).toHaveLength(7);
      for (const code of codes) expect(importReasonFromReadCode(code)).toBeDefined();
    });
  });
});
