import { beforeEach, describe, expect, it, vi } from 'vitest';

import { accountLocale } from '@utils/account-language';

import type { BankRecoveryEmailInput } from '../email';

const { loggerInfo, loggerWarn, resendCtor, resendSendMock } = vi.hoisted(() => {
  const resendSend = vi.fn();
  return {
    loggerInfo: vi.fn(),
    loggerWarn: vi.fn(),
    resendCtor: vi.fn(function () { return { emails: { send: resendSend } }; }),
    resendSendMock: resendSend,
  };
});

vi.mock('@utils/logger', () => ({
  default: { error: vi.fn(), info: loggerInfo, warn: loggerWarn },
}));

vi.mock('resend', () => ({ Resend: resendCtor }));

const loadModule = async (nodeEnv: string) => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('RESEND_API_KEY', 'resend-key');
  vi.stubEnv('RESEND_FROM_EMAIL', 'hello@wonder.money');
  vi.stubEnv('RESEND_FROM_NAME', 'Wonder.money');
  vi.stubEnv('EMAIL_OPT_OUT_SIGNING_SECRET', 'test-opt-out-secret-that-is-long-enough-000');
  vi.stubEnv('SUPPORT_EMAIL', 'support@wonder.money');
  return import('../email');
};

describe('internal admin emails', () => {
  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    loggerInfo.mockReset();
    vi.unstubAllEnvs();
  });

  it('routes a signup alert to the team inbox and returns the provider outcome', async () => {
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id' }, error: null });
    const { sendSignupEmail } = await loadModule('production');
    const outcome = await sendSignupEmail({ userEmail: `test-${crypto.randomUUID()}@wonder.money` }, 'FR');

    expect(outcome.type).toBe('accepted');
    expect(resendSendMock).toHaveBeenCalledOnce();
    expect(resendSendMock.mock.calls[0]?.[0]).toMatchObject({ to: 'support@wonder.money' });
  });

  it('renders the admin account deleted email as branded HTML to support@ with the detail rows', async () => {
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id' }, error: null });
    const { sendAccountDeletedEmail } = await loadModule('production');

    await sendAccountDeletedEmail({
      appuserKey: 123,
      deletedAt: new Date('2026-07-07T12:00:00.000Z'),
      userEmail: 'user@example.com',
    });

    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload.to).toBe('support@wonder.money');
    expect(payload.subject).toBe('WonderMoney - Account deleted');
    expect(payload.html).toContain('Account deleted');
    expect(payload.html).toContain('user@example.com');
    expect(payload.html).toContain('123');
    expect(payload.html).toContain('2026-07-07T12:00:00.000Z');
    expect(payload).not.toHaveProperty('attachments');
  });
});

