import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

const storage = vi.hoisted(() => {
  const objects = new Map<string, { bytes: Buffer; size: number }>();
  const deleted: string[] = [];
  const state = { enabled: true };
  return {
    deleted,
    objects,
    reset() {
      objects.clear();
      deleted.length = 0;
      state.enabled = true;
    },
    service: {
      deleteObject: vi.fn((_bucket: string, key: string) => {
        deleted.push(key);
        objects.delete(key);
      }),
      generatePresignedUploadUrl: vi.fn((_bucket: string, key: string, options: { contentLength: number }) => `https://storage.test/put/${key}?length=${options.contentLength}`),
      generatePresignedViewUrl: vi.fn((_bucket: string, key: string, _contentType: string, ttl: number) => `https://storage.test/get/${key}?ttl=${ttl}`),
      getFilesBucketName: () => 'test-files',
      getObjectBuffer: vi.fn((_bucket: string, key: string) => objects.get(key)?.bytes ?? Buffer.alloc(0)),
      getObjectSize: vi.fn((_bucket: string, key: string) => objects.get(key)?.size),
      isEnabled: () => state.enabled,
    },
    state,
  };
});

vi.mock('@service/storage/s3', () => ({ default: storage.service }));

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Appuser } from '@entity/Appuser';
import { Transaction } from '@entity/Transaction';
import { TransactionAttachment } from '@entity/TransactionAttachment';
import { TransactionAttachmentUpload } from '@entity/TransactionAttachmentUpload';
import accountRoutes from '@route/account';
import {
  linkReceiptAttachment,
  TRANSACTION_ATTACHMENT_CONFIRM_GRACE_SECONDS,
  TRANSACTION_ATTACHMENT_MAX_SIZE_BYTES,
  TRANSACTION_ATTACHMENT_STORAGE_PREFIX,
  TRANSACTION_ATTACHMENT_UPLOAD_URL_TTL_SECONDS,
} from '@service/transaction/transaction-attachment.service';
import { getRef } from '@utils/em-helpers';

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const PDF_BYTES = Buffer.from('%PDF-1.7\n%âãÏÓ\n');

function attachmentKey(tenantKey: number, name = 'receipt.png'): string {
  return `${TRANSACTION_ATTACHMENT_STORAGE_PREFIX}/${tenantKey}/11111111-1111-4111-8111-111111111111/${name}`;
}

