import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  aiCapabilities: vi.fn(),
  completeJson: vi.fn(),
  convertPDFToImage: vi.fn(),
  createTransaction: vi.fn(),
  deleteObject: vi.fn(),
  findOne: vi.fn(),
  flush: vi.fn().mockResolvedValue(undefined),
  getAppuserTenantByAppuser: vi.fn(),
  getFilesBucketName: vi.fn().mockReturnValue('example-files-bucket'),
  isStorageEnabled: vi.fn(),
  linkReceiptAttachment: vi.fn(),
  nativeUpdate: vi.fn(),
  persist: vi.fn(),
  uploadFile: vi.fn(),
}));

// Account access reads the database directly; these controller tests run on a mocked EntityManager.
vi.mock('@service/account/account-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@service/account/account-access')>()),
  accountActor: (req: Request) => ({ appuserKey: req.user?.appuserKey ?? 0, householdRole: req.householdRole, tenantKey: req.tenant?.tenantKey ?? 0 }),
  assertAccountWritable: vi.fn(async () => undefined),
  loadAccountAccess: vi.fn(async () => new Map()),
}));

// Which merchants a member is shown reads the database too; `transaction-merchant-key.http.test.ts` covers it.
vi.mock('@service/transaction/merchant-visibility', () => ({ isMerchantListed: vi.fn(async () => true) }));

vi.mock('../../../app.js', () => ({
  DI: {
    em: {
      findOne: mocks.findOne,
      getRepository: vi.fn(() => ({ getAppuserTenantByAppuser: mocks.getAppuserTenantByAppuser })),
      nativeUpdate: mocks.nativeUpdate,
      persist: mocks.persist,
    },
  },
}));

vi.mock('@validators/parser', () => ({
  zParse: vi.fn((_schema: unknown, req: unknown) => Promise.resolve(req)),
}));

vi.mock('@service/storage/s3', () => ({
  default: {
    deleteObject: mocks.deleteObject,
    getFilesBucketName: mocks.getFilesBucketName,
    isEnabled: mocks.isStorageEnabled,
    uploadFile: mocks.uploadFile,
  },
}));

vi.mock('@utils/documents', () => ({ convertPDFToImage: mocks.convertPDFToImage }));

vi.mock('@service/ai/ai-provider', () => ({ aiCapabilities: mocks.aiCapabilities }));

vi.mock('@service/ai/complete-json', () => ({
  completeJson: mocks.completeJson,
}));

vi.mock('@service/transaction/transaction-creation.service', () => ({
  transactionCreationService: { createTransaction: mocks.createTransaction },
}));

vi.mock('@service/transaction/transaction-attachment.service', () => ({
  linkReceiptAttachment: mocks.linkReceiptAttachment,
}));

import { TransactionOCRImportStatus } from '@entity/TransactionOCRImport';

import { confirmTransactionOCRImportAndCreateTransaction, createTransactionOCRImport, rejectTransactionOCRImport } from '../ocr';

const makeResponse = () => ({ json: vi.fn(), sendStatus: vi.fn() }) as unknown as Response;

