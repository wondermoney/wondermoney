import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold, type TransactionInput } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { handleFirstDataEmailJob } from '@app/jobs/first-data-email.worker';
import type { Account } from '@entity/Account';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { SentEmail } from '@entity/SentEmail';
import { TenantType } from '@entity/Tenant';
import type { Transaction } from '@entity/Transaction';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { FIRST_DATA_EMAIL_TYPE, type FirstDataArrival, type FirstDataEmailInput, firstDataPage, sendFirstDataEmail, sendFirstDataEmails } from '@service/email/first-data-email.service';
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

type Send = (input: FirstDataEmailInput) => Promise<RenderedEmailOutcome>;

/** A provider that accepts every message and keeps what it was asked to send. */
function acceptingProvider() {
  const sent: FirstDataEmailInput[] = [];
  const send: Send = (input) => {
    sent.push(input);
    return Promise.resolve({ providerMessageIds: [`message-${sent.length}`], type: 'accepted' });
  };
  return { recipients: () => sent.map((input) => input.appuserKey), send, sent };
}

describe('the first-data email', () => {
  // From the migrations: sessions live in better-auth's own table, which has no entity.
  const db = useTestDatabase({ schema: 'migrations' });
  const sql = (query: string, params: unknown[] = []) => db.em().getConnection().execute<Record<string, number>[]>(query, params);
  /** Runs an insert that returns its new row's key as `key`. */
  const insert = async (query: string, params: unknown[]): Promise<number> => {
    const [row] = await sql(query, params);
    if (row?.['key'] === undefined) throw new Error('The insert returned no key');
    return row['key'];
  };
  const run = (send: Send, now = NOW) => sendFirstDataEmails({ em: db.em(), now, send, spacingMs: 0 });

  /** The email may go to `appuser` for data that arrived since `from` (two days before {@link NOW}, unless told). */
  const openFrom = (appuser: Appuser, from = ago(2 * DAY_MS)) => sql('update "appuser" set "first_data_email_from" = ? where "appuser_key" = ?', [from, appuser.appuserKey]);

  /** A household whose owner signed up two days ago, with one account added by hand well before the last hour. */
  async function household(em: EntityManager): Promise<Household> {
    const created = await seedHousehold(em);
    await openFrom(created.appuser);
    await sql('update "account" set "created_at" = ? where "account_key" = ?', [ago(DAY_MS), created.account.accountKey]);
    return created;
  }

  /** Links `account` to a bank of `owner`'s, synced successfully unless told otherwise. */
  async function link(account: Account, owner: Appuser, synced = true): Promise<void> {
    const bankConnectionKey = await insert(
      `insert into "bank_connection" ("appuser_key", "provider", "status", "created_at", "updated_at") values (?, 'enable_banking', 'linked', ?, ?) returning "bank_connection_key" as "key"`,
      [owner.appuserKey, ago(DAY_MS), ago(DAY_MS)],
    );
    await sql('update "account" set "bank_connection_key" = ?, "transactions_refreshed_at" = ?, "created_at" = ? where "account_key" = ?', [bankConnectionKey, synced ? ago(3 * HOUR_MS) : null, ago(DAY_MS), account.accountKey]);
  }

  const arrivedAt = (transaction: Transaction, at: Date) => sql('update "transaction" set "created_at" = ? where "transaction_key" = ?', [at, transaction.transactionKey]);

  /** A booked transaction the bank sent, three hours before {@link NOW} unless told otherwise. */
  async function synced(em: EntityManager, home: Household, input: Partial<TransactionInput> & { at?: Date } = {}): Promise<Transaction> {
    const { at = ago(3 * HOUR_MS), ...rest } = input;
    const transaction = await addTransaction(em, home, { amount: -10, date: ago(20 * DAY_MS), enableBankingTransactionId: randomUUID(), status: 'BOOKED', ...rest });
    await arrivedAt(transaction, at);
    return transaction;
  }

  /** A household whose first bank sync brought one transaction. */
  async function firstSync(em: EntityManager): Promise<Household> {
    const home = await household(em);
    await link(home.account, home.appuser);
    await synced(em, home);
    return home;
  }

  /** A file `importer` imported, that wrote `transactions`, three hours before {@link NOW}. */
  async function importSession(home: Household, importer: Appuser, transactions: Transaction[], status = 'succeeded'): Promise<void> {
    const sessionKey = await insert(
      `insert into "transaction_import_session" ("appuser_key", "tenant_key", "account_key", "expires_at", "format", "public_id", "s3_bucket", "s3_key", "status", "auto_commit", "created_at", "updated_at")
       values (?, ?, ?, ?, 'statement', ?, 'bucket', 'key', ?, false, ?, ?) returning "transaction_import_session_key" as "key"`,
      [importer.appuserKey, home.tenant.tenantKey, home.account.accountKey, after(DAY_MS), randomUUID(), status, ago(3 * HOUR_MS), ago(3 * HOUR_MS)],
    );
    for (const [index, transaction] of transactions.entries()) {
      await sql(
        `insert into "transaction_import_row" ("transaction_import_session_key", "source_row", "raw", "status", "imported_transaction_key", "created_at", "updated_at") values (?, ?, '{}'::jsonb, 'imported', ?, now(), now())`,
        [sessionKey, index + 1, transaction.transactionKey],
      );
      await arrivedAt(transaction, ago(3 * HOUR_MS));
    }
  }

  /** A portfolio of `owner`'s with one trade per date, from a broker file `importer` imported or typed by hand (null). */
  async function portfolio(home: Household, owner: Appuser, dates: Date[], importer: Appuser | null = owner): Promise<number> {
    const portfolioKey = await insert(
      `insert into "portfolio" ("name", "currency_key", "tenant_key", "portfolio_owner_appuser_key", "created_at", "updated_at") values ('Broker', ?, ?, ?, now(), now()) returning "portfolio_key" as "key"`,
      [home.currency.currencyKey, home.tenant.tenantKey, owner.appuserKey],
    );
    const sessionKey = importer ? await insert(
      `insert into "portfolio_import_session" ("appuser_key", "tenant_key", "portfolio_key", "correlation_id", "import_type", "s3_bucket", "s3_key", "status", "created_at", "updated_at")
       values (?, ?, ?, ?, 'trades', 'bucket', 'key', 'succeeded', ?, ?) returning "portfolio_import_session_key" as "key"`,
      [importer.appuserKey, home.tenant.tenantKey, portfolioKey, randomUUID(), ago(3 * HOUR_MS), ago(3 * HOUR_MS)],
    ) : null;
    for (const [index, date] of dates.entries()) {
      const tradeKey = await insert(
        `insert into "financial_transaction" ("portfolio_key", "tenant_key", "appuser_key", "quantity", "settlement_amount", "settlement_currency_key", "settlement_unit_amount", "internal_transaction_id", "transaction_date", "created_at", "updated_at")
         values (?, ?, ?, 1, 10, ?, 10, ?, ?, ?, now()) returning "transaction_key" as "key"`,
        [portfolioKey, home.tenant.tenantKey, owner.appuserKey, home.currency.currencyKey, randomUUID(), date, ago(3 * HOUR_MS)],
      );
      if (sessionKey !== null) {
        await sql(
          `insert into "portfolio_import_row" ("portfolio_import_session_key", "row_number", "raw_json", "status", "imported_financial_transaction_key", "created_at", "updated_at") values (?, ?, '{}'::jsonb, 'imported', ?, now(), now())`,
          [sessionKey, index + 1, tradeKey],
        );
      }
    }
    return portfolioKey;
  }

  const sentRow = (appuser: Appuser) => db.em().fork().findOne(SentEmail, { appuser: { appuserKey: appuser.appuserKey }, emailType: FIRST_DATA_EMAIL_TYPE });

  it('rechecks consent and membership before sharing first-sync details', async () => {
    const em = db.em();
    const first = await firstSync(em);
    const left = await firstSync(em);
    const paused = await firstSync(em);
    const provider = acceptingProvider();

    await run(async (input) => {
      await sql('update appuser_tenant set record_active = false where appuser_key = ?', [left.appuser.appuserKey]);
      await sql('update appuser set marketing_opt_out = ? where appuser_key = ?', [NOW, paused.appuser.appuserKey]);
      return provider.send(input);
    });

    expect(provider.recipients()).toEqual([first.appuser.appuserKey]);
  });

  it('says how many transactions a first bank sync brought, in how many accounts and since when, once', async () => {
    const em = db.em();
    const home = await household(em);
    await link(home.account, home.appuser);
    const savings = await addAccount(em, home);
    await link(savings, home.appuser);
    await synced(em, home, { date: ago(300 * DAY_MS) });
    await synced(em, home, { date: ago(5 * DAY_MS) });
    await synced(em, home, { account: savings, date: ago(2 * DAY_MS) });
    const provider = acceptingProvider();

    const first = await run(provider.send);
    const again = await run(provider.send, after(DAY_MS));

    expect(first).toMatchObject({ due: 1, sent: 1 });
    expect(again).toMatchObject({ due: 0, sent: 0 });
    expect(provider.sent).toEqual([{
      appuserKey: home.appuser.appuserKey,
      arrival: { arrivedIn: 'accounts', newest: ago(2 * DAY_MS), newestPlaceKey: savings.accountKey, places: 2, since: ago(300 * DAY_MS), transactions: 3 },
      emailAddress: home.appuser.emailAddress, emailVerified: false, firstName: 'Owner', language: SupportedLanguages.EN, now: NOW,
    }]);
    expect(await sentRow(home.appuser)).toMatchObject({ providerMessageIds: ['message-1'], status: 'sent' });
  });

  it('goes after the first file someone imports into an account added by hand', async () => {
    const em = db.em();
    const home = await household(em);
    await importSession(home, home.appuser, [await addTransaction(em, home, { amount: -5, date: ago(40 * DAY_MS), status: 'BOOKED' })]);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent.map((input) => input.arrival)).toMatchObject([{ arrivedIn: 'accounts', places: 1, transactions: 1 }]);
  });

  it('speaks of the portfolio when the first import is a broker file', async () => {
    const em = db.em();
    const home = await household(em);
    const key = await portfolio(home, home.appuser, [ago(90 * DAY_MS), ago(8 * DAY_MS)]);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent.map((input) => input.arrival)).toEqual([{ arrivedIn: 'portfolios', newest: ago(8 * DAY_MS), newestPlaceKey: key, places: 1, since: ago(90 * DAY_MS), transactions: 2 }]);
  });

  it('does not go for data typed by hand, an empty sync, a sync that never succeeded or an import that failed', async () => {
    const em = db.em();
    const typed = await household(em);
    await arrivedAt(await addTransaction(em, typed, { amount: -5, date: NOW, status: 'BOOKED' }), ago(3 * HOUR_MS));
    await portfolio(typed, typed.appuser, [ago(DAY_MS)], null);
    const empty = await household(em);
    await link(empty.account, empty.appuser);
    const failed = await household(em);
    await link(failed.account, failed.appuser, false);
    await synced(em, failed);
    const failedImport = await household(em);
    await importSession(failedImport, failedImport.appuser, [await addTransaction(em, failedImport, { amount: -5, date: NOW, status: 'BOOKED' })], 'failed');
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it('still goes at the first bank sync of someone who had been typing transactions by hand, and counts only what the bank brought', async () => {
    const em = db.em();
    const home = await household(em);
    await openFrom(home.appuser, ago(30 * DAY_MS));
    await arrivedAt(await addTransaction(em, home, { amount: -5, date: NOW, status: 'BOOKED' }), ago(20 * DAY_MS));
    await link(home.account, home.appuser);
    await synced(em, home);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent.map((input) => input.arrival.transactions)).toEqual([1]);
  });

  describe('once ever', () => {
    it('is not sent again after the record of it is deleted, even for new data', async () => {
      const em = db.em();
      const home = await firstSync(em);
      const provider = acceptingProvider();
      await run(provider.send);

      const later = new Date(Date.now() + 60 * DAY_MS);
      await purgeSentEmails(em, later);
      expect(await sentRow(home.appuser)).toBeNull();
      await sql('delete from "transaction"');
      await synced(em, home, { at: new Date(later.getTime() - 3 * HOUR_MS) });
      await run(provider.send, later);

      expect(provider.sent).toHaveLength(1);
    });

    it('never goes to someone who already had data when the email was introduced, whatever arrives afterwards', async () => {
      const em = db.em();
      const typed = await firstSync(em);
      await arrivedAt(await addTransaction(em, typed, { amount: -5, date: NOW, status: 'BOOKED' }), ago(3 * DAY_MS));
      const bank = await firstSync(em);
      await synced(em, bank, { at: ago(3 * DAY_MS) });
      const removed = await firstSync(em);
      const old = await synced(em, removed, { at: ago(3 * DAY_MS) });
      old.deletedAt = NOW;
      const trades = await firstSync(em);
      await portfolio(trades, trades.appuser, [ago(DAY_MS)], null);
      await sql('update "financial_transaction" set "created_at" = ?', [ago(3 * DAY_MS)]);
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });

    it('never goes once four days have passed since the first data arrived, even when more arrives', async () => {
      const em = db.em();
      const home = await firstSync(em);
      await sql('insert into "email_notification_preference" ("appuser_key", "growth_emails_enabled", "created_at", "updated_at") values (?, false, now(), now())', [home.appuser.appuserKey]);
      const provider = acceptingProvider();
      await run(provider.send, after(5 * DAY_MS));

      await sql('update "email_notification_preference" set "growth_emails_enabled" = true');
      await synced(em, home, { at: after(5 * DAY_MS) });
      await run(provider.send, after(6 * DAY_MS));

      expect(provider.sent).toEqual([]);
    });

    it('is open to everyone who signs up, without the app setting it', async () => {
      const em = db.em();
      const home = await seedHousehold(em);
      const [row] = await sql('select "first_data_email_from" is not null as "open" from "appuser" where "appuser_key" = ?', [home.appuser.appuserKey]);
      expect(row?.['open']).toBe(true);
    });

    it('is claimed by one of two runs at once', async () => {
      const home = await firstSync(db.em());
      const provider = acceptingProvider();
      const inside = vi.fn<Send>(async (input) => {
        if (provider.sent.length === 0) await run(async (nested) => provider.send(nested));
        return provider.send(input);
      });

      await run(inside);

      expect(provider.recipients()).toEqual([home.appuser.appuserKey]);
    });
  });

  describe('counts only what the recipient can see', () => {
    it("leaves out hidden, deleted and pending transactions, and a deleted account's", async () => {
      const em = db.em();
      const home = await firstSync(em);
      await synced(em, home, { hidden: true });
      await synced(em, home, { status: 'PENDING' });
      const deleted = await synced(em, home);
      deleted.deletedAt = NOW;
      const closedAccount = await addAccount(em, home);
      await link(closedAccount, home.appuser);
      await synced(em, home, { account: closedAccount });
      closedAccount.deletedAt = NOW;
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => input.arrival)).toMatchObject([{ places: 1, transactions: 1 }]);
    });

    it("does not go when all that arrived is hidden", async () => {
      const em = db.em();
      const home = await household(em);
      await link(home.account, home.appuser);
      await synced(em, home, { hidden: true });
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });

    it("goes only to the member whose data arrived, and never counts another member's account, private or shared", async () => {
      const em = db.em();
      const home = await firstSync(em);
      const partner = await addPartner(em, home);
      await openFrom(partner);
      const watcher = await addPartner(em, home);
      await openFrom(watcher);
      const secret = await addAccount(em, home, { isPrivate: true, owner: partner });
      await link(secret, partner);
      await synced(em, home, { account: secret });
      await synced(em, home, { account: secret });
      await addShare(em, home, secret, watcher, 'read');
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => [input.appuserKey, input.arrival.transactions, input.arrival.newestPlaceKey])).toEqual([
        [home.appuser.appuserKey, 1, home.account.accountKey], [partner.appuserKey, 2, secret.accountKey],
      ]);
    });

    it("does not go for a file another member imported into the person's account, nor to the member who imported it", async () => {
      const em = db.em();
      const home = await household(em);
      const partner = await addPartner(em, home);
      await openFrom(partner);
      await importSession(home, partner, [await addTransaction(em, home, { amount: -5, date: NOW, status: 'BOOKED' })]);
      await portfolio(home, home.appuser, [ago(DAY_MS)], partner);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });

    it("keeps another household's data out, and data left in a household the person is no longer in", async () => {
      const em = db.em();
      const own = await firstSync(em);
      const other = await firstSync(em);
      await synced(em, other);
      await sql('update "transaction" set "tenant_key" = ? where "account_key" = ? and "transaction_key" = (select max("transaction_key") from "transaction")', [own.tenant.tenantKey, other.account.accountKey]);
      const left = await firstSync(em);
      await sql('update "appuser_tenant" set "record_active" = false where "appuser_key" = ?', [left.appuser.appuserKey]);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => [input.appuserKey, input.arrival.transactions])).toEqual([[own.appuser.appuserKey, 1], [other.appuser.appuserKey, 1]]);
    });
  });

  it('skips a deleted or deactivated account, demo data, and someone who turned these emails off', async () => {
    const em = db.em();
    (await firstSync(em)).appuser.deletedAt = NOW;
    (await firstSync(em)).appuser.recordActive = false;
    (await firstSync(em)).appuser.accountType = AppuserAccountType.DEMO;
    (await firstSync(em)).tenant.tenantType = TenantType.DEMO;
    (await firstSync(em)).appuser.marketingOptOut = NOW;
    em.create(EmailNotificationPreference, { appuserKey: (await firstSync(em)).appuser, growthEmailsEnabled: false }, { partial: true });
    const otherOff = await firstSync(em);
    em.create(EmailNotificationPreference, { appuserKey: otherOff.appuser, weeklyInsightsEnabled: false }, { partial: true });
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.recipients()).toEqual([otherOff.appuser.appuserKey]);
  });

  it('reaches an unconfirmed address even when AI requires a verified email', async () => {
    const em = db.em();
    const login = ({ emailAddress, externalUserId }: Appuser, confirmed: boolean) =>
      sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)', [externalUserId, 'Owner', emailAddress, confirmed]);
    const unconfirmed = await firstSync(em);
    await login(unconfirmed.appuser, false);
    const confirmed = await firstSync(em);
    await login(confirmed.appuser, true);
    const provider = acceptingProvider();

    vi.stubEnv('AI_REQUIRES_VERIFIED_EMAIL', 'true');
    try {
      await run(provider.send, NOW);
    } finally {
      vi.unstubAllEnvs();
    }

    expect(provider.recipients()).toEqual([unconfirmed.appuser.appuserKey, confirmed.appuser.appuserKey]);
  });

  it('only personalizes mail for the login that verified the delivery address', async () => {
    const em = db.em();
    const unverified = await firstSync(em);
    const missing = await firstSync(em);
    const mismatch = await firstSync(em);
    const verified = await firstSync(em);
    // A verified address on a different login does not authenticate either destination.
    for (const [user, address, confirmed] of [
      [unverified.appuser, unverified.appuser.emailAddress, false],
      [mismatch.appuser, missing.appuser.emailAddress, true],
      [verified.appuser, verified.appuser.emailAddress, true],
    ] as const) {
      await sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)', [user.externalUserId, 'Owner', address, confirmed]);
    }
    const transport = vi.mocked(sendRenderedEmail).mockReset().mockResolvedValue({ providerMessageIds: ['id'], type: 'accepted' });

    const result = await run((input) => sendFirstDataEmail(input, () => ({ headers: {}, url: 'https://app.example.test/unsubscribe' })));

    expect(result.sent).toBe(4);
    const delivered = new Map(transport.mock.calls.map(([message]) => [message.to.email, message]));
    for (const { appuser } of [unverified, missing, mismatch]) {
      const message = delivered.get(appuser.emailAddress);
      expect(message?.to).toEqual({ email: appuser.emailAddress });
      expect(message?.text).not.toMatch(/Owner|accounts\/\d+/);
    }
    const detailed = delivered.get(verified.appuser.emailAddress);
    expect(detailed?.to.name).toBe('Owner');
    expect(detailed?.text).toContain(`/accounts/${verified.account.accountKey}?`);
  });

  describe('waits', () => {
    it('until an hour after the last transaction arrived, and then counts the whole sync', async () => {
      const em = db.em();
      const home = await firstSync(em);
      await synced(em, home, { at: ago(HOUR_MS / 2) });
      const provider = acceptingProvider();

      await run(provider.send);
      expect(provider.sent).toEqual([]);

      await run(provider.send, after(HOUR_MS));
      expect(provider.sent.map((input) => input.arrival.transactions)).toEqual([2]);
    });

    it.each(['account.initial-sync', 'account.auto-sync.requisition', 'transaction-import'])('while %s of theirs is queued or running, unless it has been stuck for a day', async (operationType) => {
      const em = db.em();
      const home = await firstSync(em);
      await sql(
        `insert into "background_operation" ("appuser_key", "attempt_count", "correlation_id", "operation_type", "queue_provider", "resource_id", "retryable", "status", "created_at", "updated_at")
         values (?, 1, ?, ?, 'pg-boss', 'resource', true, 'queued', ?, ?)`,
        [home.appuser.appuserKey, randomUUID(), operationType, ago(2 * HOUR_MS), ago(2 * HOUR_MS)],
      );
      const provider = acceptingProvider();

      await run(provider.send);
      expect(provider.sent).toEqual([]);

      await run(provider.send, after(DAY_MS));
      expect(provider.sent).toHaveLength(1);
    });

    /** Each trace that someone is in the app, web or mobile, left at `at`. */
    const traces: Record<string, (home: Household, at: Date) => Promise<unknown>> = {
      'a bank connection started': ({ appuser }, at) => sql(`insert into "bank_connection" ("appuser_key", "provider", "status", "created_at", "updated_at") values (?, 'enable_banking', 'created', ?, ?)`, [appuser.appuserKey, at, at]),
      'a file import worked on': ({ appuser, tenant }, at) => sql(
        `insert into "transaction_import_session" ("appuser_key", "tenant_key", "expires_at", "format", "public_id", "s3_bucket", "s3_key", "status", "auto_commit", "created_at", "updated_at")
         values (?, ?, ?, 'statement', ?, 'bucket', 'key', 'ready', false, ?, ?)`, [appuser.appuserKey, tenant.tenantKey, after(DAY_MS), randomUUID(), at, at]),
      'an account added': async (home, at) => sql('update "account" set "created_at" = ? where "account_key" = ?', [at, (await addAccount(db.em(), home)).accountKey]),
      'a session signed in or renewed': async ({ appuser }, at) => {
        await sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, true)', [appuser.externalUserId, 'Owner', appuser.emailAddress]);
        await sql('insert into "better_auth"."session" ("id", "userId", "token", "expiresAt", "createdAt", "updatedAt") values (?, ?, ?, ?, ?, ?)', [randomUUID(), appuser.externalUserId, randomUUID(), after(DAY_MS), at, at]);
      },
      'a transaction edited': ({ account, appuser, tenant }, at) => sql(
        `insert into "transaction_audit_log" ("actor_appuser_key", "actor_type", "appuser_key", "event_type", "tenant_key", "transaction_key", "account_key", "created_at", "updated_at")
         select ?, 'user', ?, 'user_edit', ?, max("transaction_key"), ?, ?, ? from "transaction" where "account_key" = ?`,
        [appuser.appuserKey, appuser.appuserKey, tenant.tenantKey, account.accountKey, at, at, account.accountKey]),
      'the phone checking in': ({ appuser }, at) => sql(`insert into "push_device" ("appuser_key", "token", "platform", "session_id", "last_seen_at", "created_at", "updated_at") values (?, ?, 'ios', 'session', ?, ?, ?)`, [appuser.appuserKey, randomUUID(), at, at, at]),
    };

    it.each(Object.keys(traces))('while the person is still using the app: %s in the last hour', async (trace) => {
      const em = db.em();
      const home = await firstSync(em);
      await traces[trace]?.(home, ago(HOUR_MS / 4));
      const idle = await firstSync(em);
      const provider = acceptingProvider();

      await run(provider.send);
      expect(provider.recipients()).toEqual([idle.appuser.appuserKey]);

      await run(provider.send, after(HOUR_MS));
      expect(provider.recipients()).toEqual([idle.appuser.appuserKey, home.appuser.appuserKey]);
    });
  });

  it('tries again after a refusal that may clear, and never after a refusal of the address or an answer that never came', async () => {
    const em = db.em();
    const full = await firstSync(em);
    const gone = await firstSync(em);
    const silent = await firstSync(em);
    const send = vi.fn<Send>()
      .mockResolvedValueOnce({ errorCode: 'smtp_552', retryable: false, type: 'rejected' })
      .mockResolvedValueOnce({ errorCode: 'smtp_550', recipient: true, retryable: false, type: 'rejected' })
      .mockResolvedValueOnce({ type: 'unknown' });

    expect(await run(send)).toMatchObject({ due: 3, failed: 1, postponed: 1, sent: 0, unknown: 1 });
    expect(await sentRow(full.appuser)).toBeNull();
    const provider = acceptingProvider();
    await run(provider.send);

    expect(provider.recipients()).toEqual([full.appuser.appuserKey]);
    expect(await sentRow(gone.appuser)).toMatchObject({ status: 'failed' });
    expect(await sentRow(silent.appuser)).toMatchObject({ status: 'unknown' });
  });

  it('the job sends nothing, and spends nobody\'s email, on a server with no email provider', async () => {
    const home = await firstSync(db.em());
    const provider = acceptingProvider();
    const job = (env: Record<string, string>) => handleFirstDataEmailJob({ em: db.em(), env, logger: { info: vi.fn() }, now: NOW, send: provider.send, spacingMs: 0 });

    expect(await job({})).toBeNull();
    expect(provider.sent).toEqual([]);
    await job({ SMTP_HOST: 'smtp.example.test' });
    expect(provider.recipients()).toEqual([home.appuser.appuserKey]);
  });
});