describe('rendered Resend boundary', () => {
  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    loggerInfo.mockReset();
    vi.unstubAllEnvs();
  });

  it('sends HTML/text/headers via Resend and captures the message id', async () => {
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id-1' }, error: null });
    const { sendRenderedEmail } = await loadModule('production');
    const outcome = await sendRenderedEmail({
      headers: { 'List-Unsubscribe': '<https://api.example/unsubscribe?token=redacted>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      html: '<p>financial</p>',
      subject: 'Resumo',
      text: 'financial',
      to: { email: 'user@example.com', name: 'User' },
    });
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload).toMatchObject({
      from: '"Wonder.money" <hello@wonder.money>',
      headers: { 'List-Unsubscribe': '<https://api.example/unsubscribe?token=redacted>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      html: '<p>financial</p>',
      subject: 'Resumo',
      text: 'financial',
      to: '"User" <user@example.com>',
    });
    expect(payload).not.toHaveProperty('template');
    expect(payload).not.toHaveProperty('replyTo');
    expect(outcome).toEqual({ providerMessageIds: ['resend-id-1'], type: 'accepted' });
  });

  it('includes a replyTo address when provided', async () => {
    resendSendMock.mockResolvedValue({ data: { id: 'x' }, error: null });
    const { sendRenderedEmail } = await loadModule('production');
    await sendRenderedEmail({ headers: { test: 'set' }, html: 'h', replyTo: { email: 'support@wonder.money' }, subject: 's', text: 't', to: { email: 'u@example.com' } });
    expect(resendSendMock.mock.calls[0]?.[0].replyTo).toBe('support@wonder.money');
  });

  it('defaults the sender to RESEND_FROM_EMAIL', async () => {
    resendSendMock.mockResolvedValue({ data: { id: 'x' }, error: null });
    const { sendRenderedEmail } = await loadModule('production');
    await sendRenderedEmail({ headers: {}, html: 'h', subject: 's', text: 't', to: { email: 'u@example.com' } });
    expect(resendSendMock.mock.calls[0]?.[0].from).not.toContain('someone@example.com');
  });

  it('overrides the sender when a personal from is supplied', async () => {
    // The founder outreach must arrive from a person. Defaulting it to
    // the product's `hello@` sender would make a reply-seeking personal note
    // read as marketing.
    resendSendMock.mockResolvedValue({ data: { id: 'x' }, error: null });
    const { sendRenderedEmail } = await loadModule('production');
    await sendRenderedEmail({ from: { email: 'someone@example.com', name: 'Someone' }, headers: {}, html: 'h', subject: 's', text: 't', to: { email: 'u@example.com' } });
    expect(resendSendMock.mock.calls[0]?.[0].from).toBe('"Someone" <someone@example.com>');
  });

  it.each([
    [{ data: null, error: { message: 'x', name: 'rate_limit_exceeded', statusCode: 429 } }, { errorCode: 'rate_limit_exceeded', retryable: true, type: 'rejected' }],
    [{ data: null, error: { message: 'x', name: 'internal_server_error', statusCode: 500 } }, { errorCode: 'internal_server_error', retryable: true, type: 'rejected' }],
    [{ data: null, error: { message: 'x', name: 'validation_error', statusCode: 422 } }, { errorCode: 'validation_error', retryable: false, type: 'rejected' }],
    [{ data: null, error: { message: 'x', name: 'invalid_from_address', statusCode: 403 } }, { errorCode: 'invalid_from_address', retryable: false, type: 'rejected' }],
    [{ data: null, error: { message: 'Invalid `to` field. The email address needs to follow the `email@example.com` format.', name: 'validation_error', statusCode: 422 } }, { errorCode: 'validation_error', recipient: true, retryable: false, type: 'rejected' }],
    [{ data: null, error: { message: 'API key is invalid', name: 'invalid_api_key', statusCode: 403 } }, { errorCode: 'invalid_api_key', retryable: false, type: 'rejected' }],
    [{ data: null, error: { message: 'Missing API key in the authorization header.', name: 'missing_api_key', statusCode: 401 } }, { errorCode: 'missing_api_key', retryable: false, type: 'rejected' }],
    [{ data: null, error: { message: 'Unable to fetch data.', name: 'application_error', statusCode: null } }, { type: 'unknown' }],
  ])('classifies Resend error responses', async (response, expected) => {
    resendSendMock.mockResolvedValue(response);
    const { sendRenderedEmail } = await loadModule('production');
    await expect(sendRenderedEmail({ headers: { test: 'set' }, html: 'h', subject: 's', text: 't', to: { email: 'u@example.com' } })).resolves.toEqual(expected);
  });

  it('treats a success response without an id as unknown', async () => {
    resendSendMock.mockResolvedValue({ data: null, error: null });
    const { sendRenderedEmail } = await loadModule('production');
    await expect(sendRenderedEmail({ headers: { test: 'set' }, html: 'h', subject: 's', text: 't', to: { email: 'u@example.com' } })).resolves.toEqual({ type: 'unknown' });
  });

  it('intercepts before making a Resend request', async () => {
    const { sendRenderedEmail } = await loadModule('test');
    await expect(sendRenderedEmail({ headers: { test: 'set' }, html: 'h', subject: 's', text: 't', to: { email: 'u@example.com' } })).resolves.toEqual({ type: 'intercepted' });
    expect(resendSendMock).not.toHaveBeenCalled();
  });

  it('hands the API token reminder idempotency key to Resend, so a retried reminder is not sent twice', async () => {
    resendSendMock.mockResolvedValue({ data: { id: 'x' }, error: null });
    const { sendApiTokenExpiryEmail } = await loadModule('production');
    await sendApiTokenExpiryEmail({ email: 'u@example.com' }, { expiresAt: new Date('2026-11-20T10:00:00Z'), idempotencyKey: 'api-token-expiry:7:2026-11-20T10:00:00.000Z', language: 'EN', tokenName: 'Dashboard' });
    expect(resendSendMock.mock.calls[0]?.[1]).toMatchObject({ idempotencyKey: 'api-token-expiry:7:2026-11-20T10:00:00.000Z' });
  });

  it('confirms an account deletion to the address it had, in its language, as account mail Resend sends once per deletion', async () => {
    resendSendMock.mockResolvedValue({ data: { id: 'x' }, error: null });
    const { sendAccountDeletedConfirmationEmail } = await loadModule('production');
    const deletion = { appuserKey: 7, deletedAt: new Date('2026-11-20T10:00:00Z'), emailAddress: 'gone@example.com', firstName: 'Ana', language: 'PT' } as const;

    await sendAccountDeletedConfirmationEmail(deletion);
    await sendAccountDeletedConfirmationEmail(deletion);
    await sendAccountDeletedConfirmationEmail({ ...deletion, appuserKey: 8 });

    const [payload, options] = resendSendMock.mock.calls[0] ?? [];
    expect(payload.to).toBe('"Ana" <gone@example.com>');
    expect(payload.replyTo).toBe('support@wonder.money');
    expect(payload.html).toContain('lang="pt"');
    expect(payload).not.toHaveProperty('headers');
    expect(payload.html).not.toMatch(/unsubscribe|email-opt-out/i);
    const keys = resendSendMock.mock.calls.map((call) => (call[1] as { idempotencyKey?: string }).idempotencyKey);
    expect(options.idempotencyKey).toEqual(expect.any(String));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});

describe('legacy sendEmail via Resend', () => {
  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id' }, error: null });
    loggerInfo.mockReset();
    vi.unstubAllEnvs();
  });

  it('renders the support request as branded HTML through Resend to support@', async () => {
    const { sendSupportEmail } = await loadModule('production');
    await sendSupportEmail({ email: 'user@example.com', message: 'Please help me', name: 'Ada' });
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload).toMatchObject({
      from: '"Wonder.money" <hello@wonder.money>',
      replyTo: '"Ada" <user@example.com>',
      subject: 'WonderMoney - Support',
      to: 'support@wonder.money',
    });
    expect(payload.html).toContain('Support request');
    expect(payload.html).toContain('Please help me');
    expect(payload.html).toContain('Ada');
    expect(payload.html).toContain('user@example.com');
    expect(payload).not.toHaveProperty('attachments');
    expect(payload).not.toHaveProperty('template');
  });

  it('sends a support request without a name with replies going to the bare address', async () => {
    const { sendSupportEmail } = await loadModule('production');
    await sendSupportEmail({ email: 'user@example.com', message: 'Please help me', name: ' ' });
    expect(resendSendMock.mock.calls[0]?.[0].replyTo).toBe('user@example.com');
  });

  it('emails in-app feedback to the support inbox with replies going to the user', async () => {
    const { sendFeedbackEmail } = await loadModule('production');
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id' }, error: null });

    const outcome = await sendFeedbackEmail({ email: 'user@example.com', message: 'The chart is wrong', name: 'Ada', page: '/budgets', type: 'bug' });

    expect(outcome).toEqual({ providerMessageIds: ['resend-id'], type: 'accepted' });
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload).toMatchObject({ replyTo: '"Ada" <user@example.com>', to: 'support@wonder.money' });
    expect(payload.html).toContain('The chart is wrong');
    expect(payload.html).toContain('/budgets');
  });

  it('reports feedback the provider refused as not delivered', async () => {
    const { sendFeedbackEmail } = await loadModule('production');
    resendSendMock.mockResolvedValue({ data: null, error: { name: 'validation_error', statusCode: 422 } });

    const outcome = await sendFeedbackEmail({ email: 'user@example.com', message: 'Hi', type: 'other' });

    expect(outcome.type).toBe('rejected');
  });

});

