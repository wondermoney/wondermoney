import { describe, expect, it, vi } from 'vitest';

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { SentEmail } from '@entity/SentEmail';
import type { RenderedEmailOutcome, WelcomeEmailInput } from '@service/email/email';
import { sendWelcomeEmailOnce, WELCOME_EMAIL_TYPE } from '@service/email/welcome-email.service';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

/** A provider that accepts every message and keeps what it was asked to send. */
function acceptingProvider() {
  const sent: WelcomeEmailInput[] = [];
  return {
    send: (input: WelcomeEmailInput): Promise<RenderedEmailOutcome> => {
      sent.push(input);
      return Promise.resolve({ providerMessageIds: [`message-${sent.length}`], type: 'accepted' });
    },
    sent,
  };
}

describe('the welcome email', () => {
  const db = useTestDatabase();

  const welcomeRow = (appuser: Appuser) => db.em().findOne(SentEmail, { appuser, emailType: WELCOME_EMAIL_TYPE });

  it('goes to a new account once, however often the sign-up asks for it', async () => {
    const { appuser } = await seedHousehold(db.em());
    const provider = acceptingProvider();

    const racing = await Promise.all([sendWelcomeEmailOnce(db.em(), appuser, provider), sendWelcomeEmailOnce(db.em(), appuser, provider)]);
    const again = await sendWelcomeEmailOnce(db.em(), appuser, provider);

    expect(racing.toSorted()).toEqual(['already-sent', 'sent']);
    expect(again).toBe('already-sent');
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]).toMatchObject({ emailAddress: appuser.emailAddress, firstName: 'Owner' });
    expect(await welcomeRow(appuser)).toMatchObject({ providerMessageIds: ['message-1'], providerOutcome: 'accepted', status: 'sent' });
  });

  it("is written in the account's language", async () => {
    const em = db.em();
    const { appuser } = await seedHousehold(em);
    appuser.language = SupportedLanguages.PT;
    await em.flush();
    const provider = acceptingProvider();

    await sendWelcomeEmailOnce(db.em(), appuser, provider);

    expect(provider.sent[0]?.language).toBe(SupportedLanguages.PT);
  });

  it("does not count one account's welcome as another's", async () => {
    const first = await seedHousehold(db.em());
    const second = await seedHousehold(db.em());
    const provider = acceptingProvider();

    await sendWelcomeEmailOnce(db.em(), first.appuser, provider);
    const outcome = await sendWelcomeEmailOnce(db.em(), second.appuser, provider);

    expect(outcome).toBe('sent');
    expect(provider.sent.map((input) => input.emailAddress)).toEqual([first.appuser.emailAddress, second.appuser.emailAddress]);
  });

  it("tells a member who joined through an invite whose household it is, and never another household's owner", async () => {
    const em = db.em();
    const joined = await seedHousehold(em);
    const other = await seedHousehold(em);
    joined.appuser.firstName = 'Marta';
    other.appuser.firstName = 'Rui';
    await em.flush();
    const member = await addPartner(em, joined, { role: HouseholdRole.VIEWER });
    const provider = acceptingProvider();

    await sendWelcomeEmailOnce(db.em(), member, provider);
    await sendWelcomeEmailOnce(db.em(), other.appuser, provider);

    expect(provider.sent[0]).toMatchObject({ emailAddress: member.emailAddress, householdOwnerName: 'Marta' });
    expect(provider.sent[1]?.emailAddress).toBe(other.appuser.emailAddress);
    expect(provider.sent[1]).not.toHaveProperty('householdOwnerName');
  });

  it('names the owner by their email address when they have no first name', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    household.appuser.firstName = '  ';
    await em.flush();
    const member = await addPartner(em, household);
    const provider = acceptingProvider();

    await sendWelcomeEmailOnce(db.em(), member, provider);

    expect(provider.sent[0]?.householdOwnerName).toBe(household.appuser.emailAddress);
  });

  it('records a provider that refuses the message, and is not sent again', async () => {
    const { appuser } = await seedHousehold(db.em());
    const send = vi.fn<(input: WelcomeEmailInput) => Promise<RenderedEmailOutcome>>().mockResolvedValue({ errorCode: 'validation_error', retryable: false, type: 'rejected' });

    const outcome = await sendWelcomeEmailOnce(db.em(), appuser, { send });
    const retried = await sendWelcomeEmailOnce(db.em(), appuser, { send });

    expect([outcome, retried]).toEqual(['failed', 'already-sent']);
    expect(send).toHaveBeenCalledOnce();
    expect(await welcomeRow(appuser)).toMatchObject({ providerOutcome: 'rejected', status: 'failed', terminalReason: 'validation_error' });
  });

  it('records a send that throws instead of passing the error on', async () => {
    const { appuser } = await seedHousehold(db.em());
    const send = vi.fn<(input: WelcomeEmailInput) => Promise<RenderedEmailOutcome>>().mockRejectedValue(new Error('SMTP connection refused'));

    await expect(sendWelcomeEmailOnce(db.em(), appuser, { send })).resolves.toBe('failed');
    expect(await welcomeRow(appuser)).toMatchObject({ status: 'failed', terminalReason: 'send_error' });
  });

  it('records a provider whose answer never came as unknown', async () => {
    const { appuser } = await seedHousehold(db.em());
    const send = vi.fn<(input: WelcomeEmailInput) => Promise<RenderedEmailOutcome>>().mockResolvedValue({ type: 'unknown' });

    await expect(sendWelcomeEmailOnce(db.em(), appuser, { send })).resolves.toBe('unknown');
    expect(await welcomeRow(appuser)).toMatchObject({ providerOutcome: 'unknown', status: 'unknown' });
  });

  it('never welcomes the demo account', async () => {
    const em = db.em();
    const { appuser } = await seedHousehold(em);
    appuser.accountType = AppuserAccountType.DEMO;
    await em.flush();
    const provider = acceptingProvider();

    await expect(sendWelcomeEmailOnce(db.em(), appuser, provider)).resolves.toBe('skipped');
    expect(provider.sent).toHaveLength(0);
    expect(await welcomeRow(appuser)).toBeNull();
  });
});