describe('createTransactionOCRImport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.flush.mockResolvedValue(undefined);
    mocks.persist.mockReturnValue({ flush: mocks.flush });
    mocks.findOne.mockResolvedValue({ appuserKey: 1, externalUserId: 'ext-user-1' });
    mocks.getAppuserTenantByAppuser.mockResolvedValue({ tenantKey: 42 });
    mocks.aiCapabilities.mockReturnValue({ ocr: true });
    mocks.isStorageEnabled.mockReturnValue(true);
    mocks.deleteObject.mockResolvedValue(undefined);
    mocks.uploadFile.mockResolvedValue('https://example-files-bucket.s3.eu-west-2.amazonaws.com/wmocr/transaction_ocr_ext-user-1.123.png');
    // Short-circuit the flow right after upload so the test stays focused on the storage call.
    mocks.completeJson.mockResolvedValue({
      object: { settlementAmount: 12.5, settlementCurrency: 'EUR', transactionDate: '2026-07-01', transactionMerchantName: 'Shop' },
      tokens: { completionTokens: 5, promptTokens: 20, totalTokens: 25 },
    });
  });

  it('uploads the receipt to the S3 files bucket under the OCR prefix', async () => {
    const fileBuffer = Buffer.from('fake-image-bytes');
    const req = {
      file: {
        buffer: fileBuffer,
        mimetype: 'image/png',
      },
      user: { appuserKey: 1 },
    } as unknown as Request;
    const res = makeResponse();
    const next = vi.fn() as NextFunction;

    await createTransactionOCRImport(req, res, next);

    expect(mocks.getFilesBucketName).toHaveBeenCalled();
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
    const [bucket, key, content, contentType] = mocks.uploadFile.mock.calls[0] as [string, string, Buffer, string];
    expect(bucket).toBe('example-files-bucket');
    expect(key).toMatch(/^wmocr\/transaction_ocr_ext-user-1\.\d+\.png$/);
    expect(content).toBe(fileBuffer);
    expect(contentType).toBe('image/png');

    // The uploaded URL from S3 must be persisted on the OCR import record.
    const persistedEntity = mocks.persist.mock.calls[0]?.[0] as undefined | { fileUrl?: string };
    expect(persistedEntity?.fileUrl).toBe('https://example-files-bucket.s3.eu-west-2.amazonaws.com/wmocr/transaction_ocr_ext-user-1.123.png');
  });

  const receiptRequest = () => ({ file: { buffer: Buffer.from('img'), mimetype: 'image/png' }, user: { appuserKey: 1 } }) as unknown as Request;

  it('reports receipt scanning as disabled, before storing anything, without a vision model', async () => {
    mocks.aiCapabilities.mockReturnValue({ ocr: false });
    const next = vi.fn() as NextFunction;

    await createTransactionOCRImport(receiptRequest(), makeResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'feature_disabled' }));
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(mocks.completeJson).not.toHaveBeenCalled();
  });

  it('still scans the receipt when file storage is not configured, recording no file', async () => {
    mocks.isStorageEnabled.mockReturnValue(false);

    await createTransactionOCRImport(receiptRequest(), makeResponse(), vi.fn() as NextFunction);

    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(mocks.completeJson).toHaveBeenCalled();
    expect((mocks.persist.mock.calls[0]?.[0] as { fileUrl?: string }).fileUrl).toBe('');
  });

  interface Saved { fileKey?: string; status?: string; tenantKey?: number }
  const savedRecord = () => mocks.persist.mock.calls[0]?.[0] as Saved | undefined;

  // A server that restarts while the model reads the receipt must still leave a record the retention purge finds.
  it('records the stored receipt before reading it', async () => {
    let atModelCall: undefined | { flushed: number; record?: Saved };
    mocks.completeJson.mockImplementation(() => {
      const record = savedRecord();
      atModelCall = { flushed: mocks.flush.mock.calls.length, record: record && { ...record } };
      return new Promise(() => undefined);
    });

    void createTransactionOCRImport(receiptRequest(), makeResponse(), vi.fn() as NextFunction);
    await vi.waitFor(() => {
      expect(atModelCall).toBeDefined();
    });

    expect(atModelCall?.flushed).toBe(1);
    expect(atModelCall?.record).toMatchObject({ status: TransactionOCRImportStatus.STARTED, tenantKey: 42 });
    expect(atModelCall?.record?.fileKey).toMatch(/^wmocr\/transaction_ocr_ext-user-1\.\d+\.png$/);
  });

  it('removes the stored receipt when its record cannot be saved', async () => {
    mocks.flush.mockRejectedValueOnce(new Error('database unavailable'));
    const next = vi.fn() as NextFunction;

    await createTransactionOCRImport(receiptRequest(), makeResponse(), next);

    const [, key] = mocks.uploadFile.mock.calls[0] as [string, string];
    expect(mocks.deleteObject).toHaveBeenCalledWith('example-files-bucket', key);
    expect(mocks.completeJson).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'database unavailable' }));
  });

  it('keeps no record of a failed read when no file was stored', async () => {
    mocks.isStorageEnabled.mockReturnValue(false);
    mocks.completeJson.mockRejectedValue(new Error('model unavailable'));
    const next = vi.fn() as NextFunction;

    await createTransactionOCRImport(receiptRequest(), makeResponse(), next);

    expect(mocks.persist).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'model unavailable' }));
  });

  // The retention purge finds a stored receipt through its import record; without one the file stays forever.
  it('records a failed import for a stored PDF it cannot read, so the file is deleted with the record', async () => {
    mocks.convertPDFToImage.mockRejectedValue(new Error('not a PDF'));
    const req = { file: { buffer: Buffer.from('%PDF'), mimetype: 'application/pdf' }, user: { appuserKey: 1 } } as unknown as Request;
    const next = vi.fn() as NextFunction;

    await createTransactionOCRImport(req, makeResponse(), next);

    expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
    expect(mocks.completeJson).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 500 }));
    const persisted = mocks.persist.mock.calls[0]?.[0] as undefined | { fileKey?: string; status?: string; tenantKey?: number };
    expect(persisted).toMatchObject({ status: TransactionOCRImportStatus.FAILED, tenantKey: 42 });
    expect(persisted?.fileKey).toMatch(/^wmocr\/transaction_ocr_ext-user-1\.\d+\.pdf$/);
  });

  it('preserves recorded tokensSpent when the model output fails schema validation', async () => {
    mocks.completeJson.mockResolvedValueOnce({
      object: { settlementAmount: 'not-a-number', settlementCurrency: 'EUR', transactionDate: 'bad', transactionMerchantName: 'Shop' },
      tokens: { completionTokens: 12, promptTokens: 30, totalTokens: 42 },
    });
    const next = vi.fn() as NextFunction;

    await createTransactionOCRImport(receiptRequest(), makeResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    const persisted = mocks.persist.mock.calls.at(-1)?.[0] as undefined | { status?: string; tokensSpent?: number };
    expect(persisted).toMatchObject({ status: TransactionOCRImportStatus.FAILED, tokensSpent: 42 });
  });
});