describe('bank recovery email provider seam', () => {
  const input = {
    incidentId: 'incident-123',
    language: 'EN' as const,
    recipient: 'private@example.com',
    recoveryUrl: 'https://app.wonder.money/accounts',
    templateVersion: 'bank-recovery-v1',
    unsubscribe: {
      headers: { 'List-Unsubscribe': '<https://api.wonder.money/v1/marketing/email-opt-out?token=abc>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      url: 'https://app.wonder.money/en/unsubscribe?token=abc',
    },
  };

  const ACCEPTED_ID = '11111111-2222-4333-8444-555555555555';

  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    resendSendMock.mockResolvedValue({ data: { id: ACCEPTED_ID }, error: null });
    loggerInfo.mockReset();
    vi.unstubAllEnvs();
  });

  it('does not construct a Resend client at import time', async () => {
    vi.resetModules();
    await expect(import('../email')).resolves.toBeDefined();
    expect(resendCtor).not.toHaveBeenCalled();
  });

  it.each([
    { heading: 'bring in your bank data', language: 'EN' as const, subject: 'Your bank\'s first sync is incomplete' },
    { heading: 'Vamos trazer os dados do teu banco', language: 'PT' as const, subject: 'A primeira sincronização do teu banco está incompleta' },
    { heading: 'Vamos a traer los datos de tu banco', language: 'ES' as const, subject: 'La primera sincronización de tu banco está incompleta' },
  ])('renders the $language bank-recovery nudge as branded HTML with a List-Unsubscribe header + idempotency key', async ({ heading, language, subject }) => {
    resendSendMock.mockResolvedValue({ data: { id: ACCEPTED_ID }, error: null });
    const { sendBankRecoveryEmail } = await loadModule('staging');

    await sendBankRecoveryEmail({ ...input, language });

    expect(resendSendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '"Wonder.money" <hello@wonder.money>',
        headers: { 'List-Unsubscribe': '<https://api.wonder.money/v1/marketing/email-opt-out?token=abc>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        subject,
        to: 'private@example.com',
      }),
      { idempotencyKey: 'incident-123:bank-recovery-v1' },
    );
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload.html).toContain(heading);
    expect(payload.html).toContain('https://app.wonder.money/accounts');
    // A notification: its footer links its own unsubscribe page and the notification settings.
    expect(payload.html).toContain('href="https://app.wonder.money/en/unsubscribe?token=abc"');
    expect(payload.html).toContain(`https://app.example.test/${language.toLowerCase()}/settings?tab=notifications`);
    // The copy offers help by reply, and replies reach the team inbox.
    expect(payload.replyTo).toBe('support@wonder.money');
  });

  it('neither offers help by reply nor sets a reply-to without a team inbox', async () => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    const withInbox = async () => {
      await sendBankRecoveryEmail(input);
      return resendSendMock.mock.calls.at(-1)?.[0] as { replyTo?: string; text: string };
    };
    const replying = await withInbox();
    vi.stubEnv('SUPPORT_EMAIL', '');
    const silent = await withInbox();

    expect(replying.text).toMatch(/reply/iu);
    expect(silent.text).not.toMatch(/reply/iu);
    expect(silent).not.toHaveProperty('replyTo');
  });

  it('renders the real bank name in the step visual when known', async () => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    await sendBankRecoveryEmail({ ...input, bankName: 'Banco Exemplo' });
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload.html).toContain('Banco Exemplo');
  });

  it('falls back to generic step copy when the bank name is unknown', async () => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    await sendBankRecoveryEmail(input);
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload.html).toMatch(/>Your bank is connected</u);
  });

  it.each([
    [{ ...input, language: 'NL' }, 'invalid_language'],
    [{ ...input, recoveryUrl: 'http://app.wonder.money/accounts' }, 'invalid_recovery_url'],
    [{ ...input, recoveryUrl: 'https://user:secret@app.wonder.money/accounts' }, 'invalid_recovery_url'],
  ])('rejects invalid input before creating a client', async (invalidInput, code) => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    await expect(sendBankRecoveryEmail(invalidInput as unknown as BankRecoveryEmailInput)).resolves.toEqual({ code, status: 'pre_acceptance_permanent' });
    expect(resendCtor).not.toHaveBeenCalled();
    expect(resendSendMock).not.toHaveBeenCalled();
  });

  it('returns a single provider message id on success', async () => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    await expect(sendBankRecoveryEmail(input)).resolves.toEqual({ messageId: ACCEPTED_ID });
  });

  it.each(['test', 'development'])('intercepts the nudge outside production (%s) without contacting a provider', async (nodeEnv) => {
    vi.stubEnv('EMAIL_DELIVERY_MODE', '');
    const { sendBankRecoveryEmail } = await loadModule(nodeEnv);
    const send = vi.fn();

    await expect(sendBankRecoveryEmail(input)).resolves.toEqual({ code: 'intercepted', status: 'pre_acceptance_permanent' });
    await expect(sendBankRecoveryEmail(input, { send })).resolves.toEqual({ code: 'intercepted', status: 'pre_acceptance_permanent' });
    expect(send).not.toHaveBeenCalled();
    expect(resendCtor).not.toHaveBeenCalled();
    expect(resendSendMock).not.toHaveBeenCalled();
  });

  it('sends the nudge outside production when EMAIL_DELIVERY_MODE opts in', async () => {
    vi.stubEnv('EMAIL_DELIVERY_MODE', 'live');
    const { sendBankRecoveryEmail } = await loadModule('development');
    await expect(sendBankRecoveryEmail(input)).resolves.toEqual({ messageId: ACCEPTED_ID });
    expect(resendSendMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ idempotencyKey: 'incident-123:bank-recovery-v1' }));
  });

  it('returns provider_timeout when the signal is already aborted', async () => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    const controller = new AbortController();
    controller.abort();
    const send = vi.fn();
    await expect(sendBankRecoveryEmail({ ...input, signal: controller.signal }, { send })).resolves.toEqual({ code: 'provider_timeout', status: 'ambiguous' });
    expect(send).not.toHaveBeenCalled();
  });

  it('classifies a missing Resend API key as a retryable local setup failure', async () => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    vi.stubEnv('EMAIL_DRIVER', 'resend');
    vi.stubEnv('RESEND_API_KEY', '');
    await expect(sendBankRecoveryEmail(input)).resolves.toEqual({ code: 'local_provider_setup_failed', status: 'pre_acceptance_retryable' });
    expect(resendSendMock).not.toHaveBeenCalled();
  });

  it.each([400, 401, 403, 422] as const)('classifies documented %i rejection as pre-acceptance permanent', async (statusCode) => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    const send = vi.fn().mockResolvedValue({ data: null, error: { message: 'raw secret body', name: 'validation_error', statusCode } });
    await expect(sendBankRecoveryEmail(input, { send })).resolves.toEqual({ code: `provider_rejected_${statusCode}`, status: 'pre_acceptance_permanent' });
  });

  it('classifies an explicit provider 429 as retryable without leaking provider details', async () => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    const send = vi.fn().mockResolvedValue({ data: null, error: { message: `secret for ${input.recipient}`, name: 'rate_limit_exceeded', statusCode: 429 } });
    const outcome = await sendBankRecoveryEmail(input, { send });
    expect(outcome).toEqual({ code: 'provider_rate_limited', status: 'pre_acceptance_retryable' });
    expect(JSON.stringify(outcome)).not.toContain(input.recipient);
    expect(JSON.stringify(outcome)).not.toContain('secret');
  });

  it.each([
    [{ data: null, error: { message: 'x', name: 'internal_server_error', statusCode: 500 } }, { code: 'provider_5xx', status: 'ambiguous' }],
    [{ data: null, error: { message: 'Unable to fetch data.', name: 'application_error', statusCode: null } }, { code: 'provider_network_error', status: 'ambiguous' }],
  ])('classifies server and unresolved-network errors as ambiguous', async (result, expected) => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    const send = vi.fn().mockResolvedValue(result);
    await expect(sendBankRecoveryEmail(input, { send })).resolves.toEqual(expected);
  });

  it('classifies a thrown send as ambiguous provider_unknown without leaking the error', async () => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    const send = vi.fn().mockRejectedValue(new Error('private boom detail'));
    const outcome = await sendBankRecoveryEmail(input, { send });
    expect(outcome).toEqual({ code: 'provider_unknown', status: 'ambiguous' });
    expect(JSON.stringify(outcome)).not.toContain('private');
    expect(loggerInfo).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: null },
    { data: { id: 'not-a-uuid' }, error: null },
  ])('treats a malformed provider success as ambiguous', async (result) => {
    const { sendBankRecoveryEmail } = await loadModule('staging');
    const send = vi.fn().mockResolvedValue(result);
    await expect(sendBankRecoveryEmail(input, { send })).resolves.toEqual({ code: 'provider_malformed_response', status: 'ambiguous' });
  });
});

