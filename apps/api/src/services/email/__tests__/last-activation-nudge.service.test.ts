import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { ACCOUNT_INITIAL_SYNC_QUEUE } from '@app/jobs/account-initial-sync.queue';
import { handleActivationNudgeJob } from '@app/jobs/activation-nudge.worker';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { SentEmail } from '@entity/SentEmail';
import { sendActivationNudges } from '@service/email/activation-nudge.service';
import { sendBankKeySetupLink } from '@service/email/bank-key-setup-link-email.service';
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
  const run = (send: Send, now = NOW) => sendLastActivationNudges({ em: db.em(), importAvailable: true, now, send, spacingMs: 0 });

  /** `appuser` signed up `signedUpAgo` before {@link NOW} and was sent the first reminder an hour later, unless told otherwise. */
  async function reminded(appuser: Appuser, { firstAgo, firstType = 'activation-nudge:v2', signedUpAgo = 3.5 * DAY_MS, status = 'sent', verified = true }: { firstAgo?: null | number; firstType?: string; signedUpAgo?: number; status?: string; verified?: boolean } = {}): Promise<void> {
    await sql('update "appuser" set "created_at" = ? where "appuser_key" = ?', [ago(signedUpAgo), appuser.appuserKey]);
    await sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)', [appuser.externalUserId, '', appuser.emailAddress, verified]);
    if (firstAgo === null) return;
    const at = ago(firstAgo ?? signedUpAgo - HOUR_MS);
    await sql(
      `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at") values (?, ?, ?, ?, 1, ?, ?)`,
      [appuser.appuserKey, firstType, at, status, at, at],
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

    expect(provider.sent).toEqual([{ appuserKey: appuser.appuserKey, emailAddress: appuser.emailAddress, emailVerified: true, firstName: 'Owner', importAvailable: true, language: SupportedLanguages.EN, start: { accountKey: account.accountKey, kind: 'own_account' } }]);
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
    const [stamped] = await sql('select "last_activation_email_at" as "at" from "appuser" where "appuser_key" = ?', [appuser.appuserKey]);
    expect(stamped?.['at']).not.toBeNull();
  });

  it('never re-sends after 30-day sent_email purge even if another first-reminder row appears, and blocks both activation reminders when last_activation_email_at is already set', async () => {
    const em = db.em();
    const { appuser } = await newcomer(em);
    const provider = acceptingProvider();
    await run(provider.send);
    expect(provider.recipients()).toEqual([appuser.appuserKey]);
    await sql('update "sent_email" set "sent_at" = ?, "updated_at" = ? where "appuser_appuser_key" = ?', [NOW, NOW, appuser.appuserKey]);

    // Purge all sent_email rows after 35 days.
    const later = after(35 * DAY_MS);
    await purgeSentEmails(db.em(), later);
    expect(await db.em().fork().count(SentEmail, { appuser: { appuserKey: appuser.appuserKey } })).toBe(0);

    // Even if a fresh activation-nudge:v2 row were present within the 2-5 day window, last_activation_email_at blocks re-sending.
    const recentFirst = new Date(later.getTime() - 3 * DAY_MS);
    await sql(
      `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at") values (?, 'activation-nudge:v2', ?, 'sent', 1, ?, ?)`,
      [appuser.appuserKey, recentFirst, recentFirst, recentFirst],
    );
    await run(provider.send, later);
    expect(provider.sent).toHaveLength(1);

    // Someone whose last_activation_email_at was stamped (e.g., by a manual "last email") is skipped by the first reminder too.
    const promised = await newcomer(em, { firstAgo: null, signedUpAgo: DAY_MS });
    await sql('update "appuser" set "last_activation_email_at" = ? where "appuser_key" = ?', [ago(2 * DAY_MS), promised.appuser.appuserKey]);
    const firstSend = vi.fn(() => Promise.resolve<RenderedEmailOutcome>({ providerMessageIds: ['m'], type: 'accepted' }));
    await sendActivationNudges({ em: db.em(), env: {}, importAvailable: true, now: NOW, send: firstSend, spacingMs: 0 });
    expect(firstSend).not.toHaveBeenCalled();
  });

  it('clears last_activation_email_at when a transient refusal postpones the send, then stamps it on retry', async () => {
    const { appuser } = await newcomer(db.em());
    const refused = await run(() => Promise.resolve({ errorCode: 'smtp_552', retryable: false, type: 'rejected' }));
    expect(refused).toMatchObject({ postponed: 1, sent: 0 });
    const [afterRefusal] = await sql('select "last_activation_email_at" as "at" from "appuser" where "appuser_key" = ?', [appuser.appuserKey]);
    expect(afterRefusal?.['at']).toBeNull();

    const provider = acceptingProvider();
    expect(await run(provider.send)).toMatchObject({ sent: 1 });
    const [afterRetry] = await sql('select "last_activation_email_at" as "at" from "appuser" where "appuser_key" = ?', [appuser.appuserKey]);
    expect(afterRetry?.['at']).not.toBeNull();
  });

  it('keeps a permanent refusal final without recording a promise that never arrived', async () => {
    const { appuser } = await newcomer(db.em());
    const refused = await run(() => Promise.resolve({ errorCode: 'smtp_550', recipient: true, retryable: false, type: 'rejected' }));
    expect(refused.failed).toBe(1);
    const [row] = await sql('select last_activation_email_at from appuser where appuser_key = ?', [appuser.appuserKey]);
    expect(row?.['last_activation_email_at']).toBeNull();
    expect(await run(acceptingProvider().send)).toMatchObject({ due: 0 });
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

  /** An account of a new partner's in `home`, settled a day ago. */
  async function partnersAccount(em: EntityManager, home: Household, isPrivate = false) {
    const partner = await addPartner(em, home);
    const account = await addAccount(em, home, { isPrivate, owner: partner });
    await sql('update "account" set "created_at" = ? where "account_key" = ?', [ago(DAY_MS), account.accountKey]);
    return { account, partner };
  }

  it('skips someone who can see a transaction or a trade in their household, whoever it belongs to', async () => {
    const em = db.em();
    // Ana imported a statement into Rui's shared account, which the first reminder opened for her.
    const imported = await newcomer(em);
    const ruis = await partnersAccount(em, imported);
    await addTransaction(em, imported, { account: ruis.account, amount: -12, date: NOW, status: 'BOOKED' });
    const lent = await newcomer(em);
    const lender = await partnersAccount(em, lent, true);
    await addShare(em, lent, lender.account, lent.appuser);
    await addTransaction(em, lent, { account: lender.account, amount: -12, appuser: lender.partner, date: NOW, status: 'PENDING' });
    const investing = await newcomer(em);
    await trade(investing, await addPartner(em, investing));
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it("treats someone beside a private account they cannot see, and another household's data, as if neither were there", async () => {
    const em = db.em();
    const alone = await newcomer(em);
    const beside = await newcomer(em);
    const hidden = await partnersAccount(em, beside, true);
    await addTransaction(em, beside, { account: hidden.account, amount: -12, appuser: hidden.partner, date: NOW, status: 'BOOKED' });
    // Sharing it with a third member, or a share since taken back, shows this person nothing.
    await addShare(em, beside, hidden.account, await addPartner(em, beside));
    (await addShare(em, beside, hidden.account, beside.appuser)).deletedAt = NOW;
    await em.flush();
    const elsewhere = await seedHousehold(em);
    await addTransaction(em, elsewhere, { amount: -12, date: NOW, status: 'BOOKED' });
    await trade(elsewhere, elsewhere.appuser);
    const provider = acceptingProvider();

    await run(provider.send);

    const told = (household: Household) => provider.sent.filter((input) => input.appuserKey === household.appuser.appuserKey).map(({ importAvailable, start }) => ({ importAvailable, start }));
    expect(told(beside)).toEqual([{ importAvailable: true, start: { kind: 'first_account' } }]);
    expect(told(beside)).toEqual(told(alone));
    expect(provider.sent).toHaveLength(2);
  });

  it('never follows a first reminder that said it was the only one, nor repeats that one', async () => {
    const em = db.em();
    await newcomer(em, { firstType: 'activation-nudge:v1' });
    // Still young enough for the first reminder.
    await newcomer(em, { firstType: 'activation-nudge:v1', signedUpAgo: 2 * DAY_MS });
    const provider = acceptingProvider();
    const first = vi.fn(() => Promise.resolve<RenderedEmailOutcome>({ providerMessageIds: ['m'], type: 'accepted' }));

    for (let day = 0; day <= 6; day += 1) {
      await sendActivationNudges({ em: db.em(), env: {}, importAvailable: true, now: after(day * DAY_MS), send: first, spacingMs: 0 });
      await run(provider.send, after(day * DAY_MS));
    }

    expect(first).not.toHaveBeenCalled();
    expect(provider.sent).toEqual([]);
  });

  it('follows a first reminder sent with the new wording', async () => {
    const { appuser } = await newcomer(db.em(), { firstAgo: null, signedUpAgo: 2 * DAY_MS });
    const provider = acceptingProvider();
    await sendActivationNudges({ em: db.em(), env: {}, importAvailable: true, now: NOW, send: () => Promise.resolve({ providerMessageIds: ['m'], type: 'accepted' }), spacingMs: 0 });
    await sql('update "sent_email" set "sent_at" = ?', [NOW]);

    await run(provider.send, after(2 * DAY_MS));

    expect(provider.recipients()).toEqual([appuser.appuserKey]);
  });

  it.each(['account.initial-sync', 'transaction-import'])('waits while a sync or import of theirs is queued or running (%s)', async (operationType) => {
    const { appuser } = await withEmptyAccount(db.em());
    await sql(
      `insert into "background_operation" ("appuser_key", "attempt_count", "correlation_id", "operation_type", "queue_provider", "resource_id", "retryable", "status", "created_at", "updated_at")
       values (?, 1, ?, ?, 'pg-boss', 'resource', true, 'queued', ?, ?)`,
      [appuser.appuserKey, randomUUID(), operationType === 'account.initial-sync' ? ACCOUNT_INITIAL_SYNC_QUEUE : operationType, ago(2 * HOUR_MS), ago(2 * HOUR_MS)],
    );
    const provider = acceptingProvider();

    await run(provider.send);
    expect(provider.sent).toEqual([]);

    await sql(`update "background_operation" set "status" = 'succeeded'`);
    await run(provider.send);
    expect(provider.recipients()).toEqual([appuser.appuserKey]);
  });

  it('does not make a last-reminder promise after tips are turned off during the batch', async () => {
    const em = db.em();
    const first = await withEmptyAccount(em, { signedUpAgo: 3.6 * DAY_MS });
    const next = await withEmptyAccount(em);
    const provider = acceptingProvider();

    await run(async (input) => {
      if (!provider.sent.length) {
        em.create(EmailNotificationPreference, { appuserKey: next.appuser, growthEmailsEnabled: false }, { partial: true });
        await em.flush();
      }
      return provider.send(input);
    });

    expect(provider.recipients()).toEqual([first.appuser.appuserKey]);
    expect(await sql('select last_activation_email_at from appuser where appuser_key = ?', [next.appuser.appuserKey])).toEqual([{ last_activation_email_at: null }]);
  });

  it('skips someone whose data arrives while the run is sending to others', async () => {
    const em = db.em();
    const before = await withEmptyAccount(em, { signedUpAgo: 3.6 * DAY_MS });
    const arriving = await withEmptyAccount(em);
    const provider = acceptingProvider();

    await run(async (input) => {
      await addTransaction(em, arriving, { amount: -12, date: NOW, status: 'BOOKED' });
      return provider.send(input);
    });

    expect(provider.recipients()).toEqual([before.appuser.appuserKey]);
    expect(await db.em().fork().count(SentEmail, { emailType: LAST_ACTIVATION_NUDGE_EMAIL_TYPE })).toBe(1);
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

  it('reaches an unconfirmed address even when AI requires a verified email', async () => {
    const em = db.em();
    const unconfirmed = await newcomer(em, { verified: false });
    const confirmed = await newcomer(em);
    const provider = acceptingProvider();

    vi.stubEnv('AI_REQUIRES_VERIFIED_EMAIL', 'true');
    try {
      await run(provider.send, NOW);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(provider.recipients().toSorted((a, b) => a - b)).toEqual([unconfirmed.appuser.appuserKey, confirmed.appuser.appuserKey].toSorted((a, b) => a - b));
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

  it("waits an hour after someone asked for the bank key setup's link by email, and does not count it as an optional email", async () => {
    const em = db.em();
    const asked = await newcomer(em);
    const other = await newcomer(em);
    await sendBankKeySetupLink(em, asked.appuser, 'sign_in', { now: ago(HOUR_MS / 4), send: () => Promise.resolve({ providerMessageIds: ['link'], type: 'accepted' }) });
    const provider = acceptingProvider();

    await run(provider.send);
    expect(provider.recipients()).toEqual([other.appuser.appuserKey]);

    await run(provider.send, after(HOUR_MS));
    expect(provider.recipients()).toEqual([other.appuser.appuserKey, asked.appuser.appuserKey]);
  });

  it('tries again after a refusal that may clear, and fails the job when the provider is the problem', async () => {
    const { appuser } = await newcomer(db.em());
    const provider = acceptingProvider();
    const job = (sendLast: Send) => handleActivationNudgeJob({ em: db.em(), env: { SMTP_HOST: 'smtp.example.test' }, logger: { info: vi.fn() }, now: NOW, sendLast, spacingMs: 0 });

    await expect(job(() => Promise.resolve({ errorCode: 'econnection', retryable: true, type: 'rejected' }))).rejects.toThrow(/stopped/);
    expect(await job(provider.send)).toMatchObject({ last: { due: 1, sent: 1 } });
    expect(provider.recipients()).toEqual([appuser.appuserKey]);
  });

  it('still sends the last reminder when the first one had to stop, then fails the job', async () => {
    const em = db.em();
    const { appuser } = await newcomer(em);
    for (let i = 0; i < 3; i += 1) await newcomer(em, { firstAgo: null, signedUpAgo: DAY_MS });
    const provider = acceptingProvider();

    await expect(handleActivationNudgeJob({
      em: db.em(), env: { SMTP_HOST: 'smtp.example.test' }, logger: { info: vi.fn() }, now: NOW,
      send: () => Promise.resolve({ errorCode: 'smtp_552', retryable: false, type: 'rejected' }), sendLast: provider.send, spacingMs: 0,
    })).rejects.toThrow(/stopped/);

    expect(provider.recipients()).toEqual([appuser.appuserKey]);
  });

  it('reads the clock again for the last reminder, after the first one has been sent', async () => {
    const { appuser } = await newcomer(db.em(), { signedUpAgo: 3 * DAY_MS - HOUR_MS });
    await newcomer(db.em(), { firstAgo: null, signedUpAgo: DAY_MS });
    const provider = acceptingProvider();
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await handleActivationNudgeJob({
        em: db.em(), env: { SMTP_HOST: 'smtp.example.test' }, logger: { info: vi.fn() },
        send: () => {
          vi.setSystemTime(after(HOUR_MS));
          return Promise.resolve({ providerMessageIds: ['m'], type: 'accepted' });
        },
        sendLast: provider.send, spacingMs: 0,
      });
    } finally {
      vi.useRealTimers();
    }

    expect(provider.recipients()).toEqual([appuser.appuserKey]);
  });
});

describe('the last activation reminder email', () => {
  const unsubscribe = { headers: { 'List-Unsubscribe': '<https://api.example.test/v1/marketing/email-opt-out?token=T>' }, url: 'https://app.example.test/pt/unsubscribe?token=T' };
  const input = { appuserKey: 7, emailAddress: 'ana@example.test', emailVerified: true, firstName: 'Ana', importAvailable: true, language: SupportedLanguages.PT, start: { kind: 'first_account' } } satisfies LastActivationNudgeEmailInput;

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
  });

  it('leaves the import out where the server takes no files', async () => {
    expect((await send({ importAvailable: false })).links).toEqual(['?start=connect', '?start=manual', '']);
    expect((await send({ importAvailable: false, start: { accountKey: 42, kind: 'own_account' } })).links).toEqual(['/accounts/42?start=add', '/accounts/42']);
  });

  it('offers no import to someone who sees only accounts of others, where its link could not start one', async () => {
    const start = { kind: 'another_account' } as const;
    const { links, message } = await send({ start });
    expect(new Set(links)).toEqual(new Set(['/accounts?add=true']));
    expect(message.text).toBe((await send({ importAvailable: false, start })).message.text);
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