describe('confirmTransactionOCRImportAndCreateTransaction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.persist.mockReturnValue({ flush: mocks.flush });
    mocks.flush.mockResolvedValue(undefined);
    mocks.nativeUpdate.mockResolvedValue(1);
    mocks.createTransaction.mockResolvedValue({ transactionKey: 99 });
  });

  const baseBody = {
    accountId: 3,
    settlementAmount: 10,
    settlementCurrencyId: 1,
    transactionDate: new Date('2026-07-01'),
    transactionTypeId: 2,
  };

  // The validated `categoryIds` field must reach createTransaction, or OCR imports are always uncategorized.
  it('passes the chosen category (categoryIds[0]) through to createTransaction', async () => {
    mocks.findOne
      .mockResolvedValueOnce({ status: TransactionOCRImportStatus.STARTED, transactionOCRImportKey: 5 }) // TransactionOCRImport lookup
      .mockResolvedValueOnce({ accountKey: 3 }); // Account lookup

    const req = {
      body: { ...baseBody, categoryIds: [27, 28] },
      params: { transactionOCRImportId: 5 },
      tenant: { tenantKey: 42 },
      user: { appuserKey: 1 },
    } as unknown as Request;
    const sendStatus = vi.fn();
    const res = { json: vi.fn(), sendStatus } as unknown as Response;
    const next = vi.fn() as NextFunction;

    await confirmTransactionOCRImportAndCreateTransaction(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(mocks.createTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.createTransaction).toHaveBeenCalledWith(expect.objectContaining({ categoryId: 27 }));
    expect(sendStatus).toHaveBeenCalledWith(201);
  });

  it('passes categoryId undefined when no category is chosen', async () => {
    mocks.findOne
      .mockResolvedValueOnce({ status: TransactionOCRImportStatus.STARTED, transactionOCRImportKey: 5 })
      .mockResolvedValueOnce({ accountKey: 3 });

    const req = {
      body: { ...baseBody },
      params: { transactionOCRImportId: 5 },
      tenant: { tenantKey: 42 },
      user: { appuserKey: 1 },
    } as unknown as Request;
    const res = makeResponse();
    const next = vi.fn() as NextFunction;

    await confirmTransactionOCRImportAndCreateTransaction(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(mocks.createTransaction).toHaveBeenCalledWith(expect.objectContaining({ categoryId: undefined }));
  });

  it('links the stored receipt to the created transaction as its first attachment', async () => {
    mocks.findOne
      .mockResolvedValueOnce({ fileKey: 'wmocr/transaction_ocr_ext-user-1.123.png', status: TransactionOCRImportStatus.STARTED, transactionOCRImportKey: 5 })
      .mockResolvedValueOnce({ accountKey: 3 });

    const req = {
      body: { ...baseBody },
      params: { transactionOCRImportId: 5 },
      tenant: { tenantKey: 42 },
      user: { appuserKey: 1 },
    } as unknown as Request;

    await confirmTransactionOCRImportAndCreateTransaction(req, makeResponse(), vi.fn() as NextFunction);

    expect(mocks.linkReceiptAttachment).toHaveBeenCalledWith({
      key: 'wmocr/transaction_ocr_ext-user-1.123.png',
      tenantKey: 42,
      transactionKey: 99,
      uploadedByAppuserKey: 1,
    });
  });

  it('does not try to link a receipt when no copy was kept', async () => {
    mocks.findOne
      .mockResolvedValueOnce({ status: TransactionOCRImportStatus.STARTED, transactionOCRImportKey: 5 })
      .mockResolvedValueOnce({ accountKey: 3 });

    const req = {
      body: { ...baseBody },
      params: { transactionOCRImportId: 5 },
      tenant: { tenantKey: 42 },
      user: { appuserKey: 1 },
    } as unknown as Request;

    await confirmTransactionOCRImportAndCreateTransaction(req, makeResponse(), vi.fn() as NextFunction);

    expect(mocks.linkReceiptAttachment).not.toHaveBeenCalled();
  });

  it.each([TransactionOCRImportStatus.SUCCESS, TransactionOCRImportStatus.FAILED])(
    'refuses with 409 Conflict without creating a transaction when the import is already %s',
    async (status) => {
      mocks.findOne.mockResolvedValueOnce({ status, transactionOCRImportKey: 5 });
      const req = {
        body: { ...baseBody },
        params: { transactionOCRImportId: 5 },
        tenant: { tenantKey: 42 },
        user: { appuserKey: 1 },
      } as unknown as Request;
      const next = vi.fn() as NextFunction;

      await confirmTransactionOCRImportAndCreateTransaction(req, makeResponse(), next);

      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
      expect(mocks.createTransaction).not.toHaveBeenCalled();
      expect(mocks.nativeUpdate).not.toHaveBeenCalled();
    },
  );

  it('says a receipt was already confirmed only when its transaction exists', async () => {
    const codeFor = async (receipt: Record<string, unknown>) => {
      mocks.findOne.mockResolvedValueOnce({ transactionOCRImportKey: 5, ...receipt });
      const next = vi.fn();
      const req = { body: { ...baseBody }, params: { transactionOCRImportId: 5 }, tenant: { tenantKey: 42 }, user: { appuserKey: 1 } } as unknown as Request;
      await confirmTransactionOCRImportAndCreateTransaction(req, makeResponse(), next as NextFunction);
      return (next.mock.calls[0]?.[0] as { code?: string }).code;
    };

    expect(await codeFor({ status: TransactionOCRImportStatus.SUCCESS, transactionKey: { transactionKey: 99 } })).toBe('receipt_already_confirmed');
    // Another confirm holds the receipt and may still fail.
    expect(await codeFor({ status: TransactionOCRImportStatus.SUCCESS })).toBe('conflict');
    expect(await codeFor({ status: TransactionOCRImportStatus.FAILED })).toBe('conflict');
  });

  it('refuses a racing duplicate confirm when the atomic claim updates 0 rows', async () => {
    mocks.findOne
      .mockResolvedValueOnce({ status: TransactionOCRImportStatus.STARTED, transactionOCRImportKey: 5 })
      .mockResolvedValueOnce({ accountKey: 3 });
    mocks.nativeUpdate.mockResolvedValueOnce(0);
    const req = {
      body: { ...baseBody },
      params: { transactionOCRImportId: 5 },
      tenant: { tenantKey: 42 },
      user: { appuserKey: 1 },
    } as unknown as Request;
    const next = vi.fn() as NextFunction;

    await confirmTransactionOCRImportAndCreateTransaction(req, makeResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    expect(mocks.createTransaction).not.toHaveBeenCalled();
  });

  it('releases the claim back to STARTED if transaction creation fails so the user can retry', async () => {
    mocks.findOne
      .mockResolvedValueOnce({ status: TransactionOCRImportStatus.STARTED, transactionOCRImportKey: 5 })
      .mockResolvedValueOnce({ accountKey: 3 });
    mocks.createTransaction.mockRejectedValueOnce(new Error('invalid category'));
    const req = {
      body: { ...baseBody },
      params: { transactionOCRImportId: 5 },
      tenant: { tenantKey: 42 },
      user: { appuserKey: 1 },
    } as unknown as Request;
    const next = vi.fn() as NextFunction;

    await confirmTransactionOCRImportAndCreateTransaction(req, makeResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'invalid category' }));
    expect(mocks.nativeUpdate).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ status: TransactionOCRImportStatus.SUCCESS, transactionKey: null, transactionOCRImportKey: 5 }),
      { accountKey: null, status: TransactionOCRImportStatus.STARTED },
    );
  });
});

