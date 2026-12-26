import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Appuser } from '@entity/Appuser';
import { ImportReminder } from '@entity/ImportReminder';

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
});
