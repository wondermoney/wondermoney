import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { type TestDatabase, useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import type { RenderedEmailOutcome } from '@service/email/email';

import { type AccountDeletedConfirmation, deleteWonderMoneyAccount } from '../account-deletion.service';

/*
 * The person whose account is deleted gets one email confirming it, at the address and in the
 * language the account had: sent after the deletion is saved, through a real email provider only,
 * never for the demo account, and never at the cost of the deletion itself.
 */

interface StoredAccount {
  deletedAt: Date | null;
  emailAddress: string;
}

const accepted: RenderedEmailOutcome = { providerMessageIds: ['provider-1'], type: 'accepted' };

async function storedAccount(db: TestDatabase, appuserKey: number): Promise<StoredAccount> {
  const row = await db.em().getConnection().execute<StoredAccount>(
    'select "deleted_at" as "deletedAt", "email_address" as "emailAddress" from "appuser" where "appuser_key" = ?',
    [appuserKey],
    'get',
  );
  return row;
}

/** Deletes the account as the route does: with the person's own `Appuser`, loaded before the deletion. */
async function deleteAccount(
  appuser: Appuser,
  confirmation: (data: AccountDeletedConfirmation) => Promise<RenderedEmailOutcome> | RenderedEmailOutcome,
  options: { adminEmail?: () => void; now?: Date } = {},
) {
  const sentry = { captureException: vi.fn() };
  await deleteWonderMoneyAccount(appuser, {
    adminEmail: options.adminEmail ?? vi.fn(),
    authAdmin: { deleteUser: vi.fn() },
    confirmationEmail: async (data) => confirmation(data),
    ...(options.now ? { now: options.now } : {}),
    sentry,
  });
  return sentry;
}

/** The account as a request loads it: through the request's own entity manager. */
async function loadAppuser(appuserKey: number, em = DI.em) {
  return em.findOneOrFail(Appuser, { appuserKey });
}

describe('the email confirming an account deletion', () => {
  const db = useTestDatabase();
  // A real provider; the default `log` driver sends nothing (see the test below).
  beforeEach(() => vi.stubEnv('EMAIL_DRIVER', 'resend'));
  afterEach(() => vi.unstubAllEnvs());

  it('goes once to the address and in the language the account had, after the deletion is saved', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const { appuserKey, emailAddress } = household.appuser;
    household.appuser.language = SupportedLanguages.PT;
    await em.flush();
    const sent: { data: AccountDeletedConfirmation; storedAtSend: StoredAccount }[] = [];

    await deleteAccount(await loadAppuser(appuserKey), async (data) => {
      sent.push({ data, storedAtSend: await storedAccount(db, appuserKey) });
      return accepted;
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.data).toMatchObject({ appuserKey, emailAddress, firstName: 'Owner', language: SupportedLanguages.PT });
    // Sent from outside the deletion: a separate connection already sees it saved and anonymised.
    expect(sent[0]?.storedAtSend.deletedAt).not.toBeNull();
    expect(sent[0]?.storedAtSend.emailAddress).not.toBe(emailAddress);
  });

  it('goes only to the person deleted, never to another member of their household', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const recipients: string[] = [];

    await deleteAccount(await loadAppuser(partner.appuserKey), (data) => {
      recipients.push(data.emailAddress);
      return accepted;
    });

    expect(recipients).toEqual([partner.emailAddress]);
    expect((await storedAccount(db, household.appuser.appuserKey)).deletedAt).toBeNull();
  });

  it('is sent once when the same deletion arrives twice, and the repeat changes nothing', async () => {
    const household = await seedHousehold(db.em());
    const { appuserKey } = household.appuser;
    // Two requests, each with its own entity manager, that both loaded the account before either
    // deleted it, as a double submit does.
    const [firstRequest, secondRequest] = [DI.em.fork(), DI.em.fork()];
    const first = await loadAppuser(appuserKey, firstRequest);
    const second = await loadAppuser(appuserKey, secondRequest);
    const send = vi.fn(() => accepted);
    const teamAlert = vi.fn();

    DI.em = firstRequest;
    await deleteAccount(first, send, { adminEmail: teamAlert, now: new Date('2026-11-01T10:00:00.000Z') });
    const deletedAt = (await storedAccount(db, appuserKey)).deletedAt;
    DI.em = secondRequest;
    await deleteAccount(second, send, { adminEmail: teamAlert, now: new Date('2026-11-02T10:00:00.000Z') });

    expect(send).toHaveBeenCalledTimes(1);
    expect(teamAlert).toHaveBeenCalledTimes(1);
    // The 30-day erasure counts from the first deletion, not from the repeat.
    expect((await storedAccount(db, appuserKey)).deletedAt).toEqual(deletedAt);
  });

  it('is neither rendered nor sent without an email provider, so the log never gets the address', async () => {
    vi.stubEnv('EMAIL_DRIVER', 'log');
    const household = await seedHousehold(db.em());
    const { appuserKey, emailAddress } = household.appuser;
    const send = vi.fn(() => accepted);

    await deleteAccount(await loadAppuser(appuserKey), send);

    expect(send).not.toHaveBeenCalled();
    expect((await storedAccount(db, appuserKey)).emailAddress).not.toBe(emailAddress);
  });

  it('goes to the owner alone when a household owner with a partner is deleted', async () => {
    const household = await seedHousehold(db.em());
    await addPartner(db.em(), household);
    const recipients: string[] = [];

    await deleteAccount(await loadAppuser(household.appuser.appuserKey), (data) => {
      recipients.push(data.emailAddress);
      return accepted;
    });

    expect(recipients).toEqual([household.appuser.emailAddress]);
  });

  it('is not sent for the demo account', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    household.appuser.accountType = AppuserAccountType.DEMO;
    await em.flush();
    const send = vi.fn(() => accepted);

    await deleteAccount(await loadAppuser(household.appuser.appuserKey), send);

    expect(send).not.toHaveBeenCalled();
  });

  it('does not undo or block the deletion when it fails to send, and reports the failure', async () => {
    const household = await seedHousehold(db.em());
    const { appuserKey, emailAddress } = household.appuser;

    const sentry = await deleteAccount(await loadAppuser(appuserKey), () => {
      throw new Error('email provider down');
    });

    const stored = await storedAccount(db, appuserKey);
    expect(stored.deletedAt).not.toBeNull();
    expect(stored.emailAddress).not.toBe(emailAddress);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('reports a send the email provider refuses', async () => {
    const household = await seedHousehold(db.em());

    const sentry = await deleteAccount(await loadAppuser(household.appuser.appuserKey), () => ({ errorCode: 'validation_error', retryable: false, type: 'rejected' }));

    expect((await storedAccount(db, household.appuser.appuserKey)).deletedAt).not.toBeNull();
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('is not sent when the deletion is not saved', async () => {
    const household = await seedHousehold(db.em());
    const { appuserKey, emailAddress } = household.appuser;
    const send = vi.fn(() => accepted);
    const transactional = DI.em.transactional.bind(DI.em);
    vi.spyOn(DI.em, 'transactional').mockImplementationOnce((work) => transactional(async (tx) => {
      await work(tx);
      throw new Error('commit failed');
    }));

    await expect(deleteAccount(await loadAppuser(appuserKey), send)).rejects.toThrow('commit failed');

    expect(send).not.toHaveBeenCalled();
    expect(await storedAccount(db, appuserKey)).toEqual({ deletedAt: null, emailAddress });
  });
});
