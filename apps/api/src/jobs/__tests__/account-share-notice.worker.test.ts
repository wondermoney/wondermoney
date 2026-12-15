import type { Job } from 'pg-boss';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addShare, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { handleAccountShareNoticeJob } from '@app/jobs/account-share-notice.worker';
import { Account } from '@entity/Account';
import { AccountShare } from '@entity/AccountShare';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import type { sendAccountSharedEmail } from '@service/email/email';

/*
 * A member who linked the same bank account and chose to use the household's copy gets view access
 * to it. When that account was private, its owner hears about it: one email, to them, naming the
 * member and the account, and only while the share still stands.
 */

const silent = { info: vi.fn(), warn: vi.fn() };
const job = (accountShareKey: number) => ({ data: { accountShareKey }, id: `job-${accountShareKey}` }) as unknown as Job<unknown>;

describe('the account share notice', () => {
  const db = useTestDatabase();

  async function sharedPrivateAccount() {
    const em = db.em().fork();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const account = await addAccount(em, household, { isPrivate: true, name: 'Joint current account' });
    const share = await addShare(em, household, account, partner);
    return { account, household, partner, share };
  }

  const sender = () => vi.fn<typeof sendAccountSharedEmail>().mockResolvedValue({ providerMessageIds: ['m-1'], type: 'accepted' });

  it('emails the account owner once, naming the member and the account', async () => {
    const { account, household, share } = await sharedPrivateAccount();
    const sendEmail = sender();

    const outcome = await handleAccountShareNoticeJob(job(share.accountShareKey), { em: db.em().fork(), logger: silent, sendEmail });

    expect(outcome).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]?.[0]).toMatchObject({
      accountKey: account.accountKey,
      accountName: 'Joint current account',
      emailAddress: household.appuser.emailAddress,
      memberName: 'Partner',
    });
  });

  it('never names the member by their email address', async () => {
    const { partner, share } = await sharedPrivateAccount();
    await db.em().fork().nativeUpdate(Appuser, { appuserKey: partner.appuserKey }, { firstName: null }, { filters: false });
    const sendEmail = sender();

    await handleAccountShareNoticeJob(job(share.accountShareKey), { em: db.em().fork(), logger: silent, sendEmail });

    const sent = sendEmail.mock.calls[0]?.[0];
    expect(sent?.memberName).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain(partner.emailAddress);
  });

  it('sends nothing once the share is gone', async () => {
    const { share } = await sharedPrivateAccount();
    const em = db.em().fork();
    await em.nativeDelete(AccountShare, { accountShareKey: share.accountShareKey }, { filters: false });
    const sendEmail = sender();

    expect(await handleAccountShareNoticeJob(job(share.accountShareKey), { em: db.em().fork(), logger: silent, sendEmail })).toBe('skipped');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing for an account the household sees anyway', async () => {
    const { account, share } = await sharedPrivateAccount();
    await db.em().fork().nativeUpdate(Account, { accountKey: account.accountKey }, { isPrivate: false }, { filters: false });
    const sendEmail = sender();

    expect(await handleAccountShareNoticeJob(job(share.accountShareKey), { em: db.em().fork(), logger: silent, sendEmail })).toBe('skipped');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when the member has left the household', async () => {
    const { household, partner, share } = await sharedPrivateAccount();
    await db.em().fork().nativeUpdate(AppuserTenant, { appuserKey: partner, tenantKey: household.tenant }, { recordActive: false }, { filters: false });
    const sendEmail = sender();

    expect(await handleAccountShareNoticeJob(job(share.accountShareKey), { em: db.em().fork(), logger: silent, sendEmail })).toBe('skipped');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('retries a refusal the provider says may clear, and stops on one that will not', async () => {
    const { share } = await sharedPrivateAccount();
    const retryable = vi.fn<typeof sendAccountSharedEmail>().mockResolvedValue({ retryable: true, type: 'rejected' });
    await expect(handleAccountShareNoticeJob(job(share.accountShareKey), { em: db.em().fork(), logger: silent, sendEmail: retryable })).rejects.toThrow();

    const permanent = vi.fn<typeof sendAccountSharedEmail>().mockResolvedValue({ recipient: true, retryable: false, type: 'rejected' });
    expect(await handleAccountShareNoticeJob(job(share.accountShareKey), { em: db.em().fork(), logger: silent, sendEmail: permanent })).toBe('not_sent');
  });
});