describe('transactional user emails (welcome)', () => {
  const user = { emailAddress: 'user@example.com', firstName: 'Ada', language: 'EN' as const };

  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id' }, error: null });
    loggerInfo.mockReset();
    vi.unstubAllEnvs();
  });

  it.each(['EN', 'PT', 'ES', 'IT', 'FR', 'DE'] as const)('marks only the actual welcome action in %s, with no recipient parameters', async (language) => {
    const { sendWelcomeEmail } = await loadModule('production');
    for (const joined of [false, true]) {
      await sendWelcomeEmail({ ...user, ...(joined ? { householdOwnerName: 'Grace' } : {}), language, markAction: true });
      const { headers, html, text } = resendSendMock.mock.calls.at(-1)?.[0] as { headers?: object; html: string; text: string };
      const home = `https://app.example.test/${accountLocale(language)}`;
      const url = `${home}${joined ? '' : '/accounts'}?utm_source=wondermoney&utm_medium=email&utm_campaign=welcome_${joined ? 'home' : 'setup'}`;
      expect(html.match(/href="[^"]*utm_[^"]*"/gu)).toEqual([`href="${url.replaceAll('&', '&amp;')}"`]);
      expect(html).toContain(`href="${home}/settings"`);
      expect(text).toContain(url);
      expect(headers).toBeUndefined();
    }
  });

  it('renders the welcome email as account mail: an add-an-account CTA, a settings link and no unsubscribe', async () => {
    const { sendWelcomeEmail } = await loadModule('production');
    await sendWelcomeEmail(user);
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload.to).toBe('"Ada" <user@example.com>');
    expect(payload.subject).toContain('Welcome to WonderMoney');
    expect(payload.html).toContain('Welcome to WonderMoney');
    expect(payload.html).toContain('href="https://app.example.test/en/accounts"');
    expect(payload.html).toContain('href="https://app.example.test/en/settings"');
    expect(payload.html).not.toContain('email-opt-out');
    expect(payload).not.toHaveProperty('headers');
  });

  it('invites a reply and sets the team inbox as reply-to only when the server has one', async () => {
    const { sendWelcomeEmail } = await loadModule('production');
    await sendWelcomeEmail(user);
    const replying = resendSendMock.mock.calls.at(-1)?.[0] as { replyTo?: string; text: string };
    vi.stubEnv('SUPPORT_EMAIL', '');
    await sendWelcomeEmail(user);
    const silent = resendSendMock.mock.calls.at(-1)?.[0] as { replyTo?: string; text: string };

    expect(replying.replyTo).toBe('support@wonder.money');
    expect(replying.text).toMatch(/reply to this email/iu);
    expect(silent).not.toHaveProperty('replyTo');
    expect(silent.text).not.toMatch(/reply/iu);
  });

  it('renders the welcome email in Portuguese when the user language is PT', async () => {
    const { sendWelcomeEmail } = await loadModule('production');
    await sendWelcomeEmail({ ...user, language: 'PT' });
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload.subject).toContain('Bem-vindo ao WonderMoney');
    expect(payload.html).toContain('Bem-vindo ao WonderMoney');
    expect(payload.html).toContain('https://app.example.test/pt/accounts');
  });

  it('renders the welcome email in Spanish when the user language is ES', async () => {
    const { sendWelcomeEmail } = await loadModule('production');
    await sendWelcomeEmail({ ...user, firstName: 'Lucía', language: 'ES' });
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload.subject).toContain('WonderMoney');
    expect(payload.html).toContain('lang="es"');
    expect(payload.html).toContain('Hola Lucía,');
    expect(payload.html).toContain('https://app.example.test/es/settings');
    expect(payload.html).not.toContain('https://app.example.test/en');
  });

  it('tells a member who joined a household whose it is, and opens the app rather than the first-account page', async () => {
    const { sendWelcomeEmail } = await loadModule('production');
    await sendWelcomeEmail({ ...user, householdOwnerName: 'Grace' });
    const payload = resendSendMock.mock.calls[0]?.[0];
    expect(payload.text).toContain('Grace');
    expect(payload.html).toContain('href="https://app.example.test/en"');
    expect(payload.html).not.toContain('https://app.example.test/en/accounts');
  });

  it('omits the recipient name when the user has no first name', async () => {
    const { sendWelcomeEmail } = await loadModule('production');
    await sendWelcomeEmail({ ...user, firstName: undefined });
    expect(resendSendMock.mock.calls[0]?.[0].to).toBe('user@example.com');
  });
});

