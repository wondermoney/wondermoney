import { describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { SentEmail } from '@entity/SentEmail';
import { SignInDevice } from '@entity/SignInDevice';
import { handleSignIn, markSignInDeviceSeen, type SignInInput } from '@service/auth/sign-in-device.service';
import type { RenderedEmailOutcome } from '@service/email/email';
import type { SecurityAlertEmailInput } from '@service/email/security-email.service';
import { purgeSignInDevices } from '@service/privacy/retention-purge.service';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

const firefoxOnWindows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const firefoxUpdated = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:134.0) Gecko/20100101 Firefox/134.0';
const safariOnMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const appOnIos = 'WonderMoney/52 CFNetwork/1568.200.51 Darwin/24.1.0';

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
 * The new sign-in email: a sign-in from a kind of device the account has not been used on
 * recently is emailed about, once; one from a device it knows, the account's first, or the demo
 * account's is not. Another account's devices never count.
 */
describe('signing in from a new device', () => {
  const db = useTestDatabase();
  let session = 0;
  const now = new Date('2026-11-30T14:05:00Z');
  const signIn = (appuser: Appuser, userAgent: null | string, overrides: Partial<SignInInput> = {}): SignInInput => ({
    authUserId: appuser.externalUserId,
    now,
    recentSessionUserAgents: () => Promise.resolve([]),
    sessionId: `session-${++session}`,
    userAgent,
    ...overrides,
  });
  const devices = async (appuser: Appuser) => (await db.em().find(SignInDevice, { appuserKey: appuser })).map((row) => row.device).toSorted();

  it("records the account's first device quietly, then emails once about each new one", async () => {
    const { appuser } = await seedHousehold(db.em());
    const provider = acceptingProvider();

    expect(await handleSignIn(db.em(), signIn(appuser, firefoxOnWindows), provider)).toEqual({ device: 'baseline' });
    expect(await handleSignIn(db.em(), signIn(appuser, firefoxUpdated), provider)).toEqual({ device: 'known' });
    expect(await handleSignIn(db.em(), signIn(appuser, safariOnMac), provider)).toEqual({ device: 'new', email: 'sent' });
    expect(await handleSignIn(db.em(), signIn(appuser, safariOnMac), provider)).toEqual({ device: 'known' });
    expect(await handleSignIn(db.em(), signIn(appuser, appOnIos), provider)).toEqual({ device: 'new', email: 'sent' });

    expect(provider.sent).toEqual([
      expect.objectContaining({ device: { browser: 'Safari', kind: 'browser', os: 'macOS' }, emailAddress: appuser.emailAddress, event: 'new_sign_in', occurredAt: now }),
      expect.objectContaining({ device: { kind: 'app', os: 'iOS' }, event: 'new_sign_in' }),
    ]);
    expect(await devices(appuser)).toEqual(['app:ios', 'browser:firefox:windows', 'browser:safari:macos']);
  });

  it('sends nothing more when the hook runs again for the same sign-in', async () => {
    const { appuser } = await seedHousehold(db.em());
    const provider = acceptingProvider();
    await handleSignIn(db.em(), signIn(appuser, firefoxOnWindows), provider);

    const first = signIn(appuser, safariOnMac);
    const results = await Promise.all([handleSignIn(db.em(), first, provider), handleSignIn(db.em(), first, provider)]);

    expect(results.map((result) => result.device).toSorted()).toEqual(['known', 'new']);
    expect(provider.sent).toHaveLength(1);
    expect(await db.em().count(SentEmail, { appuser, emailType: 'security:new_sign_in:' + first.sessionId })).toBe(1);
  });

  it("counts the account's recent sessions as seen when its baseline is taken, so a device used before is not new", async () => {
    const { appuser } = await seedHousehold(db.em());
    const provider = acceptingProvider();

    const fromSafari = signIn(appuser, safariOnMac, { recentSessionUserAgents: () => Promise.resolve([safariOnMac, null]) });
    expect(await handleSignIn(db.em(), fromSafari, provider)).toEqual({ device: 'known' });
    expect(await handleSignIn(db.em(), signIn(appuser, firefoxOnWindows), provider)).toEqual({ device: 'new', email: 'sent' });
    expect(await devices(appuser)).toEqual(['browser:firefox:windows', 'browser:safari:macos']);
  });

  it("never counts another account's devices", async () => {
    const ours = await seedHousehold(db.em());
    const theirs = await seedHousehold(db.em());
    const provider = acceptingProvider();
    await handleSignIn(db.em(), signIn(theirs.appuser, firefoxOnWindows), provider);
    await handleSignIn(db.em(), signIn(theirs.appuser, safariOnMac), provider);

    await handleSignIn(db.em(), signIn(ours.appuser, appOnIos), provider);
    expect(await handleSignIn(db.em(), signIn(ours.appuser, safariOnMac), provider)).toEqual({ device: 'new', email: 'sent' });

    expect(provider.sent.map((input) => input.emailAddress)).toEqual([theirs.appuser.emailAddress, ours.appuser.emailAddress]);
    expect(await devices(ours.appuser)).toEqual(['app:ios', 'browser:safari:macos']);
    expect(await devices(theirs.appuser)).toEqual(['browser:firefox:windows', 'browser:safari:macos']);
  });

  it('emails the next sign-in of an account left unused until the purge forgot all its devices, from any device', async () => {
    const { appuser } = await seedHousehold(db.em());
    const provider = acceptingProvider();
    expect(await handleSignIn(db.em(), signIn(appuser, firefoxOnWindows), provider)).toEqual({ device: 'baseline' });

    expect(await purgeSignInDevices(db.em(), new Date(now.getTime() + 31 * 86_400_000))).toMatchObject({ deleted: 1 });
    expect(await devices(appuser)).toEqual([]);

    const later = { now: new Date(now.getTime() + 32 * 86_400_000) };
    expect(await handleSignIn(db.em(), signIn(appuser, safariOnMac, later), provider)).toEqual({ device: 'new', email: 'sent' });
    expect(await handleSignIn(db.em(), signIn(appuser, firefoxOnWindows, later), provider)).toEqual({ device: 'new', email: 'sent' });
    expect(provider.sent.map((input) => input.device)).toEqual([
      { browser: 'Safari', kind: 'browser', os: 'macOS' },
      { browser: 'Firefox', kind: 'browser', os: 'Windows' },
    ]);
  });

  it('emails every sign-in from a device its user agent says nothing about, and never records one', async () => {
    const { appuser } = await seedHousehold(db.em());
    const provider = acceptingProvider();
    await handleSignIn(db.em(), signIn(appuser, firefoxOnWindows), provider);

    expect(await handleSignIn(db.em(), signIn(appuser, null), provider)).toEqual({ device: 'new', email: 'sent' });
    expect(await handleSignIn(db.em(), signIn(appuser, 'curl/8.7.1'), provider)).toEqual({ device: 'new', email: 'sent' });
    await markSignInDeviceSeen(db.em(), { authUserId: appuser.externalUserId, now, recentSessionUserAgents: () => Promise.resolve([]), userAgent: null });
    expect(await handleSignIn(db.em(), signIn(appuser, ''), provider)).toEqual({ device: 'new', email: 'sent' });

    expect(provider.sent).toHaveLength(3);
    expect(provider.sent[0]).not.toHaveProperty('device');
    expect(await devices(appuser)).toEqual(['browser:firefox:windows']);
  });

  it('records nothing and sends nothing for the demo account, or before the account is set up', async () => {
    const em = db.em();
    const demo = await seedHousehold(em);
    demo.appuser.accountType = AppuserAccountType.DEMO;
    await em.flush();
    const provider = acceptingProvider();

    expect(await handleSignIn(db.em(), signIn(demo.appuser, firefoxOnWindows), provider)).toEqual({ device: 'no-account' });
    expect(await handleSignIn(db.em(), signIn(demo.appuser, safariOnMac), provider)).toEqual({ device: 'no-account' });
    expect(await handleSignIn(db.em(), { ...signIn(demo.appuser, safariOnMac), authUserId: 'signed-up-a-moment-ago' }, provider)).toEqual({ device: 'no-account' });

    expect(provider.sent).toEqual([]);
    expect(await db.em().count(SignInDevice, {})).toBe(0);
  });

  it('keeps a device in use known through its session refreshes, without an email', async () => {
    const { appuser } = await seedHousehold(db.em());
    const provider = acceptingProvider();
    await handleSignIn(db.em(), signIn(appuser, firefoxOnWindows), provider);
    const later = new Date(now.getTime() + 20 * 86_400_000);

    const none = () => Promise.resolve([]);
    await markSignInDeviceSeen(db.em(), { authUserId: appuser.externalUserId, now: later, recentSessionUserAgents: none, userAgent: firefoxOnWindows });
    await markSignInDeviceSeen(db.em(), { authUserId: appuser.externalUserId, now: later, recentSessionUserAgents: none, userAgent: appOnIos });

    const rows = await db.em().find(SignInDevice, { appuserKey: appuser }, { orderBy: { device: 'asc' } });
    expect(rows.map((row) => [row.device, row.lastSeenAt.toISOString()])).toEqual([
      ['app:ios', later.toISOString()],
      ['browser:firefox:windows', later.toISOString()],
    ]);
    expect(provider.sent).toEqual([]);
  });
});
