import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { IMPORT_REMINDER_CRON } from '@app/jobs/import-reminder.queue';
import { handleImportReminderJob } from '@app/jobs/import-reminder.worker';
import type { Account } from '@entity/Account';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { ImportReminder } from '@entity/ImportReminder';
import { SentEmail } from '@entity/SentEmail';
import { TenantType } from '@entity/Tenant';
import { TransactionImportRow, TransactionImportRowStatus } from '@entity/TransactionImportRow';
import { TransactionImportSession, TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { reminderMonth } from '@service/email/import-reminder-window';
import { type ImportReminderEmailInput, sendImportReminderEmail, sendImportReminders } from '@service/email/import-reminder.service';
import { purgeImportReminders, purgeSentEmails } from '@service/privacy/retention-purge.service';

const url = vi.hoisted(() => ({ value: 'https://money.example.test/finance/' }));
vi.mock('@utils/constants', async (importOriginal) => ({
  ...await importOriginal<typeof import('@utils/constants')>(),
  get FRONTEND_URL() { return url.value; },
}));
vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
/** A Tuesday: December has ended. */
const NOW = new Date('2027-01-05T15:30:00.000Z');
const FEBRUARY = new Date('2027-02-05T15:30:00.000Z');
const MARCH = new Date('2027-03-05T15:30:00.000Z');
const APRIL = new Date('2027-04-05T15:30:00.000Z');
const on = (day: string) => new Date(`${day}T12:00:00.000Z`);

type Send = (input: ImportReminderEmailInput) => Promise<RenderedEmailOutcome>;

/** A provider that accepts every message and keeps what it was asked to send. */
function acceptingProvider() {
  const sent: ImportReminderEmailInput[] = [];
  const send: Send = (input) => {
    sent.push(input);
    return Promise.resolve({ providerMessageIds: [`message-${sent.length}`], type: 'accepted' });
  };
  /** Per email: who got it, and the accounts it named. */
  const told = () => sent.map((input) => [input.appuserKey, input.accounts.map((account) => account.accountKey)]);
  return { send, sent, told };
}

describe('the days a reminder may go', () => {
  it('leaves at least two days three days clear of the monthly story and the weekly summary in any month', () => {
    const [minute, hour, days] = IMPORT_REMINDER_CRON.split(' ');
    expect([minute, hour, days]).toEqual(['30', '15', '4-8']);
    for (let month = 0; month < 48; month += 1) {
      const first = new Date(Date.UTC(2026, month, 1, 9));
      const mondays = Array.from({ length: 14 }, (_, day) => new Date(Date.UTC(2026, month, day - 5, 9))).filter((day) => day.getUTCDay() === 1);
      const clear = [4, 5, 6, 7, 8].map((day) => new Date(Date.UTC(2026, month, day, 15, 30)))
        .filter((at) => reminderMonth(at) !== null && [first, ...mondays].every((email) => email > at || at.getTime() - email.getTime() >= 3 * DAY_MS));
      expect(clear.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('asks for the month that ended, across a year, and for none on another day', () => {
    expect(reminderMonth(NOW)?.firstDay).toBe('2026-12-01');
    expect(reminderMonth(on('2027-01-03'))).toBeNull();
    expect(reminderMonth(on('2027-01-09'))).toBeNull();
  });
});

describe('the import reminder', () => {
  // From the migrations: logins live in better-auth's own table, which has no entity.
  const db = useTestDatabase({ schema: 'migrations' });
  const sql = (query: string, params: unknown[] = []) => db.em().getConnection().execute<Record<string, unknown>[]>(query, params);
  const run = (send: Send, now = NOW, options: { env?: NodeJS.ProcessEnv; limit?: number } = {}) => sendImportReminders({ em: db.em(), env: {}, now, send, spacingMs: 0, ...options });
  const reminders = (appuser: Appuser) => db.em().fork().count(ImportReminder, { appuserKey: { appuserKey: appuser.appuserKey } });
  const sentRow = (appuser: Appuser, month = '2026-12') => db.em().fork().findOne(SentEmail, { appuser: { appuserKey: appuser.appuserKey }, emailType: `import-reminder:${month}` });

  interface ImportInput {
    account?: Account;
    at: Date;
    /** Who imported it; the household's owner by default. */
    by?: Appuser;
    /** The days its lines are dated, new to the account. */
    days?: string[];
    /** The days of lines that repeat what the account has. */
    repeats?: string[];
    /** The account it was started on, when the file's lines go to another. */
    startedOn?: Account;
    status?: TransactionImportSessionStatus;
    /** Its lines and file were deleted, as 7 days after an import. */
    swept?: boolean;
  }

  async function imported(em: EntityManager, home: Household, input: ImportInput): Promise<void> {
    const { account = home.account, at, by = home.appuser, days = [], repeats = [], startedOn = account, swept = false } = input;
    const session = em.create(TransactionImportSession, {
      accountKey: startedOn, appuserKey: by, committedAt: at, createdAt: at, expiresAt: at, format: 'generic-csv', publicId: randomUUID(), s3Bucket: 'bucket', s3Key: randomUUID(),
      status: input.status ?? TransactionImportSessionStatus.SUCCEEDED, tenantKey: home.tenant, updatedAt: at,
      ...(swept ? { detailsDeletedAt: at, rowCounts: { duplicate: 0, failed: 0, imported: days.length, invalid: 0, new: 0, possible_duplicate: 0, skipped: repeats.length } } : {}),
    }, { partial: true });
    await em.flush();
    for (const [index, day] of [...days, ...repeats].entries()) {
      const isNew = index < days.length;
      if (isNew) {
        const { transactionKey } = await addTransaction(em, home, { account, amount: -10, appuser: account.accountOwnerAppuserKey!, date: on(day), status: 'BOOKED' });
        await sql('update "transaction" set "created_at" = ?, "description_dirty" = \'FROM THE FILE\', "nordigen_internal_transaction_id" = "internal_transaction_id" where "transaction_key" = ?', [at, transactionKey]);
      }
      if (!swept) {
        em.create(TransactionImportRow, {
          normalized: { date: day } as TransactionImportRow['normalized'], raw: {}, sourceRow: index, status: isNew ? TransactionImportRowStatus.IMPORTED : TransactionImportRowStatus.SKIPPED,
          targetAccountKey: account, transactionImportSessionKey: session,
        }, { partial: true });
      }
    }
    await em.flush();
  }

  /** Someone who imported November's statement at the start of December, and nothing since. */
  async function behind(em: EntityManager): Promise<Household> {
    const home = await seedHousehold(em);
    await imported(em, home, { at: on('2026-12-02'), days: ['2026-11-10', '2026-11-28'], swept: true });
    return home;
  }

  async function connect(em: EntityManager, home: Household, account: Account, input: { accessValidUntil?: Date; status?: BankConnectionStatus } = {}): Promise<void> {
    account.bankConnectionKey = em.create(BankConnection, {
      accessValidUntil: input.accessValidUntil ?? on('2027-06-01'), appuserKey: home.appuser, externalId: randomUUID(), provider: 'enable_banking', status: input.status ?? BankConnectionStatus.LINKED, tenantKey: home.tenant,
    }, { partial: true });
    await em.flush();
  }

  it('names the accounts someone imports into that lack the month that ended, the last imported first', async () => {
    const em = db.em();
    const home = await behind(em);
    const savings = await addAccount(em, home, { name: 'Savings' });
    await imported(em, home, { account: savings, at: on('2026-12-20'), days: ['2026-12-19'], swept: true });
    const provider = acceptingProvider();

    expect(await run(provider.send)).toMatchObject({ due: 1, sent: 1 });

    expect(provider.sent).toEqual([{
      accounts: [{ accountKey: savings.accountKey, name: 'Savings' }, { accountKey: home.account.accountKey, name: 'Current account' }],
      appuserKey: home.appuser.appuserKey, emailAddress: home.appuser.emailAddress, firstName: 'Owner', language: SupportedLanguages.EN, month: '2026-12-01',
    }]);
    expect(await sentRow(home.appuser)).toMatchObject({ providerMessageIds: ['message-1'], status: 'sent' });
  });

  it('goes only on the first days of a month', async () => {
    await behind(db.em());
    const provider = acceptingProvider();

    for (const day of ['2027-01-03', '2027-01-09', '2027-01-20']) await run(provider.send, on(day));
    expect(provider.sent).toEqual([]);

    await run(provider.send, on('2027-01-08'));
    expect(provider.sent).toHaveLength(1);
  });

  it('counts an import for three months, and only one that was carried out', async () => {
    const em = db.em();
    const old = await seedHousehold(em);
    await imported(em, old, { at: on('2026-10-05'), days: ['2026-09-20'], swept: true });
    const recent = await seedHousehold(em);
    await imported(em, recent, { at: on('2026-10-06'), days: ['2026-09-20'], swept: true });
    const part = await seedHousehold(em);
    await imported(em, part, { at: on('2026-12-02'), days: ['2026-11-20'], status: TransactionImportSessionStatus.PARTIAL, swept: true });
    const dropped = await seedHousehold(em);
    await imported(em, dropped, { at: on('2026-12-02'), days: ['2026-11-20'], status: TransactionImportSessionStatus.CANCELLED });
    await seedHousehold(em);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.told()).toEqual([part, recent].map((home) => [home.appuser.appuserKey, [home.account.accountKey]]));
  });

  describe('judges the month by the dates the file held, not by the day of the import', () => {
    it.each<[string, Omit<ImportInput, 'account' | 'by'>, boolean]>([
      ['the statement of the month, imported after it', { at: on('2027-01-02'), days: ['2026-12-05', '2026-12-30'] }, true],
      ['an import on the last day of the month', { at: on('2026-12-31'), days: ['2026-12-30'], swept: true }, true],
      ['a quiet month, whose statement ends early', { at: on('2027-01-03'), days: ['2026-12-04'] }, true],
      ['an import after the month of lines the account had already', { at: on('2027-01-03'), repeats: ['2026-12-04'] }, true],
      ['an import after the month of an older statement', { at: on('2027-01-03'), days: ['2026-11-30'] }, false],
      ['an import in the middle of the month', { at: on('2026-12-15'), days: ['2026-12-14'], swept: true }, false],
      ['an import in the middle of the month with a payment still to come', { at: on('2026-12-15'), days: ['2026-12-14', '2026-12-28'], swept: true }, false],
      ['a line with no readable date', { at: on('2027-01-03'), repeats: ['soon'] }, false],
    ])('%s', async (_case, input, hasMonth) => {
      const em = db.em();
      await imported(em, await seedHousehold(em), input);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toHaveLength(hasMonth ? 0 : 1);
    });

    it('a transaction typed by hand does not stand for the statement', async () => {
      const em = db.em();
      const home = await behind(em);
      await addTransaction(em, home, { amount: -10, date: on('2026-12-30'), status: 'BOOKED' });
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toHaveLength(1);
    });
  });

  it('knows which accounts a file with several went to while its lines are kept, and after that only the one it wrote to where it started', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const other = await addAccount(em, home);
    await imported(em, home, { account: other, at: on('2026-12-30'), days: ['2026-11-20'], startedOn: home.account });
    const swept = await seedHousehold(em);
    await imported(em, swept, { account: await addAccount(em, swept), at: on('2026-12-02'), days: ['2026-11-20'], startedOn: swept.account, swept: true });
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.told()).toEqual([[home.appuser.appuserKey, [other.accountKey]]]);
  });

  describe('leaves out an account', () => {
    it('that a bank connection syncs, and still names the imported one beside it', async () => {
      const em = db.em();
      const home = await behind(em);
      const synced = await addAccount(em, home);
      await imported(em, home, { account: synced, at: on('2026-12-03'), days: ['2026-11-20'], swept: true });
      await connect(em, home, synced);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.told()).toEqual([[home.appuser.appuserKey, [home.account.accountKey]]]);
    });

    it('but not one whose connection no longer works', async () => {
      const em = db.em();
      const ended = await behind(em);
      await connect(em, ended, ended.account, { accessValidUntil: on('2026-11-01') });
      const revoked = await behind(em);
      await connect(em, revoked, revoked.account, { status: BankConnectionStatus.REVOKED });
      const closedThere = await behind(em);
      await connect(em, closedThere, closedThere.account);
      closedThere.account.bankUnavailableSince = on('2026-11-01');
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toHaveLength(3);
    });

    it('that is closed or deleted', async () => {
      const em = db.em();
      (await behind(em)).account.closed = true;
      (await behind(em)).account.deletedAt = NOW;
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });
  });

  describe('names an account only to someone who may import into it', () => {
    it('never a private one no longer shared with them for changes, nor one of another household', async () => {
      const em = db.em();
      const home = await seedHousehold(em);
      const partner = await addPartner(em, home);
      const [hidden, readable, writable] = [await addAccount(em, home, { isPrivate: true }), await addAccount(em, home, { isPrivate: true }), await addAccount(em, home, { isPrivate: true })];
      await addShare(em, home, readable, partner);
      await addShare(em, home, writable, partner, 'write');
      for (const account of [hidden, readable, writable]) await imported(em, home, { account, at: on('2026-12-02'), by: partner, days: ['2026-11-20'], swept: true });
      const other = await behind(em);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(new Map(provider.told() as [number, number[]][])).toEqual(new Map([[other.appuser.appuserKey, [other.account.accountKey]], [partner.appuserKey, [writable.accountKey]]]));
    });

    it('never to a viewer, nor to someone who left the household', async () => {
      const em = db.em();
      const viewer = await behind(em);
      (await em.findOneOrFail(AppuserTenant, { appuserKey: viewer.appuser })).role = HouseholdRole.VIEWER;
      const left = await behind(em);
      (await em.findOneOrFail(AppuserTenant, { appuserKey: left.appuser })).recordActive = false;
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });
  });

  describe('in a shared household', () => {
    it('reminds only whoever imported into the account last', async () => {
      const em = db.em();
      const home = await behind(em);
      const partner = await addPartner(em, home);
      await imported(em, home, { at: on('2026-12-10'), by: partner, days: ['2026-11-29'], swept: true });
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.told()).toEqual([[partner.appuserKey, [home.account.accountKey]]]);
    });

    it('does not turn to another member when that one has the reminders off, but does when they left', async () => {
      const em = db.em();
      const home = await behind(em);
      const partner = await addPartner(em, home);
      await imported(em, home, { at: on('2026-12-10'), by: partner, days: ['2026-11-29'], swept: true });
      em.create(EmailNotificationPreference, { appuserKey: partner, importRemindersEnabled: false }, { partial: true });
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);
      expect(provider.sent).toEqual([]);

      (await em.findOneOrFail(AppuserTenant, { appuserKey: partner })).recordActive = false;
      await em.flush();
      await run(provider.send);
      expect(provider.told()).toEqual([[home.appuser.appuserKey, [home.account.accountKey]]]);
    });

    it('reminds nobody when another member has imported the month', async () => {
      const em = db.em();
      const home = await behind(em);
      const partner = await addPartner(em, home);
      await imported(em, home, { at: on('2027-01-02'), by: partner, days: ['2026-12-30'] });
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });
  });

  it('skips a deleted or deactivated account, demo data, and someone who turned these emails off', async () => {
    const em = db.em();
    (await behind(em)).appuser.deletedAt = NOW;
    (await behind(em)).appuser.recordActive = false;
    (await behind(em)).appuser.accountType = AppuserAccountType.DEMO;
    (await behind(em)).tenant.tenantType = TenantType.DEMO;
    (await behind(em)).appuser.marketingOptOut = NOW;
    em.create(EmailNotificationPreference, { appuserKey: (await behind(em)).appuser, importRemindersEnabled: false }, { partial: true });
    const otherOff = await behind(em);
    em.create(EmailNotificationPreference, { appuserKey: otherOff.appuser, growthEmailsEnabled: false }, { partial: true });
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.told()).toEqual([[otherOff.appuser.appuserKey, [otherOff.account.accountKey]]]);
  });

  it('goes only to a confirmed address on a server that asks for one', async () => {
    const em = db.em();
    const login = ({ emailAddress, externalUserId }: Appuser, confirmed: boolean) =>
      sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)', [externalUserId, 'Owner', emailAddress, confirmed]);
    await login((await behind(em)).appuser, false);
    const confirmed = await behind(em);
    await login(confirmed.appuser, true);
    const provider = acceptingProvider();

    await run(provider.send, NOW, { env: { AI_REQUIRES_VERIFIED_EMAIL: 'true' } });

    expect(provider.told()).toEqual([[confirmed.appuser.appuserKey, [confirmed.account.accountKey]]]);
  });

  it('keeps three days from another optional email, and thirty from the email to someone gone quiet', async () => {
    const em = db.em();
    const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
    em.create(SentEmail, { appuser: (await behind(em)).appuser, emailType: 'ms:m:202612', sentAt: ago(2.9), status: 'sent' }, { partial: true });
    const clear = await behind(em);
    em.create(SentEmail, { appuser: clear.appuser, emailType: 'ms:m:202612', sentAt: ago(3.1), status: 'sent' }, { partial: true });
    const [quiet, longAgo] = [await behind(em), await behind(em)];
    await em.flush();
    await sql('update "appuser" set "quiet_email_at" = ? where "appuser_key" = ?', [ago(29), quiet.appuser.appuserKey]);
    await sql('update "appuser" set "quiet_email_at" = ? where "appuser_key" = ?', [ago(31), longAgo.appuser.appuserKey]);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.told().map(([appuserKey]) => appuserKey)).toEqual([clear.appuser.appuserKey, longAgo.appuser.appuserKey]);
  });

  describe('at most once a month', () => {
    it('holds over the runs of a month, and when the record of the email is gone', async () => {
      const home = await behind(db.em());
      const savings = await addAccount(db.em(), home);
      const provider = acceptingProvider();
      await run(provider.send, on('2027-01-04'));

      // Another account falls behind meanwhile: it waits for the next month.
      await imported(db.em(), home, { account: savings, at: on('2027-01-05'), days: ['2026-11-20'] });
      await run(provider.send, on('2027-01-06'));
      await sql('update "sent_email" set "sent_at" = ?, "updated_at" = ?', [on('2026-11-01'), on('2026-11-01')]);
      await purgeSentEmails(db.em(), on('2027-01-07'));
      expect(await sentRow(home.appuser)).toBeNull();
      await run(provider.send, on('2027-01-08'));

      expect(provider.sent).toHaveLength(1);
    });

    it('is claimed by one of two runs at once', async () => {
      const home = await behind(db.em());
      const provider = acceptingProvider();

      await Promise.all([run(provider.send), run(provider.send)]);

      expect(provider.sent).toHaveLength(1);
      expect(await reminders(home.appuser)).toBe(1);
    });
  });

  describe('stops after two reminders with no import', () => {
    /** The daily purges at `now`, with each email's record aged to the day it went. */
    async function purge(now: Date): Promise<void> {
      await sql('update "sent_email" "s" set "sent_at" = "r"."reminded_at", "updated_at" = "r"."reminded_at" from "import_reminder" "r" where "r"."appuser_key" = "s"."appuser_appuser_key" and "s"."email_type" = \'import-reminder:\' || to_char("r"."month", \'YYYY-MM\')');
      await purgeSentEmails(db.em(), now);
      await purgeImportReminders(db.em(), now);
    }

    async function remindedTwice(provider: ReturnType<typeof acceptingProvider>): Promise<{ home: Household; savings: Account }> {
      const em = db.em();
      const home = await seedHousehold(em);
      const savings = await addAccount(em, home);
      // Late enough to be within three months of the last run.
      for (const account of [home.account, savings]) await imported(em, home, { account, at: on('2026-12-20'), days: ['2026-11-20'], swept: true });
      await run(provider.send, NOW);
      await purge(FEBRUARY);
      await run(provider.send, FEBRUARY);
      expect(provider.sent).toHaveLength(2);
      return { home, savings };
    }

    it('and says nothing the third month', async () => {
      const provider = acceptingProvider();
      await remindedTwice(provider);
      await purge(MARCH);

      await run(provider.send, MARCH);

      expect(provider.sent).toHaveLength(2);
    });

    it('and starts again once the person imports into one of the accounts it named', async () => {
      const provider = acceptingProvider();
      const { home, savings } = await remindedTwice(provider);
      await imported(db.em(), home, { account: savings, at: on('2027-02-10'), days: ['2027-01-20'], swept: true });

      await run(provider.send, MARCH);

      expect(provider.told().at(-1)).toEqual([home.appuser.appuserKey, [savings.accountKey, home.account.accountKey]]);
      expect(provider.sent).toHaveLength(3);
    });

    it('for the accounts it named, while an import into another account brings a reminder for that one', async () => {
      const provider = acceptingProvider();
      const { home } = await remindedTwice(provider);
      const joint = await addAccount(db.em(), home);
      await imported(db.em(), home, { account: joint, at: on('2027-02-10'), days: ['2027-01-20'], swept: true });

      await run(provider.send, MARCH);

      expect(provider.told().at(-1)).toEqual([home.appuser.appuserKey, [joint.accountKey]]);
    });

    it('even when a third account, never named, is still behind', async () => {
      const provider = acceptingProvider();
      const { home } = await remindedTwice(provider);
      const reopened = await addAccount(db.em(), home);
      await imported(db.em(), home, { account: reopened, at: on('2026-12-21'), days: ['2026-11-20'], swept: true });

      await run(provider.send, MARCH);

      expect(provider.sent).toHaveLength(2);
    });

    it('and forgets the reminders once no import they followed can count', async () => {
      const provider = acceptingProvider();
      const { home } = await remindedTwice(provider);

      await purge(APRIL);
      expect(await reminders(home.appuser)).toBe(4);
      await run(provider.send, APRIL);
      await purge(on('2027-05-06'));

      expect(await reminders(home.appuser)).toBe(0);
      expect(provider.sent).toHaveLength(2);
    });
  });

  it('spreads a backlog over runs', async () => {
    const em = db.em();
    for (let count = 0; count < 3; count += 1) await behind(em);
    const provider = acceptingProvider();

    expect(await run(provider.send, on('2027-01-05'), { limit: 2 })).toMatchObject({ due: 2, sent: 2 });
    expect(await run(provider.send, on('2027-01-06'), { limit: 2 })).toMatchObject({ due: 1, sent: 1 });

    expect(new Set(provider.sent.map((input) => input.appuserKey)).size).toBe(3);
  });

  it('reads the accounts again before each send', async () => {
    const em = db.em();
    const homes = [await behind(em), await behind(em), await behind(em)] as const;
    const savings = await addAccount(em, homes[1]);
    await imported(em, homes[1], { account: savings, at: on('2026-12-01'), days: ['2026-11-20'], swept: true });
    const provider = acceptingProvider();

    await run(async (input) => {
      if (provider.sent.length === 0) {
        await imported(db.em(), homes[1], { at: on('2027-01-05'), days: ['2026-12-30'] });
        await sql('update "appuser" set "marketing_opt_out" = ? where "appuser_key" = ?', [NOW, homes[2].appuser.appuserKey]);
      }
      return provider.send(input);
    });

    expect(provider.told()).toEqual([[homes[0].appuser.appuserKey, [homes[0].account.accountKey]], [homes[1].appuser.appuserKey, [savings.accountKey]]]);
  });

  it('tries again, last, after a refusal that may clear, and spends the month on any other answer', async () => {
    const em = db.em();
    const [full, gone, silent] = [await behind(em), await behind(em), await behind(em)];
    const send = vi.fn<Send>()
      .mockResolvedValueOnce({ errorCode: 'smtp_552', retryable: false, type: 'rejected' })
      .mockResolvedValueOnce({ errorCode: 'smtp_550', recipient: true, retryable: false, type: 'rejected' })
      .mockResolvedValueOnce({ type: 'unknown' });
    expect(await run(send, on('2027-01-04'))).toMatchObject({ due: 3, failed: 1, postponed: 1, unknown: 1 });
    // The refused one does not count as a reminder.
    expect(await Promise.all([full, gone, silent].map((home) => reminders(home.appuser)))).toEqual([0, 1, 1]);
    const fresh = await behind(em);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.told().map(([appuserKey]) => appuserKey)).toEqual([fresh.appuser.appuserKey, full.appuser.appuserKey]);
    expect(await sentRow(full.appuser)).toMatchObject({ status: 'sent' });
  });

  it('is forgotten with the financial account', async () => {
    const home = await behind(db.em());
    await run(acceptingProvider().send);
    await sql('delete from "transaction_import_session"');
    await sql('delete from "transaction"');

    await sql('delete from "account" where "account_key" = ?', [home.account.accountKey]);

    expect(await reminders(home.appuser)).toBe(0);
  });

  it('runs only where there is an email provider and somewhere to import a file to', async () => {
    await behind(db.em());
    const provider = acceptingProvider();
    const job = (env: NodeJS.ProcessEnv) => handleImportReminderJob({ em: db.em(), env, logger: { info: vi.fn() }, now: NOW, send: provider.send, spacingMs: 0 });
    const email = { SMTP_HOST: 'smtp.example.test' };
    const storage = { AWS_ACCESS_KEY_ID: 'id', AWS_SECRET_ACCESS_KEY: 'secret' };

    expect(await job(email)).toBeNull();
    expect(await job(storage)).toBeNull();
    expect(provider.sent).toEqual([]);
    expect(await job({ ...email, ...storage })).toMatchObject({ sent: 1 });
  });
});