describe('account emails for a Spanish account', () => {
  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id' }, error: null });
    vi.unstubAllEnvs();
  });

  const lastPayload = () => resendSendMock.mock.calls.at(-1)?.[0] as { html: string; subject: string; text: string };

  it('warns about an expiring API token in Spanish, with the date in Spanish and a link to the Spanish token settings', async () => {
    const { sendApiTokenExpiryEmail } = await loadModule('production');
    await sendApiTokenExpiryEmail({ email: 'lucia@example.com', name: 'Lucía' }, { expiresAt: new Date('2026-11-20T10:00:00Z'), language: 'ES', tokenName: 'Hoja <de> gastos' });
    expect(lastPayload().html).toContain('lang="es"');
    expect(lastPayload().text).toContain('Hola Lucía,');
    expect(lastPayload().text).toContain('Hoja <de> gastos');
    expect(lastPayload().html).not.toContain('Hoja <de> gastos');
    expect(lastPayload().text).toContain('20 de noviembre de 2026');
    expect(lastPayload().html).toContain('https://app.example.test/es/settings?tab=api-tokens');
  });

  it('says a data export is ready in Spanish, linking to the Spanish privacy settings', async () => {
    const { sendDataExportReadyEmail } = await loadModule('production');
    await sendDataExportReadyEmail({ emailAddress: 'lucia@example.com', language: 'ES' });
    expect(lastPayload().subject).toBe('La exportación de tus datos de WonderMoney está lista');
    // Account mail: no unsubscribe link and no List-Unsubscribe header.
    expect(lastPayload().html).not.toContain('email-opt-out');
    expect(lastPayload()).not.toHaveProperty('headers');
    expect(lastPayload().text).toContain('Descárgala en Configuración > Privacidad en las próximas 24 horas.');
    expect(lastPayload().text).toContain('Descargar tus datos');
    expect(lastPayload().html).toContain('https://app.example.test/es/settings?tab=privacy');
  });
});