describe('transaction attachments', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  beforeEach(() => { storage.reset(); });

  /** Asks for an upload URL as `user` and puts `bytes` in the store under the issued key, as a client's PUT would. */
  const issueUpload = async (user: Appuser, transactionKey: number, input: { bytes?: Buffer; contentType?: string; fileName?: string; storedSize?: number } = {}) => {
    const bytes = input.bytes ?? PNG_BYTES;
    const response = await http.as(user)
      .post(`/v1/account/transaction/${transactionKey}/attachments/upload-url`)
      .send({ contentType: input.contentType ?? 'image/png', fileName: input.fileName ?? 'receipt.png', sizeBytes: bytes.length });
    expect(response.status).toBe(200);
    const key = response.body.key as string;
    storage.objects.set(key, { bytes, size: input.storedSize ?? bytes.length });
    return key;
  };

  /** The storage key inside a listed attachment's view URL, as anyone who can list it can read it. */
  const keyFromViewUrl = (url: string) => decodeURIComponent(new URL(url).pathname).replace(/^\/get\//u, '');

  const rowsWithKey = (key: string) => db.em().find(TransactionAttachment, { storageKey: key }, { filters: false });

  const seedAttachment = async (household: Household, transactionKey: number, key: string, fileName = 'receipt.png') => {
    const em = db.em();
    const attachment = em.create(TransactionAttachment, {
      contentType: 'image/png',
      fileName,
      sizeBytes: PNG_BYTES.length,
      storageKey: key,
      tenantKey: household.tenant,
      transactionKey: getRef(em, Transaction, transactionKey),
      uploadedByAppuserKey: household.appuser,
    }, { partial: true });
    await em.flush();
    return attachment;
  };

  it('lists a transaction\'s attachments with short-lived presigned URLs', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = attachmentKey(household.tenant.tenantKey);
    await seedAttachment(household, transaction.transactionKey, key);

    const response = await http.as(household.appuser).get(`/v1/account/transaction/${transaction.transactionKey}/attachments`);

    expect(response.status).toBe(200);
    expect(response.body.attachments).toHaveLength(1);
    expect(response.body.attachments[0]).toMatchObject({ contentType: 'image/png', fileName: 'receipt.png' });
    expect(response.body.attachments[0].url).toBe(`https://storage.test/get/${key}?ttl=300`);
  });

  it('confirms an upload after checking the bytes, and records the sniffed type', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = await issueUpload(household.appuser, transaction.transactionKey, { fileName: 'scan' });

    const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'scan', key });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ contentType: 'image/png', fileName: 'scan.png' });

    const listed = await http.as(household.appuser).get(`/v1/account/transaction/${transaction.transactionKey}/attachments`);
    expect(listed.body.attachments).toHaveLength(1);
  });

  it('confirms an uploaded receipt whose file name has consecutive dots', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const fileName = 'receipt...final.png';
    const key = await issueUpload(household.appuser, transaction.transactionKey, { fileName });

    const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName, key });

    expect(response.status).toBe(201);
    expect(response.body.fileName).toBe(fileName);
  });

  it('returns a presigned PUT scoped to the household for a declared type and size', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });

    const response = await http.as(household.appuser)
      .post(`/v1/account/transaction/${transaction.transactionKey}/attachments/upload-url`)
      .send({ contentType: 'application/pdf', fileName: 'invoice.pdf', sizeBytes: 2048 });

    expect(response.status).toBe(200);
    expect(response.body.key.startsWith(`${TRANSACTION_ATTACHMENT_STORAGE_PREFIX}/${household.tenant.tenantKey}/`)).toBe(true);
    expect(response.body.presignedUrl).toContain('https://storage.test/put/');
    expect(response.body.uploadMethod).toBe('PUT');
  });

  it('refuses a declared type or size outside the limits', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const path = `/v1/account/transaction/${transaction.transactionKey}/attachments/upload-url`;

    const wrongType = await http.as(household.appuser).post(path).send({ contentType: 'image/gif', fileName: 'x.gif', sizeBytes: 10 });
    const tooBig = await http.as(household.appuser).post(path).send({ contentType: 'image/png', fileName: 'x.png', sizeBytes: TRANSACTION_ATTACHMENT_MAX_SIZE_BYTES + 1 });

    expect(wrongType.status).toBe(400);
    expect(tooBig.status).toBe(400);
  });

  it('refuses an eleventh file', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    for (let index = 0; index < 10; index += 1) {
      await seedAttachment(household, transaction.transactionKey, attachmentKey(household.tenant.tenantKey, `${index}.png`), `${index}.png`);
    }
    const key = await issueUpload(household.appuser, transaction.transactionKey, { fileName: 'eleventh.png' });

    const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'eleventh.png', key });

    expect(response.status).toBe(400);
    const listed = await http.as(household.appuser).get(`/v1/account/transaction/${transaction.transactionKey}/attachments`);
    expect(listed.body.attachments).toHaveLength(10);
  });

  it('refuses an oversize object and removes it from the store', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = await issueUpload(household.appuser, transaction.transactionKey, { bytes: PDF_BYTES, contentType: 'application/pdf', fileName: 'huge.pdf', storedSize: TRANSACTION_ATTACHMENT_MAX_SIZE_BYTES + 1 });

    const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'huge.pdf', key });

    expect(response.status).toBe(400);
    expect(storage.deleted).toContain(key);
  });

  it('refuses a file whose bytes are not an allowed type, whatever it is named', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = await issueUpload(household.appuser, transaction.transactionKey, { bytes: Buffer.from('GIF89a-not-a-pdf'), contentType: 'application/pdf', fileName: 'fake.pdf' });

    const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'fake.pdf', key });

    expect(response.status).toBe(400);
    expect(storage.deleted).toContain(key);
  });

  it('soft deletes the row and removes the stored object', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = attachmentKey(household.tenant.tenantKey);
    const attachment = await seedAttachment(household, transaction.transactionKey, key);
    storage.objects.set(key, { bytes: PNG_BYTES, size: PNG_BYTES.length });

    const response = await http.as(household.appuser).delete(`/v1/account/transaction/${transaction.transactionKey}/attachments/${attachment.transactionAttachmentKey}`);

    expect(response.status).toBe(204);
    expect(storage.deleted).toContain(key);
    const listed = await http.as(household.appuser).get(`/v1/account/transaction/${transaction.transactionKey}/attachments`);
    expect(listed.body.attachments).toHaveLength(0);
  });

  it('hides another household\'s attachment metadata and refuses its key', async () => {
    const owner = await seedHousehold(db.em());
    const other = await seedHousehold(db.em());
    const ownerTransaction = await addTransaction(db.em(), owner, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const otherTransaction = await addTransaction(db.em(), other, { amount: -8, date: new Date('2026-07-21T10:00:00.000Z'), status: 'BOOKED' });
    const ownerKey = attachmentKey(owner.tenant.tenantKey);
    const ownerAttachment = await seedAttachment(owner, ownerTransaction.transactionKey, ownerKey);

    // Listing the owner's transaction is a 404 for the other household, not an empty list.
    const list = await http.as(other.appuser).get(`/v1/account/transaction/${ownerTransaction.transactionKey}/attachments`);
    expect(list.status).toBe(404);

    // Deleting the owner's attachment through the other household's own transaction is a 404.
    const remove = await http.as(other.appuser).delete(`/v1/account/transaction/${otherTransaction.transactionKey}/attachments/${ownerAttachment.transactionAttachmentKey}`);
    expect(remove.status).toBe(404);

    // A key under the owner's tenant cannot be confirmed onto the other household's transaction.
    storage.objects.set(ownerKey, { bytes: PNG_BYTES, size: PNG_BYTES.length });
    const confirm = await http.as(other.appuser).post(`/v1/account/transaction/${otherTransaction.transactionKey}/attachments`).send({ fileName: 'receipt.png', key: ownerKey });
    expect(confirm.status).toBe(400);

    // The owner still sees exactly their one attachment.
    const ownerList = await http.as(owner.appuser).get(`/v1/account/transaction/${ownerTransaction.transactionKey}/attachments`);
    expect(ownerList.body.attachments).toHaveLength(1);
  });

  it('links the OCR receipt copy to the transaction it created', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = `wmocr/transaction_ocr_ext-user-1.123.png`;
    storage.objects.set(key, { bytes: PNG_BYTES, size: PNG_BYTES.length });

    await linkReceiptAttachment({ key, tenantKey: household.tenant.tenantKey, transactionKey: transaction.transactionKey, uploadedByAppuserKey: household.appuser.appuserKey });

    const listed = await http.as(household.appuser).get(`/v1/account/transaction/${transaction.transactionKey}/attachments`);
    expect(listed.body.attachments).toHaveLength(1);
    expect(listed.body.attachments[0]).toMatchObject({ contentType: 'image/png', fileName: 'receipt.png' });
  });

  it('marks the ledger row with its attachment count', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    await seedAttachment(household, transaction.transactionKey, attachmentKey(household.tenant.tenantKey));

    const response = await http.as(household.appuser).get('/v1/account/transaction');

    expect(response.status).toBe(200);
    const row = (response.body.transactions as { attachmentCount?: number; transactionKey: number }[]).find((entry) => entry.transactionKey === transaction.transactionKey);
    expect(row?.attachmentCount).toBe(1);
  });

  it('lets a household partner see the shared transaction\'s attachments', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    await seedAttachment(household, transaction.transactionKey, attachmentKey(household.tenant.tenantKey));

    const response = await http.as(partner).get(`/v1/account/transaction/${transaction.transactionKey}/attachments`);

    expect(response.status).toBe(200);
    expect(response.body.attachments).toHaveLength(1);
  });

  it('opens, adds and removes a hidden transaction\'s attachments for the members who see its account, and nobody else', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const viewer = await addPartner(db.em(), household);
    const stranger = await seedHousehold(db.em());
    const account = await addAccount(db.em(), household, { isPrivate: true });
    await addShare(db.em(), household, account, viewer);
    const { transactionKey } = await addTransaction(db.em(), household, { account, amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const { transactionAttachmentKey } = await seedAttachment(household, transactionKey, attachmentKey(household.tenant.tenantKey));
    await db.em().nativeUpdate(Transaction, { transactionKey }, { hidden: true });
    const path = `/v1/account/transaction/${transactionKey}/attachments`;

    for (const member of [household.appuser, viewer]) {
      const listed = await http.as(member).get(path);
      expect(listed.body).toMatchObject({ attachments: [{ fileName: 'receipt.png' }] });
      const rows = await http.as(member).get(`/v1/account/transaction?includeHidden=true`);
      expect((rows.body.transactions as { transactionKey: number }[]).filter((row) => row.transactionKey === transactionKey)).toMatchObject([{ attachmentCount: 1, hidden: true }]);
    }
    for (const outsider of [partner, stranger.appuser]) {
      expect((await http.as(outsider).get(path)).status).toBe(404);
      expect((await http.as(outsider).delete(`${path}/${transactionAttachmentKey}`)).status).toBe(404);
      expect((await http.as(outsider).post(`${path}/upload-url`).send({ contentType: 'image/png', fileName: 'x.png', sizeBytes: 12 })).status).toBe(404);
    }

    const key = await issueUpload(household.appuser, transactionKey);
    expect((await http.as(household.appuser).post(path).send({ fileName: 'second.png', key })).status).toBe(201);
    expect((await http.as(household.appuser).delete(`${path}/${transactionAttachmentKey}`)).status).toBe(204);
    expect((await http.as(household.appuser).get(path)).body).toMatchObject({ attachments: [{ fileName: 'second.png' }] });
  });

  it('returns 503 for every attachment route when storage is not configured', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    storage.state.enabled = false;

    const list = await http.as(household.appuser).get(`/v1/account/transaction/${transaction.transactionKey}/attachments`);
    const upload = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments/upload-url`).send({ contentType: 'image/png', fileName: 'x.png', sizeBytes: 10 });
    const confirm = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'x.png', key: attachmentKey(household.tenant.tenantKey) });
    const remove = await http.as(household.appuser).delete(`/v1/account/transaction/${transaction.transactionKey}/attachments/1`);

    expect([list.status, upload.status, confirm.status, remove.status]).toEqual([503, 503, 503, 503]);
  });
  it('uploads, confirms, lists and deletes an attachment end to end', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const path = `/v1/account/transaction/${transaction.transactionKey}/attachments`;
    const key = await issueUpload(household.appuser, transaction.transactionKey, { bytes: PDF_BYTES, contentType: 'application/pdf', fileName: 'invoice.pdf' });

    const confirmed = await http.as(household.appuser).post(path).send({ fileName: 'invoice.pdf', key });
    expect(confirmed.status).toBe(201);
    const listed = await http.as(household.appuser).get(path);
    expect(listed.body.attachments).toEqual([expect.objectContaining({ contentType: 'application/pdf', fileName: 'invoice.pdf', transactionAttachmentKey: confirmed.body.transactionAttachmentKey })]);

    const removed = await http.as(household.appuser).delete(`${path}/${confirmed.body.transactionAttachmentKey}`);
    expect(removed.status).toBe(204);
    expect(storage.objects.has(key)).toBe(false);
    expect((await http.as(household.appuser).get(path)).body.attachments).toEqual([]);
  });

  it('refuses a key a view-only member read from a listing, so they cannot re-attach or delete the owner\'s file', async () => {
    const household = await seedHousehold(db.em());
    const reader = await addPartner(db.em(), household);
    const privateAccount = await addAccount(db.em(), household, { isPrivate: true, name: 'Private card' });
    await addShare(db.em(), household, privateAccount, reader, 'read');
    const ownerTransaction = await addTransaction(db.em(), household, { account: privateAccount, amount: -40, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const readerAccount = await addAccount(db.em(), household, { isPrivate: true, name: 'Reader wallet', owner: reader });
    const readerTransaction = await addTransaction(db.em(), household, { account: readerAccount, amount: -5, appuser: reader, date: new Date('2026-07-21T10:00:00.000Z'), status: 'BOOKED' });

    const ownerKey = await issueUpload(household.appuser, ownerTransaction.transactionKey);
    const ownerConfirm = await http.as(household.appuser).post(`/v1/account/transaction/${ownerTransaction.transactionKey}/attachments`).send({ fileName: 'receipt.png', key: ownerKey });
    expect(ownerConfirm.status).toBe(201);

    const readerView = await http.as(reader).get(`/v1/account/transaction/${ownerTransaction.transactionKey}/attachments`);
    expect(readerView.status).toBe(200);
    const seenKey = keyFromViewUrl(readerView.body.attachments[0].url as string);
    expect(seenKey).toBe(ownerKey);

    const copy = await http.as(reader).post(`/v1/account/transaction/${readerTransaction.transactionKey}/attachments`).send({ fileName: 'copy', key: seenKey });

    expect(copy.status).toBe(400);
    expect((await http.as(reader).get(`/v1/account/transaction/${readerTransaction.transactionKey}/attachments`)).body.attachments).toEqual([]);
    expect((await rowsWithKey(ownerKey)).map((row) => row.transactionKey.transactionKey)).toEqual([ownerTransaction.transactionKey]);
    expect(storage.deleted).not.toContain(ownerKey);
  });

  it('confirms a key only on the transaction it was issued for', async () => {
    const household = await seedHousehold(db.em());
    const issuedFor = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const other = await addTransaction(db.em(), household, { amount: -7, date: new Date('2026-07-21T10:00:00.000Z'), status: 'BOOKED' });
    const key = await issueUpload(household.appuser, issuedFor.transactionKey);

    const elsewhere = await http.as(household.appuser).post(`/v1/account/transaction/${other.transactionKey}/attachments`).send({ fileName: 'receipt.png', key });
    expect(elsewhere.status).toBe(400);
    expect(await rowsWithKey(key)).toHaveLength(0);

    // The refused attempt does not use the issued upload up: its own transaction still takes it.
    const own = await http.as(household.appuser).post(`/v1/account/transaction/${issuedFor.transactionKey}/attachments`).send({ fileName: 'receipt.png', key });
    expect(own.status).toBe(201);
  });

  it('confirms a key only for the member it was issued to', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = await issueUpload(household.appuser, transaction.transactionKey);

    const byPartner = await http.as(partner).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'receipt.png', key });

    expect(byPartner.status).toBe(400);
    expect(await rowsWithKey(key)).toHaveLength(0);
  });

  it('refuses a key that was never issued, even under the household\'s own prefix', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = attachmentKey(household.tenant.tenantKey);
    storage.objects.set(key, { bytes: PNG_BYTES, size: PNG_BYTES.length });

    const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'receipt.png', key });

    expect(response.status).toBe(400);
    expect(await rowsWithKey(key)).toHaveLength(0);
  });

  it('confirms an upload that finished after its URL expired, within the grace period', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const issuedAt = new Date();
    const key = await issueUpload(household.appuser, transaction.transactionKey);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(issuedAt.getTime() + (TRANSACTION_ATTACHMENT_UPLOAD_URL_TTL_SECONDS + TRANSACTION_ATTACHMENT_CONFIRM_GRACE_SECONDS / 2) * 1000));

      const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'receipt.png', key });

      expect(response.status).toBe(201);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses an issued upload past its deadline, and removes its record and its file', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const issuedAt = new Date();
    const key = await issueUpload(household.appuser, transaction.transactionKey);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(issuedAt.getTime() + (TRANSACTION_ATTACHMENT_UPLOAD_URL_TTL_SECONDS + TRANSACTION_ATTACHMENT_CONFIRM_GRACE_SECONDS + 1) * 1000));

      const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'receipt.png', key });

      expect(response.status).toBe(400);
    } finally {
      vi.useRealTimers();
    }
    expect(await rowsWithKey(key)).toHaveLength(0);
    expect(await db.em().count(TransactionAttachmentUpload, { storageKey: key })).toBe(0);
    expect(storage.objects.has(key)).toBe(false);
  });

  it('confirms an issued upload once: a second confirm of the same key is refused', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const path = `/v1/account/transaction/${transaction.transactionKey}/attachments`;
    const key = await issueUpload(household.appuser, transaction.transactionKey);

    const first = await http.as(household.appuser).post(path).send({ fileName: 'receipt.png', key });
    const second = await http.as(household.appuser).post(path).send({ fileName: 'receipt.png', key });

    expect([first.status, second.status]).toEqual([201, 400]);
    expect(await rowsWithKey(key)).toHaveLength(1);
  });

  it('refuses a key an attachment row already names, a deleted one included', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const key = await issueUpload(household.appuser, transaction.transactionKey);
    const earlier = await seedAttachment(household, transaction.transactionKey, key);
    await db.em().nativeUpdate(TransactionAttachment, { transactionAttachmentKey: earlier.transactionAttachmentKey }, { deletedAt: new Date() });

    const response = await http.as(household.appuser).post(`/v1/account/transaction/${transaction.transactionKey}/attachments`).send({ fileName: 'receipt.png', key });

    expect(response.status).toBe(400);
    expect(await db.em().count(TransactionAttachment, { deletedAt: null, storageKey: key }, { filters: false })).toBe(0);
  });

  it('keeps a stored object while another live row still names it', async () => {
    // Rows that shared a key before uploads were bound to their transaction can still exist on an
    // install whose data kept the unique index from being added; deleting one must not take the
    // other's file with it.
    const connection = db.em().getConnection();
    await connection.execute('drop index transaction_attachment_storage_key_live_unique');
    try {
      const household = await seedHousehold(db.em());
      const first = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
      const second = await addTransaction(db.em(), household, { amount: -9, date: new Date('2026-07-21T10:00:00.000Z'), status: 'BOOKED' });
      const key = attachmentKey(household.tenant.tenantKey);
      storage.objects.set(key, { bytes: PNG_BYTES, size: PNG_BYTES.length });
      const kept = await seedAttachment(household, first.transactionKey, key);
      const copy = await seedAttachment(household, second.transactionKey, key);

      const removeCopy = await http.as(household.appuser).delete(`/v1/account/transaction/${second.transactionKey}/attachments/${copy.transactionAttachmentKey}`);
      expect(removeCopy.status).toBe(204);
      expect(storage.objects.has(key)).toBe(true);

      const removeLast = await http.as(household.appuser).delete(`/v1/account/transaction/${first.transactionKey}/attachments/${kept.transactionAttachmentKey}`);
      expect(removeLast.status).toBe(204);
      expect(storage.objects.has(key)).toBe(false);
    } finally {
      await connection.execute('delete from transaction_attachment');
      await connection.execute('create unique index transaction_attachment_storage_key_live_unique on transaction_attachment (storage_key) where deleted_at is null');
    }
  });

  it.runIf(process.env['TEST_POSTGRES_URL'])('turns one issued upload into one attachment when two confirms race', async () => {
    const household = await seedHousehold(db.em());
    const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-07-20T10:00:00.000Z'), status: 'BOOKED' });
    const path = `/v1/account/transaction/${transaction.transactionKey}/attachments`;
    const key = await issueUpload(household.appuser, transaction.transactionKey);

    const responses = await Promise.all([0, 1, 2].map(() => http.as(household.appuser).post(path).send({ fileName: 'receipt.png', key })));

    expect(responses.map((response) => response.status).sort()).toEqual([201, 400, 400]);
    expect(await rowsWithKey(key)).toHaveLength(1);
  });
});
