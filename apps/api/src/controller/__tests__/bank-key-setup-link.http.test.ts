import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
/** Whose address is confirmed, by better-auth's id; nobody's unless a test says so. */
const confirmed = vi.hoisted(() => new Set<string>());
vi.mock('@service/auth/better-auth', async () => {
  const double = (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession();
  return {
    ...double,
    getAuthSession: async (headers: Record<string, string | string[] | undefined>) => {
      const found = await double.getAuthSession(headers);
      return found && { ...found, user: { ...found.user, emailVerified: confirmed.has(found.user.id) } };
    },
  };
});
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { mockReq, mockRes } from '@app/__tests__/__helpers__/mock-request';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { SentEmail } from '@entity/SentEmail';
import { enableBankingSetupLinkRateLimit, RATE_LIMIT_FAMILIES } from '@middleware/rate-limit';
import userRoutes from '@route/user';
import { type RenderedEmailInput, sendRenderedEmail } from '@service/email/email';
import { getRef } from '@utils/em-helpers';

const PATH = '/v1/user/enable-banking-credential/setup-link';

/*
 * The link to the web's bank key setup, asked for in the mobile app: driven through the real routes,
 * the real rate limiter and the real template, with only the provider replaced.
 */
describe('POST /v1/user/enable-banking-credential/setup-link', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/user', userRoutes);

  let household: Household;
  const sent = (): RenderedEmailInput[] => vi.mocked(sendRenderedEmail).mock.calls.map(([input]) => input);
  const ask = (user: Appuser, body: object = { step: 'create_application' }) => http.as(user).post(PATH).send(body);
  const linkRows = () => db.em().fork().find(SentEmail, { emailType: 'bank-key-setup-link:v1' });
  const events = () => db.em().fork().find(AnalyticsOutbox, { eventName: 'bank_key_setup_link_requested' });

  beforeEach(async () => {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.mocked(sendRenderedEmail).mockReset().mockResolvedValue({ providerMessageIds: ['message-1'], type: 'accepted' });
    household = await seedHousehold(db.em());
  });
  afterEach(() => vi.unstubAllEnvs());

  it("emails the account's own address the setup at the step asked for, and names the address", async () => {
    const res = await ask(household.appuser, { step: 'activate' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ emailAddress: household.appuser.emailAddress });
    const [email, ...others] = sent();
    expect(others).toEqual([]);
    expect(email?.to.email).toBe(household.appuser.emailAddress);
    expect(email?.text).toContain('https://app.example.test/en?bankKeyStep=activate');
  });

  it.each(['sign_in', 'create_application', 'activate', 'application_id'])('links the %s step, with no token and no campaign, and no unsubscribe', async (step) => {
    expect((await ask(household.appuser, { step })).status).toBe(200);

    const [email] = sent();
    const links = email?.html.match(/https:\/\/app\.example\.test[^"<\s]*/gu) ?? [];
    expect(new Set(links)).toEqual(new Set([`https://app.example.test/en?bankKeyStep=${step}&amp;bankKeyHandoff=email`, 'https://app.example.test/en/settings']));
    expect(email?.headers).toEqual({});
    expect(email?.html).not.toMatch(/utm_|unsubscribe/iu);
  });

  it('ignores an address or a link in the request', async () => {
    const partner = await addPartner(db.em(), household);
    const res = await ask(household.appuser, {
      email: partner.emailAddress, emailAddress: 'someone@example.test', setupUrl: 'https://phishing.example.test/', step: 'activate', to: { email: 'someone@example.test' }, url: 'https://phishing.example.test/',
    });

    expect(res.body).toEqual({ emailAddress: household.appuser.emailAddress });
    expect(sent().map((email) => email.to.email)).toEqual([household.appuser.emailAddress]);
    expect(JSON.stringify(sent())).not.toContain('phishing');
  });

  it("goes to the member who asked, never to another member's or household's address", async () => {
    const partner = await addPartner(db.em(), household);
    const stranger = await seedHousehold(db.em());

    await ask(partner);
    await ask(stranger.appuser);

    expect(sent().map((email) => email.to.email)).toEqual([partner.emailAddress, stranger.appuser.emailAddress]);
  });

  it.each([{}, { step: 'done' }, { step: 'https://phishing.example.test/' }])('refuses %j, sending nothing', async (body) => {
    expect((await ask(household.appuser, body)).status).toBe(400);
    expect(sent()).toEqual([]);
    expect(await linkRows()).toEqual([]);
  });

  it("is written in the account's language and links its pages", async () => {
    await db.em().nativeUpdate(Appuser, { appuserKey: household.appuser.appuserKey }, { language: SupportedLanguages.PT });

    await ask(household.appuser);

    expect(sent()[0]).toMatchObject({ subject: 'A tua ligação para continuares a configuração do banco' });
    expect(sent()[0]?.text).toContain('https://app.example.test/pt?bankKeyStep=create_application');
  });

  it('is sent to someone who turned off every optional email', async () => {
    const em = db.em();
    em.create(EmailNotificationPreference, { appuserKey: getRef(em, Appuser, household.appuser.appuserKey), growthEmailsEnabled: false }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Appuser, { appuserKey: household.appuser.appuserKey }, { marketingOptOut: new Date() });

    expect((await ask(household.appuser)).status).toBe(200);
    expect(sent()).toHaveLength(1);
  });

  it('is limited to three a day while the address is not confirmed, for each account', async () => {
    for (let count = 0; count < 3; count++) expect((await ask(household.appuser)).status).toBe(200);
    expect((await ask(household.appuser)).status).toBe(429);
    expect(sent()).toHaveLength(3);
    expect(await events()).toHaveLength(3);

    // Confirming it opens the ordinary limits, and what was refused did not use them up.
    confirmed.add(household.appuser.externalUserId);
    for (let count = 0; count < 2; count++) expect((await ask(household.appuser)).status).toBe(200);
    expect((await ask(household.appuser)).status).toBe(429);
  });

  it('is limited to five an hour for each account with a confirmed address, from wherever it asks', async () => {
    confirmed.add(household.appuser.externalUserId);
    for (let count = 0; count < 5; count++) expect((await ask(household.appuser)).status).toBe(200);
    const refused = await ask(household.appuser);
    expect(refused.status).toBe(429);
    expect(sent()).toHaveLength(5);

    // The same address, another account of the same household: its own allowance.
    const partner = await addPartner(db.em(), household);
    expect((await ask(partner)).status).toBe(200);
  });

  it('does not count a send the provider refused, up to twenty attempts a day', async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ retryable: true, type: 'rejected' });
    for (let count = 0; count < 19; count++) expect((await ask(household.appuser)).status).toBe(502);
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['message-1'], type: 'accepted' });
    expect((await ask(household.appuser)).status).toBe(200);

    expect((await ask(household.appuser)).status).toBe(429);
    expect(sent()).toHaveLength(20);
  });

  it('counts a send whose answer never came, as it may have gone', async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ type: 'unknown' });
    for (let count = 0; count < 3; count++) expect((await ask(household.appuser)).status).toBe(502);
    expect((await ask(household.appuser)).status).toBe(429);
  });

  it('sends nothing for the demo account or a household viewer', async () => {
    const demo = await seedHousehold(db.em());
    await db.em().nativeUpdate(Appuser, { appuserKey: demo.appuser.appuserKey }, { accountType: AppuserAccountType.DEMO });
    const viewer = await addPartner(db.em(), household, { role: HouseholdRole.VIEWER });

    expect((await ask(demo.appuser)).status).toBe(403);
    expect((await ask(viewer)).status).toBe(403);
    expect(sent()).toEqual([]);
    expect(await events()).toEqual([]);
  });

  it('answers 501 on a server that cannot send email, and records nothing', async () => {
    vi.stubEnv('SMTP_HOST', '');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('EMAIL_DRIVER', '');
    const res = await ask(household.appuser);

    expect(res.status).toBe(501);
    expect(JSON.stringify(res.body)).toContain('feature_disabled');
    expect(sent()).toEqual([]);
    expect(await linkRows()).toEqual([]);
    expect(await events()).toEqual([]);
  });

  it.each([
    ['refuses it', () => Promise.resolve({ errorCode: 'EAUTH', retryable: false, type: 'rejected' as const }), { providerOutcome: 'rejected', status: 'failed', terminalReason: 'EAUTH' }],
    ['never answers', () => Promise.resolve({ type: 'unknown' as const }), { providerOutcome: 'unknown', status: 'unknown', terminalReason: 'provider_outcome_unknown' }],
    ['throws', () => Promise.reject(new Error('connection lost')), { providerOutcome: null, status: 'failed', terminalReason: 'send_error' }],
  ])('answers 502 when the provider %s, and never says it was sent', async (_name, outcome, row) => {
    vi.mocked(sendRenderedEmail).mockImplementationOnce(outcome);

    const res = await ask(household.appuser);
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain(household.appuser.emailAddress);
    expect(await linkRows()).toMatchObject([row]);
    expect(await events()).toHaveLength(1);

    expect((await ask(household.appuser)).status).toBe(200);
    expect(await linkRows()).toMatchObject([{ attemptCount: 2, providerMessageIds: ['message-1'], providerOutcome: 'accepted', status: 'sent', terminalReason: null }]);
  });

  it('keeps one row per person, moved to the last request', async () => {
    const partner = await addPartner(db.em(), household);
    await ask(household.appuser);
    await ask(partner);
    await db.em().getConnection().execute(`update "sent_email" set "sent_at" = now() - interval '2 hours'`);
    await ask(household.appuser);

    const rows = await linkRows();
    const recent = rows.filter((row) => row.sentAt.getTime() > Date.now() - 60_000);
    expect(rows).toHaveLength(2);
    expect(recent.map((row) => row.appuser.appuserKey)).toEqual([household.appuser.appuserKey]);
  });

  it('still sends the requested link without recording analytics after an objection', async () => {
    await db.em().nativeUpdate(Appuser, { appuserKey: household.appuser.appuserKey }, { analyticsObjectedAt: new Date() });

    expect((await ask(household.appuser)).status).toBe(200);
    expect(sent()).toHaveLength(1);
    expect(await events()).toEqual([]);
  });

  it('records the step for analytics, and never the address or the link', async () => {
    await ask(household.appuser, { step: 'application_id' });

    const [event, ...others] = await events();
    expect(others).toEqual([]);
    const { $insert_id: _insertId, ...properties } = event?.properties ?? {};
    expect(event?.distinctId).toBe(household.appuser.externalUserId);
    expect(properties).toEqual({ step: 'application_id' });
  });
});

describe("the setup link's daily limit", () => {
  afterEach(() => vi.useRealTimers());

  it('lets ten through in a day however they are spread, and starts over the next day', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-28T09:00:00.000Z'), toFake: ['Date', 'setInterval', 'clearInterval'] });
    const limiter = enableBankingSetupLinkRateLimit();
    /** Whether the limiter lets a request of this person's through. */
    const allowed = async (id: string) => {
      const next = vi.fn();
      const user = { email: `${id}@example.test`, emailVerified: true, id, image: null, name: null, twoFactorEnabled: null };
      const req = Object.assign(mockReq(), { authUser: { session: { createdAt: new Date(), id: `session-${id}` }, user }, method: 'POST', path: '/' });
      await limiter(req, mockRes(), next);
      return next.mock.calls.length === 1;
    };
    let through = 0;
    for (let hour = 0; hour < 4; hour++) {
      for (let count = 0; count < 4; count++) if (await allowed('one')) through += 1;
      vi.advanceTimersByTime(RATE_LIMIT_FAMILIES.enableBankingSetupLink.windowMs);
    }
    expect(through).toBe(10);
    expect(await allowed('another')).toBe(true);

    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(await allowed('one')).toBe(true);
  });
});
