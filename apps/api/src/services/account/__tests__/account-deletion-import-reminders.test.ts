import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Appuser } from '@entity/Appuser';
import { ImportReminder } from '@entity/ImportReminder';
import { KeyedRequest } from '@entity/KeyedRequest';
import { TransactionImportSession, TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import { sweepTransactionImportSessions } from '@service/transaction-import/transaction-import-sweep';

import { deleteWonderMoneyAccount } from '../account-deletion.service';

describe('deleting an account', () => {
  const db = useTestDatabase();

  it('erases which accounts its import reminders named at once, while the household and the other members\' stay', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const member = await addPartner(em, household);
    for (const appuserKey of [household.appuser, member]) em.create(ImportReminder, { accountKey: household.account, appuserKey, month: '2026-12-01', remindedAt: new Date() }, { partial: true });
    await em.flush();

    const appuser = await DI.em.findOneOrFail(Appuser, { appuserKey: member.appuserKey });
    await deleteWonderMoneyAccount(appuser, { adminEmail: vi.fn(), authAdmin: { deleteUser: vi.fn() }, now: new Date(), sentry: { captureException: vi.fn() } });

    const left = await db.em().fork().find(ImportReminder, {});
    expect(left.map((row) => row.appuserKey.appuserKey)).toEqual([household.appuser.appuserKey]);
  });

  it('erases the keys of its requests and what they were answered at once, and no one else\'s', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const member = await addPartner(em, household);
    const soon = new Date(Date.now() + 3_600_000);
    for (const appuserKey of [household.appuser, member]) em.create(KeyedRequest, { answerBody: '{"goal":{}}', answerStatus: 201, appuserKey, claim: randomUUID(), claimedUntil: soon, expiresAt: soon, keyHash: 'a'.repeat(64), tenantKey: household.tenant }, { partial: true });
    await em.flush();

    const appuser = await DI.em.findOneOrFail(Appuser, { appuserKey: member.appuserKey });
    await deleteWonderMoneyAccount(appuser, { adminEmail: vi.fn(), authAdmin: { deleteUser: vi.fn() }, now: new Date(), sentry: { captureException: vi.fn() } });

    const left = await db.em().fork().find(KeyedRequest, {});
    expect(left.map((row) => row.appuserKey.appuserKey)).toEqual([household.appuser.appuserKey]);
  });

  it('forgets at once which accounts its imports reached, in a household that continues, and keeps none later', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const member = await addPartner(em, household);
    const now = new Date('2027-01-05T12:00:00Z');
    const importedBy = (appuserKey: Appuser, input: Partial<TransactionImportSession>) => em.create(TransactionImportSession, {
      accountKey: household.account, appuserKey, committedAt: now, createdAt: now, expiresAt: now, format: 'generic-csv', publicId: randomUUID(), s3Bucket: 'csv', s3Key: randomUUID(),
      status: TransactionImportSessionStatus.SUCCEEDED, tenantKey: household.tenant, updatedAt: now, ...input,
    }, { partial: true });
    const reachedAccounts = { [household.account.accountKey]: '2026-12-30' };
    const summary = importedBy(member, { detailsDeletedAt: now, reachedAccounts });
    const cancelled = importedBy(member, { committedAt: undefined, reachedAccounts, status: TransactionImportSessionStatus.CANCELLED });
    // Its lines are still there: the sweep comes to it after the deletion.
    const recent = importedBy(member, {});
    const leftOpen = importedBy(member, { committedAt: undefined, status: TransactionImportSessionStatus.READY });
    const others = importedBy(household.appuser, { detailsDeletedAt: now, reachedAccounts });
    await em.flush();
    const stored = async () => new Map((await db.em().fork().find(TransactionImportSession, {}, { filters: false })).map((session) => [session.transactionImportSessionKey, session]));

    const appuser = await DI.em.findOneOrFail(Appuser, { appuserKey: member.appuserKey });
    await deleteWonderMoneyAccount(appuser, { adminEmail: vi.fn(), authAdmin: { deleteUser: vi.fn() }, now, sentry: { captureException: vi.fn() } });

    const after = await stored();
    for (const session of [summary, cancelled]) expect(after.get(session.transactionImportSessionKey)).toMatchObject({ reachedAccounts: null, updatedAt: now });
    expect(after.get(others.transactionImportSessionKey)?.reachedAccounts).toEqual(reachedAccounts);

    await sweepTransactionImportSessions({ em: db.em(), now: new Date('2027-01-13T03:30:00Z'), storage: { deleteObject: () => Promise.resolve() } });

    const swept = await stored();
    expect(swept.get(recent.transactionImportSessionKey)).toMatchObject({ detailsDeletedAt: expect.any(Date), reachedAccounts: null });
    expect(swept.has(cancelled.transactionImportSessionKey)).toBe(false);
    expect(swept.has(leftOpen.transactionImportSessionKey)).toBe(false);
  });
});
