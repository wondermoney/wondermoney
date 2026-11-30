import { describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { SentEmail } from '@entity/SentEmail';
import type { RenderedEmailOutcome } from '@service/email/email';
import {
  type SecurityAlertEmailInput,
  type SecurityEmailRequest,
  securityEmailType,
  sendSecurityEmailOnce,
} from '@service/email/security-email.service';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

function acceptingProvider() {
  const sent: SecurityAlertEmailInput[] = [];
  return {
    send: (input: SecurityAlertEmailInput): Promise<RenderedEmailOutcome> => {
      sent.push(input);
      return Promise.resolve({ providerMessageIds: [`message-${sent.length}`], type: 'accepted' });
    },
    sent,
  };
}

/*
 * A security email goes once per event, to the account it happened to, in its language. A hook that
 * runs again for the same event sends nothing more; the next event sends again.
 */
describe('security emails', () => {
  const db = useTestDatabase();
  const at = new Date('2026-11-30T14:05:00Z');
  const request = (appuser: Appuser, overrides: Partial<SecurityEmailRequest> = {}): SecurityEmailRequest => ({
    authUserId: appuser.externalUserId,
    device: { browser: 'Firefox', kind: 'browser', os: 'Windows' },
    event: 'password_changed',
    eventKey: String(at.getTime()),
    occurredAt: at,
    ...overrides,
  });
  const rows = (appuser: Appuser) => db.em().find(SentEmail, { appuser }, { orderBy: { sentEmailKey: 'asc' } });

  it('goes once per event, however often its hook runs, and again for the next event', async () => {
    const { appuser } = await seedHousehold(db.em());
    const provider = acceptingProvider();

    const racing = await Promise.all([sendSecurityEmailOnce(db.em(), request(appuser), provider), sendSecurityEmailOnce(db.em(), request(appuser), provider)]);
    const again = await sendSecurityEmailOnce(db.em(), request(appuser), provider);
    const next = await sendSecurityEmailOnce(db.em(), request(appuser, { eventKey: String(at.getTime() + 60_000) }), provider);
    const otherEvent = await sendSecurityEmailOnce(db.em(), request(appuser, { event: 'two_factor_disabled' }), provider);

    expect(racing.toSorted()).toEqual(['already-sent', 'sent']);
    expect([again, next, otherEvent]).toEqual(['already-sent', 'sent', 'sent']);
    expect(provider.sent.map((input) => input.event)).toEqual(['password_changed', 'password_changed', 'two_factor_disabled']);
    expect(provider.sent[0]).toEqual({
      device: { browser: 'Firefox', kind: 'browser', os: 'Windows' },
      emailAddress: appuser.emailAddress,
      event: 'password_changed',
      firstName: 'Owner',
      language: SupportedLanguages.EN,
      occurredAt: at,
    });
    expect((await rows(appuser)).map((row) => row.status)).toEqual(['sent', 'sent', 'sent']);
  });

  it('goes only to the account the event happened to, and the same event on another account is its own', async () => {
    const first = await seedHousehold(db.em());
    const second = await seedHousehold(db.em());
    const provider = acceptingProvider();

    expect(await sendSecurityEmailOnce(db.em(), request(first.appuser), provider)).toBe('sent');
    expect(await sendSecurityEmailOnce(db.em(), request(second.appuser), provider)).toBe('sent');

    expect(provider.sent.map((input) => input.emailAddress)).toEqual([first.appuser.emailAddress, second.appuser.emailAddress]);
    expect(await rows(first.appuser)).toHaveLength(1);
    expect(await rows(second.appuser)).toHaveLength(1);
  });

  it("is written in the account's language", async () => {
    const em = db.em();
    const { appuser } = await seedHousehold(em);
    appuser.language = SupportedLanguages.IT;
    await em.flush();
    const provider = acceptingProvider();

    await sendSecurityEmailOnce(db.em(), request(appuser), provider);

    expect(provider.sent[0]?.language).toBe(SupportedLanguages.IT);
  });

  it('sends nothing to the demo account, to a deleted account, or before the account exists', async () => {
    const em = db.em();
    const demo = await seedHousehold(em);
    demo.appuser.accountType = AppuserAccountType.DEMO;
    const deleted = await seedHousehold(em);
    deleted.appuser.deletedAt = new Date();
    await em.flush();
    const provider = acceptingProvider();

    expect(await sendSecurityEmailOnce(db.em(), request(demo.appuser), provider)).toBe('skipped');
    expect(await sendSecurityEmailOnce(db.em(), request(deleted.appuser), provider)).toBe('skipped');
    expect(await sendSecurityEmailOnce(db.em(), { ...request(demo.appuser), authUserId: 'not-set-up-yet' }, provider)).toBe('skipped');
    expect(provider.sent).toEqual([]);
    expect(await db.em().count(SentEmail, {})).toBe(0);
  });

  it('records a send that failed and does not try it again', async () => {
    const { appuser } = await seedHousehold(db.em());
    const failing = { send: vi.fn(() => Promise.reject(new Error('SMTP connection refused'))) };

    expect(await sendSecurityEmailOnce(db.em(), request(appuser), failing)).toBe('failed');
    expect(await sendSecurityEmailOnce(db.em(), request(appuser), failing)).toBe('already-sent');

    expect(failing.send).toHaveBeenCalledTimes(1);
    expect(await rows(appuser)).toEqual([expect.objectContaining({ status: 'failed', terminalReason: 'send_error' })]);
  });

  it('keys an event that would not fit the record by a hash of its key', () => {
    const long = 'x'.repeat(200);
    expect(securityEmailType('passkey_added', long)).toHaveLength(`security:passkey_added:`.length + 32);
    expect(securityEmailType('passkey_added', long)).toBe(securityEmailType('passkey_added', long));
    expect(securityEmailType('passkey_added', long)).not.toBe(securityEmailType('passkey_added', `${long}y`));
  });
});