describe('instance name in user emails', () => {
  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id' }, error: null });
    vi.unstubAllEnvs();
  });

  const lastPayload = () => resendSendMock.mock.calls.at(-1)?.[0] as { html: string; subject: string; text: string };

  it('names a self-hosted instance by INSTANCE_NAME, never the hosted brand', async () => {
    const { sendApiTokenExpiryEmail, sendEmailVerificationEmail, sendPasswordResetEmail, sendWelcomeEmail } = await loadModule('production');
    vi.stubEnv('INSTANCE_NAME', 'Casa Finance');

    await sendPasswordResetEmail({ email: 'ada@example.com', name: 'Ada' }, 'https://money.example.com/reset?token=t', 'EN');
    const reset = lastPayload();
    expect(reset.subject).toContain('Casa Finance');
    expect(reset.text).toContain('Casa Finance');

    await sendEmailVerificationEmail({ email: 'ada@example.com' }, 'https://money.example.com/verify?token=t', 'EN');
    expect(lastPayload().subject).toContain('Casa Finance');

    await sendWelcomeEmail({ emailAddress: 'ada@example.com', language: 'EN' });
    expect(lastPayload().subject).toContain('Welcome to Casa Finance');

    await sendApiTokenExpiryEmail({ email: 'ada@example.com' }, { expiresAt: new Date('2026-11-20T10:00:00Z'), language: 'EN', tokenName: 'Sheet' });
    expect(lastPayload().subject).toContain('Casa Finance');

    for (const [payload] of resendSendMock.mock.calls as [{ subject: string; text: string }][]) {
      expect(`${payload.subject} ${payload.text}`).not.toMatch(/Wonder\.?money/iu);
    }
  });

  it('keeps the hosted name when INSTANCE_NAME is unset', async () => {
    const { sendPasswordResetEmail } = await loadModule('production');
    vi.stubEnv('INSTANCE_NAME', '');

    await sendPasswordResetEmail({ email: 'ada@example.com' }, 'https://app.example.test/reset?token=t', 'EN');
    expect(lastPayload().subject).toContain('WonderMoney');
  });
});

