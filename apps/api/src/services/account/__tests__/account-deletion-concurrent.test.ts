import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Appuser } from '@entity/Appuser';
import type { RenderedEmailOutcome } from '@service/email/email';

import { type AccountDeletedConfirmation, deleteWonderMoneyAccount } from '../account-deletion.service';

/*
 * Two requests deleting the same account at the same moment, each on its own connection, as a
 * double submit does: the row lock lets one delete the account, and the other then finds it deleted.
 * The person gets one confirmation and the team one alert. Needs a real Postgres server (PGlite has a
 * single connection, so nothing runs concurrently there); skipped without TEST_POSTGRES_URL.
 */

const accepted: RenderedEmailOutcome = { providerMessageIds: ['provider-1'], type: 'accepted' };

describe.runIf(process.env['TEST_POSTGRES_URL'])('two deletions of one account at the same time', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  beforeEach(() => vi.stubEnv('EMAIL_DRIVER', 'resend'));
  afterEach(() => vi.unstubAllEnvs());

  it('send one confirmation and one team alert, and keep the first deletion time', async () => {
    const household = await seedHousehold(db.em());
    const { appuserKey } = household.appuser;
    const requests = [DI.em.fork(), DI.em.fork()];
    const accounts = await Promise.all(requests.map((em) => em.findOneOrFail(Appuser, { appuserKey })));
    const send = vi.fn(async (_confirmation: AccountDeletedConfirmation) => accepted);
    const teamAlert = vi.fn();
    const times = [new Date('2026-11-01T10:00:00.000Z'), new Date('2026-11-01T10:00:01.000Z')];

    // Each deletion reads `DI.em` synchronously when it starts its transaction, as each request's own context does.
    const deletions = requests.map((em, index) => {
      DI.em = em;
      return deleteWonderMoneyAccount(accounts[index] as Appuser, {
        adminEmail: teamAlert,
        authAdmin: { deleteUser: vi.fn() },
        confirmationEmail: send,
        now: times[index]!,
        sentry: { captureException: vi.fn() },
      });
    });
    await Promise.all(deletions);

    expect(send).toHaveBeenCalledTimes(1);
    expect(teamAlert).toHaveBeenCalledTimes(1);
    const stored = await db.em().getConnection().execute<{ deletedAt: Date | string }>(
      'select "deleted_at" as "deletedAt" from "appuser" where "appuser_key" = ?',
      [appuserKey],
      'get',
    );
    const deletedAt = new Date(stored.deletedAt).getTime();
    expect(times.map((time) => time.getTime())).toContain(deletedAt);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ deletedAt: new Date(deletedAt) });
  });
});
