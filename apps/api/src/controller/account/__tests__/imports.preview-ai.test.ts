import type { Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  detectStatement: vi.fn(),
  findOne: vi.fn(),
  getLimitedCsvObjectBuffer: vi.fn(),
  toStatementPreview: vi.fn(),
  validateCsvObjectKey: vi.fn(),
}));

vi.mock('../../../app.js', () => ({ DI: { em: { findOne: mocks.findOne } } }));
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
});