describe('rejectTransactionOCRImport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.nativeUpdate.mockResolvedValue(1);
  });

  const makeReq = () => ({
    params: { transactionOCRImportId: 5 },
    user: { appuserKey: 1 },
  }) as unknown as Request;

  it('refuses with 409 Conflict instead of overwriting an already-confirmed import to FAILED', async () => {
    mocks.findOne.mockResolvedValueOnce({ status: TransactionOCRImportStatus.SUCCESS, transactionOCRImportKey: 5 });
    const next = vi.fn() as NextFunction;

    await rejectTransactionOCRImport(makeReq(), makeResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    expect(mocks.nativeUpdate).not.toHaveBeenCalled();
  });

  it('says so when the receipt it is asked to reject has its transaction', async () => {
    mocks.findOne.mockResolvedValueOnce({ status: TransactionOCRImportStatus.SUCCESS, transactionKey: { transactionKey: 99 }, transactionOCRImportKey: 5 });
    const next = vi.fn() as NextFunction;

    await rejectTransactionOCRImport(makeReq(), makeResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'receipt_already_confirmed', status: 409 }));
  });

  it('returns 200 idempotently when the import is already FAILED', async () => {
    mocks.findOne.mockResolvedValueOnce({ status: TransactionOCRImportStatus.FAILED, transactionOCRImportKey: 5 });
    const sendStatus = vi.fn();
    const res = { json: vi.fn(), sendStatus } as unknown as Response;
    const next = vi.fn() as NextFunction;

    await rejectTransactionOCRImport(makeReq(), res, next);

    expect(next).not.toHaveBeenCalled();
    expect(sendStatus).toHaveBeenCalledWith(200);
    expect(mocks.nativeUpdate).not.toHaveBeenCalled();
  });

  it('transitions a STARTED import to FAILED atomically and returns 409 if a concurrent confirm won first', async () => {
    mocks.findOne
      .mockResolvedValueOnce({ status: TransactionOCRImportStatus.STARTED, transactionOCRImportKey: 5 })
      .mockResolvedValueOnce({ status: TransactionOCRImportStatus.SUCCESS, transactionOCRImportKey: 5 });
    mocks.nativeUpdate.mockResolvedValueOnce(0);
    const next = vi.fn() as NextFunction;

    await rejectTransactionOCRImport(makeReq(), makeResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
  });
});