describe('password reset and email verification in the account language', () => {
  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    resendSendMock.mockResolvedValue({ data: { id: 'resend-id' }, error: null });
    vi.unstubAllEnvs();
  });

  const lastPayload = () => resendSendMock.mock.calls.at(-1)?.[0] as { html: string; subject: string; text: string; to: string };
  const languageOf = (payload: { html: string }) => /<html[^>]*lang="([a-z]+)"/u.exec(payload.html)?.[1];
  const resetUrl = 'https://api.example.test/api/auth/reset-password/T0K3N?callbackURL=https%3A%2F%2Fapp.example.test%2Fes%2Fauth%2Freset';
  const verificationUrl = 'https://api.example.test/api/auth/verify-email?token=T0K3N&callbackURL=https%3A%2F%2Fapp.example.test%2Fes';

  it.each([['PT', 'pt'], ['ES', 'es'], ['FR', 'fr'], ['DE', 'de'], ['EN', 'en']] as const)('writes a %s account its emails in %s, carrying the link as given', async (language, locale) => {
    const { sendEmailVerificationEmail, sendPasswordResetEmail } = await loadModule('production');

    await sendPasswordResetEmail({ email: 'ana@example.test', name: 'Ana' }, resetUrl, language);
    const reset = lastPayload();
    await sendEmailVerificationEmail({ email: 'ana@example.test' }, verificationUrl, language);
    const verification = lastPayload();

    expect(languageOf(reset)).toBe(locale);
    expect(reset.to).toBe('"Ana" <ana@example.test>');
    expect(reset.text).toContain(resetUrl);
    expect(reset.html).toContain(`href="${resetUrl}"`);
    expect(languageOf(verification)).toBe(locale);
    expect(verification.text).toContain(verificationUrl);
  });

  it('gives each language its own subject', async () => {
    const { sendEmailVerificationEmail, sendPasswordResetEmail } = await loadModule('production');

    for (const language of ['EN', 'PT', 'ES', 'FR', 'DE'] as const) {
      await sendPasswordResetEmail({ email: 'ana@example.test' }, resetUrl, language);
      await sendEmailVerificationEmail({ email: 'ana@example.test' }, verificationUrl, language);
    }

    expect(new Set(resendSendMock.mock.calls.map(([payload]) => (payload as { subject: string }).subject)).size).toBe(10);
  });

  it.each([
    ['refuses it', { message: 'The domain is not verified', name: 'invalid_from_address', statusCode: 403 }, 'invalid_from_address'],
    ['does not answer', { message: 'Unable to fetch data.', name: 'application_error', statusCode: null }, 'did not say'],
  ])('logs, without the address, when the provider %s, as neither the person nor a retry would', async (_case, error, reason) => {
    resendSendMock.mockResolvedValue({ data: null, error });
    const { sendEmailVerificationEmail, sendPasswordResetEmail } = await loadModule('production');
    loggerWarn.mockClear();

    await sendPasswordResetEmail({ email: 'ana@example.test' }, resetUrl, 'EN');
    await sendEmailVerificationEmail({ email: 'ana@example.test' }, verificationUrl, 'EN');

    const logged = loggerWarn.mock.calls.map((call) => JSON.stringify(call));
    expect(logged).toEqual([expect.stringContaining('Password reset'), expect.stringContaining('Email verification')]);
    expect(logged.every((line) => line.includes(reason) && !line.includes('ana@') && !line.includes('T0K3N'))).toBe(true);
  });

  it('reads English for a language it has no copy in', async () => {
    const { sendPasswordResetEmail } = await loadModule('production');

    await sendPasswordResetEmail({ email: 'ana@example.test' }, resetUrl, 'NL' as 'EN');

    expect(languageOf(lastPayload())).toBe('en');
  });
});