describe('the import reminder email', () => {
  it.each([
    [SupportedLanguages.EN, 'en', 'December'], [SupportedLanguages.PT, 'pt', 'dezembro'], [SupportedLanguages.ES, 'es', 'diciembre'], [SupportedLanguages.IT, 'it', 'dicembre'],
  ])('opens each account\'s own import, under the server\'s path, in %s', async (language, locale, month) => {
    vi.mocked(sendRenderedEmail).mockClear();
    const unsubscribeFor = vi.fn(() => ({ headers: { 'List-Unsubscribe': '<https://money.example.test/one-click>' }, url: 'https://money.example.test/unsubscribe' }));

    await sendImportReminderEmail({
      accounts: [{ accountKey: 12, name: 'Everyday' }, { accountKey: 15, name: null }], appuserKey: 7, emailAddress: 'owner@example.test', language, month: '2026-12-01',
    }, unsubscribeFor);

    const email = vi.mocked(sendRenderedEmail).mock.calls[0]?.[0];
    const text = email?.text ?? '';
    expect(text).toContain(`https://money.example.test/finance/${locale}/accounts/12?start=import&utm_source=wondermoney&utm_medium=email&utm_campaign=import_reminder`);
    expect(text).toContain(`https://money.example.test/finance/${locale}/accounts/15?start=import&`);
    expect(text).toContain(`https://money.example.test/finance/${locale}/settings?tab=notifications`);
    expect(email?.subject).toContain(month);
    expect(email?.idempotencyKey).toBe('import-reminder:2026-12:7');
    expect(email?.headers).toEqual({ 'List-Unsubscribe': '<https://money.example.test/one-click>' });
    expect(unsubscribeFor).toHaveBeenCalledWith(7, EmailCategory.IMPORT_REMINDERS, language);
  });
});
