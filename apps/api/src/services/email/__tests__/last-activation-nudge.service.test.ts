import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { handleActivationNudgeJob } from '@app/jobs/activation-nudge.worker';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { SentEmail } from '@entity/SentEmail';
import { ACTIVATION_NUDGE_EMAIL_TYPE } from '@service/email/activation-nudge.service';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { LAST_ACTIVATION_NUDGE_EMAIL_TYPE, type LastActivationNudgeEmailInput, sendLastActivationNudgeEmail, sendLastActivationNudges } from '@service/email/last-activation-nudge.service';
import { purgeSentEmails } from '@service/privacy/retention-purge.service';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date('2026-12-20T10:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const after = (ms: number) => new Date(NOW.getTime() + ms);

type Send = (input: LastActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>;

/** A provider that accepts every message and keeps what it was asked to send. */
function acceptingProvider() {
  const sent: LastActivationNudgeEmailInput[] = [];
  const send: Send = (input) => {
    sent.push(input);
    return Promise.resolve({ providerMessageIds: [`message-${sent.length}`], type: 'accepted' });
  };
  return { recipients: () => sent.map((input) => input.appuserKey), send, sent };
}

describe('the last activation reminder', () => {
  // From the migrations: whether an address is verified lives in better-auth's own table, which has no entity.
  const db = useTestDatabase({ schema: 'migrations' });
  const sql = (query: string, params: unknown[] = []) => db.em().getConnection().execute<Record<string, number>[]>(query, params);
  const run = (send: Send, now = NOW, env: NodeJS.ProcessEnv = {}) => sendLastActivationNudges({ em: db.em(), env, importAvailable: true, now, send, spacingMs: 0 });

  /** `appuser` signed up `signedUpAgo` before {@link NOW} and was sent the first reminder an hour later, unless told otherwise. */
  async function reminded(appuser: Appuser, { firstAgo, signedUpAgo = 3.5 * DAY_MS, status = 'sent', verified = true }: { firstAgo?: null | number; signedUpAgo?: number; status?: string; verified?: boolean } = {}): Promise<void> {
    await sql('update "appuser" set "created_at" = ? where "appuser_key" = ?', [ago(signedUpAgo), appuser.appuserKey]);
    await sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)', [appuser.externalUserId, '', appuser.emailAddress, verified]);
    if (firstAgo === null) return;
    const at = ago(firstAgo ?? signedUpAgo - HOUR_MS);
    await sql(
      `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at") values (?, ?, ?, ?, 1, ?, ?)`,
      [appuser.appuserKey, ACTIVATION_NUDGE_EMAIL_TYPE, at, status, at, at],
    );
  }

  /** A household whose owner has one empty account, added by hand days ago, and was reminded once. */
  async function withEmptyAccount(em: EntityManager, options?: Parameters<typeof reminded>[1]): Promise<Household> {
    const home = await seedHousehold(em);
    await sql('update "account" set "created_at" = ? where "account_key" = ?', [ago(3 * DAY_MS), home.account.accountKey]);
    await reminded(home.appuser, options);
    return home;
  }

  /** A household whose owner has no account and was reminded once. */
  async function newcomer(em: EntityManager, options?: Parameters<typeof reminded>[1]): Promise<Household> {
    const home = await withEmptyAccount(em, options);
    await sql('delete from "account" where "tenant_key" = ?', [home.tenant.tenantKey]);
    return home;
  }

  /** A portfolio of `owner`'s holding one trade. */
  async function trade(home: Household, owner: Appuser): Promise<void> {
    const [portfolio] = await sql(
      `insert into "portfolio" ("name", "currency_key", "tenant_key", "portfolio_owner_appuser_key", "created_at", "updated_at") values ('Broker', ?, ?, ?, now(), now()) returning "portfolio_key" as "key"`,
      [home.currency.currencyKey, home.tenant.tenantKey, owner.appuserKey],
    );
    await sql(
      `insert into "financial_transaction" ("portfolio_key", "tenant_key", "appuser_key", "quantity", "settlement_amount", "settlement_currency_key", "settlement_unit_amount", "internal_transaction_id", "transaction_date", "created_at", "updated_at")
       values (?, ?, ?, 1, 10, ?, 10, ?, now(), now(), now())`,
      [portfolio?.['key'], home.tenant.tenantKey, owner.appuserKey, home.currency.currencyKey, randomUUID()],
    );
  }

  it('goes once, three days after sign-up, to someone who got the first reminder and has no transactions', async () => {
    const { account, appuser } = await withEmptyAccount(db.em(), { signedUpAgo: 3 * DAY_MS - HOUR_MS });
    const provider = acceptingProvider();

    expect(await run(provider.send)).toMatchObject({ due: 0 });
    expect(await run(provider.send, after(HOUR_MS))).toMatchObject({ due: 1, sent: 1 });
    expect(await run(provider.send, after(2 * HOUR_MS))).toMatchObject({ due: 0 });

    expect(provider.sent).toEqual([{ appuserKey: appuser.appuserKey, emailAddress: appuser.emailAddress, firstName: 'Owner', importAvailable: true, language: SupportedLanguages.EN, start: { accountKey: account.accountKey, kind: 'own_account' } }]);
    expect(await db.em().fork().findOne(SentEmail, { appuser: { appuserKey: appuser.appuserKey }, emailType: LAST_ACTIVATION_NUDGE_EMAIL_TYPE })).toMatchObject({ providerOutcome: 'accepted', status: 'sent' });
  });

  it('keeps two days from a first reminder that went late', async () => {
    const { appuser } = await newcomer(db.em(), { firstAgo: 2 * DAY_MS - HOUR_MS, signedUpAgo: 5 * DAY_MS });
    const provider = acceptingProvider();

    await run(provider.send);
    expect(provider.sent).toEqual([]);

    await run(provider.send, after(HOUR_MS));
    expect(provider.recipients()).toEqual([appuser.appuserKey]);
  });

  it('skips people who did not get the first reminder, or got it more than a few days ago', async () => {
    const em = db.em();
    await newcomer(em, { firstAgo: null });
    await newcomer(em, { status: 'failed' });
    await newcomer(em, { status: 'unknown' });
    await newcomer(em, { status: 'sending' });
    await newcomer(em, { signedUpAgo: 6 * DAY_MS });
    await newcomer(em, { signedUpAgo: 90 * DAY_MS });
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it('never sends either reminder again once the retention purge has deleted their rows', async () => {
    const em = db.em();
    const { appuser } = await newcomer(em);
    const provider = acceptingProvider();
    const first = vi.fn(() => Promise.resolve<RenderedEmailOutcome>({ providerMessageIds: ['m'], type: 'accepted' }));
    const job = (now: Date) => handleActivationNudgeJob({ em: db.em(), env: { SMTP_HOST: 'smtp.example.test' }, logger: { info: vi.fn() }, now, send: first, sendLast: provider.send, spacingMs: 0 });
    await job(NOW);
    expect(provider.recipients()).toEqual([appuser.appuserKey]);
    // The claim stamps the row with the server's clock; put it on the test's.
    await sql('update "sent_email" set "sent_at" = ?, "updated_at" = ? where "email_type" = ?', [NOW, NOW, LAST_ACTIVATION_NUDGE_EMAIL_TYPE]);

    // Every day until both rows are gone, and for a while after.
    for (let day = 1; day <= 40; day += 1) {
      await purgeSentEmails(db.em(), after(day * DAY_MS));
      await job(after(day * DAY_MS));
    }

    expect(await db.em().fork().count(SentEmail, { appuser: { appuserKey: appuser.appuserKey } })).toBe(0);
    expect(provider.sent).toHaveLength(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('sends one email when two runs overlap', async () => {
    await newcomer(db.em());
    const provider = acceptingProvider();

    await Promise.all([run(provider.send), run(provider.send)]);

    expect(provider.sent).toHaveLength(1);
  });

  it('skips someone whose own data has arrived, by any route and even if they removed it since', async () => {
    const em = db.em();
    const booked = await withEmptyAccount(em);
    await addTransaction(em, booked, { amount: -12, date: NOW, status: 'BOOKED' });
    const pending = await withEmptyAccount(em);
    await addTransaction(em, pending, { amount: -12, date: NOW, status: 'PENDING' });
    const hidden = await withEmptyAccount(em);
    await addTransaction(em, hidden, { amount: -12, date: NOW, hidden: true, status: 'BOOKED' });
    const removed = await withEmptyAccount(em);
    (await addTransaction(em, removed, { amount: -12, date: NOW, status: 'BOOKED' })).deletedAt = NOW;
    removed.account.deletedAt = NOW;
    await em.flush();
    const investor = await newcomer(em);
    await trade(investor, investor.appuser);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it("does not take another person's data for theirs, in the household or outside it", async () => {
    const em = db.em();
    const home = await newcomer(em);
    const partner = await addPartner(em, home);
    const partners = await addAccount(em, home, { owner: partner });
    await sql('update "account" set "created_at" = ? where "account_key" = ?', [ago(DAY_MS), partners.accountKey]);
    await addTransaction(em, home, { account: partners, amount: -12, appuser: partner, date: NOW, status: 'BOOKED' });
    await trade(home, partner);
    const elsewhere = await seedHousehold(em);
    await addTransaction(em, elsewhere, { amount: -12, date: NOW, status: 'BOOKED' });
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.recipients()).toEqual([home.appuser.appuserKey]);
  });

  it('opens where the person can start: their own open account, home, or adding an account', async () => {
    const em = db.em();
    const settle = (accountKey: number) => sql('update "account" set "created_at" = ? where "account_key" = ?', [ago(DAY_MS), accountKey]);
    const own = await withEmptyAccount(em);
    const none = await newcomer(em);
    const closed = await withEmptyAccount(em);
    closed.account.closed = true;
    const besideShared = await newcomer(em);
    await settle((await addAccount(em, besideShared, { owner: await addPartner(em, besideShared) })).accountKey);
    const besidePrivate = await newcomer(em);
    await settle((await addAccount(em, besidePrivate, { isPrivate: true, owner: await addPartner(em, besidePrivate) })).accountKey);
    const givenAccess = await newcomer(em);
    const lent = await addAccount(em, givenAccess, { isPrivate: true, owner: await addPartner(em, givenAccess) });
    await settle(lent.accountKey);
    await addShare(em, givenAccess, lent, givenAccess.appuser);
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    const starts = new Map(provider.sent.map((input) => [input.appuserKey, input.start]));
    expect(starts.get(own.appuser.appuserKey)).toEqual({ accountKey: own.account.accountKey, kind: 'own_account' });
    expect(starts.get(none.appuser.appuserKey)).toEqual({ kind: 'first_account' });
    expect(starts.get(closed.appuser.appuserKey)).toEqual({ kind: 'another_account' });
    expect(starts.get(besideShared.appuser.appuserKey)).toEqual({ kind: 'another_account' });
    // Another member's private account is not theirs to know of: home shows them none.
    expect(starts.get(besidePrivate.appuser.appuserKey)).toEqual({ kind: 'first_account' });
    expect(starts.get(givenAccess.appuser.appuserKey)).toEqual({ kind: 'another_account' });
  });

  it('skips an opted-out, deleted, deactivated or demo account, a viewer and someone in no household', async () => {
    const em = db.em();
    em.create(EmailNotificationPreference, { appuserKey: (await newcomer(em)).appuser, growthEmailsEnabled: false }, { partial: true });
    (await newcomer(em)).appuser.marketingOptOut = NOW;
    (await newcomer(em)).appuser.deletedAt = NOW;
    (await newcomer(em)).appuser.recordActive = false;
    (await newcomer(em)).appuser.accountType = AppuserAccountType.DEMO;
    await reminded(await addPartner(em, await seedHousehold(em), { role: HouseholdRole.VIEWER }));
    const left = await newcomer(em);
    await em.flush();
    await em.nativeUpdate(AppuserTenant, { appuserKey: left.appuser }, { recordActive: false });
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it('goes only to a confirmed address where the server asks for one', async () => {
    const em = db.em();
    const unconfirmed = await newcomer(em, { verified: false });
    const confirmed = await newcomer(em);
    const provider = acceptingProvider();

    await run(provider.send, NOW, { AI_REQUIRES_VERIFIED_EMAIL: 'true' });
    expect(provider.recipients()).toEqual([confirmed.appuser.appuserKey]);

    await run(provider.send);
    expect(provider.recipients()).toEqual([confirmed.appuser.appuserKey, unconfirmed.appuser.appuserKey]);
  });

  it('waits an hour after the last setup step or work on an import', async () => {
    const em = db.em();
    const adding = await withEmptyAccount(em);
    await sql('update "account" set "created_at" = ? where "account_key" = ?', [ago(HOUR_MS / 4), adding.account.accountKey]);
    const importing = await withEmptyAccount(em);
    await sql(
      `insert into "transaction_import_session" ("appuser_key", "tenant_key", "account_key", "expires_at", "format", "public_id", "s3_bucket", "s3_key", "status", "auto_commit", "created_at", "updated_at")
       values (?, ?, ?, ?, 'statement', ?, 'bucket', 'key', 'needs_mapping', false, ?, ?)`,
      [importing.appuser.appuserKey, importing.tenant.tenantKey, importing.account.accountKey, after(DAY_MS), randomUUID(), ago(HOUR_MS / 4), ago(HOUR_MS / 4)],
    );
    const provider = acceptingProvider();

    await run(provider.send);
    expect(provider.sent).toEqual([]);

    await run(provider.send, after(HOUR_MS));
    expect(provider.recipients().toSorted((a, b) => a - b)).toEqual([adding.appuser.appuserKey, importing.appuser.appuserKey]);
  });

  it('tries again after a refusal that may clear, and fails the job when the provider is the problem', async () => {
    const { appuser } = await newcomer(db.em());
    const provider = acceptingProvider();
    const job = (sendLast: Send) => handleActivationNudgeJob({ em: db.em(), env: { SMTP_HOST: 'smtp.example.test' }, logger: { info: vi.fn() }, now: NOW, sendLast, spacingMs: 0 });

    await expect(job(() => Promise.resolve({ errorCode: 'econnection', retryable: true, type: 'rejected' }))).rejects.toThrow(/stopped/);
    expect(await job(provider.send)).toMatchObject({ last: { due: 1, sent: 1 } });
    expect(provider.recipients()).toEqual([appuser.appuserKey]);
  });
});

describe('the last activation reminder email', () => {
  const unsubscribe = { headers: { 'List-Unsubscribe': '<https://api.example.test/v1/marketing/email-opt-out?token=T>' }, url: 'https://app.example.test/pt/unsubscribe?token=T' };
  const input = { appuserKey: 7, emailAddress: 'ana@example.test', firstName: 'Ana', importAvailable: true, language: SupportedLanguages.PT, start: { kind: 'first_account' } } satisfies LastActivationNudgeEmailInput;

  /** Sends the email and answers its message, with the app links in the order they come. */
  async function send(overrides: Partial<LastActivationNudgeEmailInput> = {}) {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });
    const unsubscribeFor = vi.fn(() => unsubscribe);
    await sendLastActivationNudgeEmail({ ...input, ...overrides }, unsubscribeFor);
    const message = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
    if (!message) throw new Error('No email was sent');
    const links = [...message.html.matchAll(/href="[^"]*\/pt([^"]*?)[?&](?:amp;)?utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=activation_last_reminder"/g)].map((match) => match[1]);
    return { links, message, unsubscribeFor };
  }

  it('leads with the import where the server takes files, wherever the person starts', async () => {
    expect((await send()).links).toEqual(['?start=import', '?start=connect', '?start=manual', '?start=import']);
    expect((await send({ start: { accountKey: 42, kind: 'own_account' } })).links).toEqual(['/accounts/42?start=import', '/accounts/42?start=add', '/accounts/42?start=import']);
    expect(new Set((await send({ start: { kind: 'another_account' } })).links)).toEqual(new Set(['/accounts?add=true']));
  });

  it('leaves the import out where the server takes no files', async () => {
    expect((await send({ importAvailable: false })).links).toEqual(['?start=connect', '?start=manual', '']);
    expect((await send({ importAvailable: false, start: { accountKey: 42, kind: 'own_account' } })).links).toEqual(['/accounts/42?start=add', '/accounts/42']);
  });

  it('carries the unsubscribe for tips to get started, and invites a reply only with a support inbox', async () => {
    vi.stubEnv('SUPPORT_EMAIL', '');
    const quiet = await send();
    expect(quiet.unsubscribeFor).toHaveBeenCalledWith(7, EmailCategory.GROWTH, SupportedLanguages.PT);
    expect(quiet.message).toMatchObject({ headers: unsubscribe.headers, idempotencyKey: 'activation-nudge-last:v1:7', to: { email: 'ana@example.test', name: 'Ana' } });
    expect(quiet.message.replyTo).toBeUndefined();

    vi.stubEnv('SUPPORT_EMAIL', 'help@example.test');
    const { message } = await send();
    expect(message.replyTo).toEqual({ email: 'help@example.test' });
    expect(message.text.length).toBeGreaterThan(quiet.message.text.length);
    vi.unstubAllEnvs();
  });
});