describe('without an email provider or a team inbox', () => {
  const loadSelfHosted = async () => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('SUPPORT_EMAIL', '');
    vi.stubEnv('EMAIL_OPT_OUT_SIGNING_SECRET', 'test-opt-out-secret-that-is-long-enough-000');
    return import('../email');
  };

  beforeEach(() => {
    resendCtor.mockClear();
    resendSendMock.mockReset();
    loggerInfo.mockReset();
  });

  it('logs a user email, link included, instead of calling a provider', async () => {
    const { sendRenderedEmail } = await loadSelfHosted();

    const outcome = await sendRenderedEmail({ headers: {}, html: '<p>x</p>', subject: 'Reset', text: 'Reset: https://app.example.com/reset?t=1', to: { email: 'person@example.com' } });

    expect(outcome.type).toBe('accepted');
    expect(resendCtor).not.toHaveBeenCalled();
    expect(JSON.stringify(loggerInfo.mock.calls)).toContain('https://app.example.com/reset?t=1');
  });

  it('does not email a team alert when no team inbox is configured', async () => {
    const { sendAccountDeletedEmail, sendSignupEmail } = await loadSelfHosted();

    await expect(sendSignupEmail({ userEmail: `test-${crypto.randomUUID()}@wonder.money` }, 'EN')).resolves.toEqual({ type: 'intercepted' });
    await expect(sendAccountDeletedEmail({ appuserKey: 1, deletedAt: new Date(), userEmail: 'u@example.com' })).resolves.toEqual({ type: 'intercepted' });
    expect(resendSendMock).not.toHaveBeenCalled();
  });

  it('delivers a bank-recovery nudge through the configured transport', async () => {
    const { sendBankRecoveryEmail } = await loadSelfHosted();

    const outcome = await sendBankRecoveryEmail({
      incidentId: 'incident-1',
      language: 'EN',
      recipient: 'private@example.com',
      recoveryUrl: 'https://app.example.com/accounts',
      templateVersion: 'bank-recovery-v1',
      unsubscribe: { headers: {}, url: 'https://app.example.com/en/unsubscribe?token=abc' },
    });

    expect(outcome).toEqual({ messageId: expect.stringMatching(/^[0-9a-f-]{36}$/u) });
    expect(resendSendMock).not.toHaveBeenCalled();
  });
});