describe('what the first-data email sends', () => {
  const arrival: FirstDataArrival = { arrivedIn: 'accounts', newest: ago(DAY_MS), newestPlaceKey: 42, places: 2, since: ago(300 * DAY_MS), transactions: 312 };

  it("carries the tips category's own unsubscribe and one button, in the account's language", async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['id'], type: 'accepted' });
    const unsubscribeFor = vi.fn((_appuserKey: number, category: EmailCategory) => ({ headers: { 'List-Unsubscribe': `<https://app.example.test/${category}>` }, url: `https://app.example.test/${category}` }));

    await sendFirstDataEmail({ appuserKey: 7, arrival, emailAddress: 'ada@example.test', emailVerified: true, language: SupportedLanguages.PT, now: NOW }, unsubscribeFor);

    const message = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
    expect(message?.headers).toEqual({ 'List-Unsubscribe': `<https://app.example.test/${EmailCategory.GROWTH}>` });
    expect(message?.html).toContain('lang="pt"');
    expect(message?.html).toMatch(/href="[^"]*\/pt\/accounts\/transactions\?utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=first_data"/);
    expect(message?.html).toContain(`https://app.example.test/${EmailCategory.GROWTH}`);
    expect(message?.text).toContain('312');
  });

  it.each<[string, Partial<FirstDataArrival>, string, 'portfolio' | 'transactions']>([
    ['the list of every account', {}, 'accounts/transactions', 'transactions'],
    ['the one account', { places: 1 }, 'accounts/42', 'transactions'],
    ['the account with the newest, when the list would open empty', { newest: ago(90 * DAY_MS) }, 'accounts/42', 'transactions'],
    ["the one portfolio's transactions", { arrivedIn: 'portfolios', places: 1 }, 'portfolio/42/transactions', 'transactions'],
    ["the one portfolio's transactions, while its list still reaches the newest", { arrivedIn: 'portfolios', newest: ago(59 * DAY_MS), places: 1 }, 'portfolio/42/transactions', 'transactions'],
    ['the list of every portfolio', { arrivedIn: 'portfolios', newest: ago(31 * DAY_MS) }, 'portfolio/transactions', 'transactions'],
    ['the portfolio itself, and says so, when its list would open empty', { arrivedIn: 'portfolios', newest: ago(61 * DAY_MS) }, 'portfolio/42', 'portfolio'],
  ])('opens %s', (_where, change, path, shows) => {
    expect(firstDataPage({ ...arrival, ...change }, NOW)).toEqual({ path, shows });
  });

  it('names the portfolio on the button when it opens the portfolio, not its transactions', async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['id'], type: 'accepted' });

    await sendFirstDataEmail({
      appuserKey: 7, arrival: { ...arrival, arrivedIn: 'portfolios', newest: ago(61 * DAY_MS) }, emailAddress: 'ada@example.test', emailVerified: true, language: SupportedLanguages.EN, now: NOW,
    }, (() => ({ headers: {}, url: 'https://app.example.test/unsubscribe' })));

    const message = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
    expect(message?.text).toContain('See your portfolio');
    expect(message?.text).not.toContain('See your transactions');
  });
});
