import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { SentEmail } from '@entity/SentEmail';
import { isBankProviderEnabled } from '@service/bank-providers/registry';
import { canEmailBankKeySetupLink, sendBankKeySetupLink } from '@service/email/bank-key-setup-link-email.service';
import type { RenderedEmailOutcome } from '@service/email/email';

vi.mock('@service/bank-providers/registry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/bank-providers/registry')>(),
  isBankProviderEnabled: vi.fn(() => true),
}));

const SMTP = { SMTP_HOST: 'smtp.example.com' } as unknown as NodeJS.ProcessEnv;

describe('whether the server can email the bank key setup link', () => {
  afterEach(() => vi.mocked(isBankProviderEnabled).mockReturnValue(true));

  it('can with an email provider and a web address', () => {
    expect(canEmailBankKeySetupLink(SMTP, 'https://app.example.test')).toBe(true);
    expect(canEmailBankKeySetupLink(SMTP, 'http://192.168.1.20:3000')).toBe(true);
  });

  it('cannot when email only reaches the log', () => {
    expect(canEmailBankKeySetupLink({}, 'https://app.example.test')).toBe(false);
  });

  it.each(['', 'app.example.test', 'wondermoney://home'])('cannot with %j as its web address', (address) => {
    expect(canEmailBankKeySetupLink(SMTP, address)).toBe(false);
  });

  it('cannot where Enable Banking is off, as there is no key to set up', () => {
    vi.mocked(isBankProviderEnabled).mockReturnValue(false);
    expect(canEmailBankKeySetupLink(SMTP, 'https://app.example.test')).toBe(false);
  });
});

describe('two requests that overlap', () => {
  const db = useTestDatabase();
  let household: Household;
  beforeEach(async () => { household = await seedHousehold(db.em()); });

  const ACCEPTED: RenderedEmailOutcome = { providerMessageIds: ['message-1'], type: 'accepted' };
  const REFUSED: RenderedEmailOutcome = { errorCode: 'EAUTH', retryable: false, type: 'rejected' };
  const row = () => db.em().fork().findOneOrFail(SentEmail, { emailType: 'bank-key-setup-link:v1' });

  /** Starts a send the provider holds until `answer`. */
  async function start() {
    let settle: (outcome: RenderedEmailOutcome) => void = () => undefined;
    let begun: () => void = () => undefined;
    const reached = new Promise<void>((resolve) => { begun = resolve; });
    const result = sendBankKeySetupLink(db.em(), household.appuser, 'activate', {
      send: () => new Promise((resolve) => {
        settle = resolve;
        begun();
      }),
    });
    await reached;
    return { answer: (outcome: RenderedEmailOutcome) => { settle(outcome); return result; } };
  }

  it.each([['unknown', { type: 'unknown' }], ['a refusal', REFUSED]] as const)('keeps the later one as sent when the slow first ends as %s', async (_name, outcome) => {
    const first = await start();
    const second = await start();
    expect(await second.answer(ACCEPTED)).toBe('sent');
    expect(await first.answer(outcome)).not.toBe('sent');

    expect(await row()).toMatchObject({ attemptCount: 2, providerMessageIds: ['message-1'], providerOutcome: 'accepted', status: 'sent', terminalReason: null });
  });

  it('keeps the first as sent when the second, still under way, is refused', async () => {
    const first = await start();
    const second = await start();
    await first.answer(ACCEPTED);
    await second.answer(REFUSED);
    expect(await row()).toMatchObject({ providerOutcome: 'accepted', status: 'sent' });
  });

  it('says sent when the first goes after the second was refused, and leaves a slow failure to the last request', async () => {
    const first = await start();
    const second = await start();
    const third = await start();
    await first.answer({ type: 'unknown' });
    expect(await row()).toMatchObject({ status: 'sending' });
    await third.answer(REFUSED);
    expect(await row()).toMatchObject({ status: 'failed', terminalReason: 'EAUTH' });
    await second.answer(ACCEPTED);
    expect(await row()).toMatchObject({ providerOutcome: 'accepted', status: 'sent', terminalReason: null });
  });
});
