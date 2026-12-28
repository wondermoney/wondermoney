import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 7).toString('base64');
});

import { addPartner, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { SimplefinConnection } from '@entity/SimplefinConnection';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncAccountService from '@service/account/account-initial-sync-account.service';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { classifyBankSyncError, runBankSyncPhases } from '@service/bank-sync-run/bank-sync-run';
import { ACCESS_URL, accountSetV1, accountSetV2, at, fakeSimplefinServer, publicResolver } from '@service/simplefin/__tests__/fixtures';
import { encryptAccessUrl } from '@service/simplefin/simplefin-credential';

import { bankConnectionRef } from '../registry';
import { SimplefinProvider } from '../simplefin.provider';

/*
 * SimpleFIN end to end through the real account and transaction phases and the real database,
 * against a recorded (synthetic) account set served in memory. No request leaves the process.
 */
describe('SimpleFIN syncs through the provider interface', () => {
  const db = useTestDatabase();
  const NOW = new Date('2026-11-11T09:00:00Z');

  async function linkSimplefin(household: Household) {
    const em = db.em();
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    await currencyFor(em, 'USD');
    await currencyFor(em, 'CAD');
    const connection = em.create(BankConnection, { appuserKey: household.appuser, externalId: `simplefin:${randomUUID()}`, provider: 'simplefin', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    em.create(SimplefinConnection, { ...encryptAccessUrl(ACCESS_URL), appuserKey: household.appuser, bankConnectionKey: connection, serverHost: 'beta-bridge.simplefin.org', tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return connection;
  }

  async function sync(connection: BankConnection, provider: SimplefinProvider, fetchWindowDays = 365) {
    const row = await db.em().findOneOrFail(BankConnection, { bankConnectionKey: connection.bankConnectionKey });
    return runBankSyncPhases({
      accountService: accountInitialSyncAccountService,
      connection: bankConnectionRef(row),
      correlationId: `simplefin-${connection.bankConnectionKey}`,
      fetchWindowDays,
      provider,
      queueJobId: 'job',
      transactionService: accountInitialSyncTransactionService,
    });
  }

  const providerFor = (server: ReturnType<typeof fakeSimplefinServer>, now = NOW) => new SimplefinProvider({ fetch: server.fetch, now: () => now, resolver: publicResolver });

  async function storedRows(accountId: string) {
    const account = await db.em().findOneOrFail(Account, { accountId }, { filters: false });
    return db.em().find(Transaction, { accountKey: account }, { filters: false, orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' }, populate: ['transactionStatusKey'] });
  }

  it('creates the accounts, balances and transactions from one request', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    const server = fakeSimplefinServer();

    const result = await sync(connection, providerFor(server));

    expect(result.status).toBe('full_success');
    expect(server.calls).toHaveLength(1);
    // The first sync reads the most the Bridge serves in one request: 89 days.
    const startDate = Number(new URL(server.calls[0]?.url ?? '').searchParams.get('start-date'));
    expect(NOW.getTime() / 1000 - startDate).toBe(89 * 24 * 60 * 60);

    const checking = await db.em().findOneOrFail(Account, { accountId: 'ACT-CHECKING-1' }, { filters: false, populate: ['accountFinancialInstitutionKey', 'currencyKey'] });
    expect(checking).toMatchObject({ accountName: 'Everyday Checking', balance: 1234.56 });
    expect(checking.currencyKey.code).toBe('USD');
    expect(checking.openingBalanceDate?.toISOString()).toBe('2026-11-10T12:00:00.000Z');
    expect(checking.accountFinancialInstitutionKey).toMatchObject({ displayName: 'Example Bank', id: 'simplefin:examplebank.test', provider: AccountFinancialInstitutionProvider.SIMPLEFIN });
    expect(checking.bankConnectionKey?.bankConnectionKey).toBe(connection.bankConnectionKey);
    const card = await db.em().findOneOrFail(Account, { accountId: 'ACT-CARD-1' }, { filters: false });
    expect(card.balance).toBe(-310);

    const rows = await storedRows('ACT-CHECKING-1');
    expect(rows.map((row) => ({ amount: row.settlementAmount, id: row.nordigenInternalTransactionId, status: row.transactionStatusKey?.name }))).toEqual([
      { amount: -42.1, id: 'simplefin:TRN-1001', status: 'BOOKED' },
      { amount: 2500, id: 'simplefin:TRN-1002', status: 'BOOKED' },
      { amount: -15, id: 'simplefin:TRN-1003', status: 'PENDING' },
    ]);

    const detail = await db.em().findOneOrFail(SimplefinConnection, { bankConnectionKey: { bankConnectionKey: connection.bankConnectionKey } }, { filters: false });
    expect(detail).toMatchObject({ institutionId: 'simplefin:examplebank.test', institutionName: 'Example Bank' });
    const institutions = await providerFor(server).describeInstitutions(db.em(), [connection.bankConnectionKey]);
    expect(institutions.get(connection.bankConnectionKey)).toEqual({ id: 'simplefin:examplebank.test', name: 'Example Bank' });
  });

  it('promotes a pending row in place when it posts under the same id, and asks only for what is new', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    await sync(connection, providerFor(fakeSimplefinServer()));

    const posted = accountSetV1();
    const pendingRow = posted.accounts[0] as { transactions: { amount: string; id: string; pending?: boolean; posted: number }[] };
    const coffee = pendingRow.transactions.find((row) => row.id === 'TRN-1003');
    if (coffee) Object.assign(coffee, { amount: '-15.00', pending: false, posted: at('2026-11-11') });
    const later = fakeSimplefinServer({ accounts: () => posted });
    const laterNow = new Date('2026-11-12T09:00:00Z');

    const result = await sync(connection, providerFor(later, laterNow), 5);

    expect(result.status).toBe('full_success');
    const rows = await storedRows('ACT-CHECKING-1');
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.nordigenInternalTransactionId === 'simplefin:TRN-1003')?.transactionStatusKey?.name).toBe('BOOKED');
    // A refresh reads from a week before the last good sync, not the full 89 days again.
    const startDate = Number(new URL(later.calls[0]?.url ?? '').searchParams.get('start-date'));
    expect(laterNow.getTime() / 1000 - startDate).toBeLessThan(9 * 24 * 60 * 60);
  });

  it('promotes the pending row when the posted one arrives under a new id, without storing it twice', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    await sync(connection, providerFor(fakeSimplefinServer()));

    const posted = accountSetV1();
    const checking = posted.accounts[0] as { transactions: { amount: string; description: string; id: string; pending?: boolean; posted: number }[] };
    checking.transactions = checking.transactions.filter((row) => row.id !== 'TRN-1003');
    checking.transactions.push({ amount: '-15.00', description: 'Coffee House', id: 'TRN-1003-POSTED', posted: at('2026-11-11') });

    await sync(connection, providerFor(fakeSimplefinServer({ accounts: () => posted }), new Date('2026-11-12T09:00:00Z')), 5);

    const rows = await storedRows('ACT-CHECKING-1');
    expect(rows.map((row) => [row.nordigenInternalTransactionId, row.transactionStatusKey?.name])).toEqual([
      ['simplefin:TRN-1001', 'BOOKED'],
      ['simplefin:TRN-1002', 'BOOKED'],
      ['simplefin:TRN-1003-POSTED', 'BOOKED'],
    ]);
  });

  it('re-dates a card\'s rows by the purchase (transacted_at) once the account is a credit card, without storing them twice', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    const set = accountSetV1();
    const card = set.accounts[1] as { transactions: Record<string, unknown>[] };
    card.transactions = [{ amount: '-310.00', description: 'Online Store', id: 'TRN-2001', posted: at('2026-11-05'), transacted_at: at('2026-11-01') }];
    const server = () => fakeSimplefinServer({ accounts: () => set });
    await sync(connection, providerFor(server()));
    const [before] = await storedRows('ACT-CARD-1');
    // Not yet a card: dated by `posted`, as every SimpleFIN row is.
    expect(before?.transactionDate?.toISOString().slice(0, 10)).toBe('2026-11-05');

    const em = db.em();
    const creditCard = (await em.findOne(AccountType, { description: 'CREDIT_CARD' })) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Account, { accountId: 'ACT-CARD-1' }, { accountTypeKey: creditCard });
    await sync(connection, providerFor(server(), new Date('2026-11-12T09:00:00Z')), 5);

    const rows = await storedRows('ACT-CARD-1');
    expect(rows.map((row) => [row.transactionKey, row.nordigenInternalTransactionId, row.transactionDate?.toISOString().slice(0, 10)])).toEqual([[before?.transactionKey, 'simplefin:TRN-2001', '2026-11-01']]);
  });

  it('reaches back once, in its one request, for a card stored before it was one', async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    const set = accountSetV1();
    const card = set.accounts[1] as { transactions: { posted: number }[] };
    const purchase = { amount: '-310.00', description: 'Online Store', id: 'TRN-2001', posted: at(daysAgo(30)), transacted_at: at(daysAgo(34)) };
    // As the server does, it lists what was posted since the asked day.
    const syncAgain = async () => {
      const server = fakeSimplefinServer({ accounts: () => set });
      const provider = new SimplefinProvider({
        fetch: (...args: Parameters<typeof server.fetch>) => {
          const from = Number(new URL(String(args[0])).searchParams.get('start-date'));
          card.transactions = purchase.posted >= from ? [purchase] : [];
          return server.fetch(...args);
        },
        resolver: publicResolver,
      });
      await sync(connection, provider, 5);
      expect(server.calls).toHaveLength(1);
      return Math.round((Date.now() / 1000 - Number(new URL(server.calls[0]?.url ?? '').searchParams.get('start-date'))) / 86_400);
    };
    await syncAgain();
    expect((await storedRows('ACT-CARD-1')).map((row) => row.transactionDate?.toISOString().slice(0, 10))).toEqual([daysAgo(30)]);
    expect(await syncAgain()).toBeLessThan(30);

    const em = db.em();
    const creditCard = (await em.findOne(AccountType, { description: 'CREDIT_CARD' })) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Account, { accountId: 'ACT-CARD-1' }, { accountTypeKey: creditCard });

    expect(await syncAgain()).toBe(89);
    expect((await storedRows('ACT-CARD-1')).map((row) => row.transactionDate?.toISOString().slice(0, 10))).toEqual([daysAgo(34)]);
    expect(await syncAgain()).toBeLessThan(30);
  });

  it('keeps an account the person deleted deleted on every later sync, and still syncs the others', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    await sync(connection, providerFor(fakeSimplefinServer()));
    await db.em().nativeUpdate(Account, { accountId: 'ACT-CHECKING-1' }, { balance: 5, deletedAt: new Date() }, { filters: false });

    const result = await sync(connection, providerFor(fakeSimplefinServer(), new Date('2026-11-12T09:00:00Z')), 5);

    expect(result.status).toBe('full_success');
    const deleted = await db.em().findOneOrFail(Account, { accountId: 'ACT-CHECKING-1' }, { filters: false });
    expect(deleted).toMatchObject({ balance: 5, deletedAt: expect.any(Date) });
    const card = await db.em().findOneOrFail(Account, { accountId: 'ACT-CARD-1' }, { filters: false });
    expect(card).toMatchObject({ balance: -310, deletedAt: null });
  });

  it('finishes well, with nothing synced, when the person deleted every account', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    await sync(connection, providerFor(fakeSimplefinServer()));
    await db.em().nativeUpdate(Account, { bankConnectionKey: connection }, { deletedAt: new Date() }, { filters: false });

    const result = await sync(connection, providerFor(fakeSimplefinServer(), new Date('2026-11-12T09:00:00Z')), 5);

    expect(result.status).toBe('full_success');
    expect(await db.em().count(Account, { bankConnectionKey: connection, deletedAt: null }, { filters: false })).toBe(0);
  });

  it('brings a deleted account back, history included, when the person connects SimpleFIN again, until they delete it again', async () => {
    const household = await seedHousehold(db.em());
    const first = await linkSimplefin(household);
    await sync(first, providerFor(fakeSimplefinServer()));
    const original = await db.em().findOneOrFail(Account, { accountId: 'ACT-CHECKING-1' }, { filters: false });
    await db.em().nativeUpdate(Account, { accountId: 'ACT-CHECKING-1' }, { deletedAt: new Date() }, { filters: false });
    const deletedAt = async () => (await db.em().findOneOrFail(Account, { accountKey: original.accountKey }, { filters: false })).deletedAt;

    const second = await linkSimplefin(household);
    // The earlier connection still runs: it lists the account too, and is no reconnect.
    await sync(first, providerFor(fakeSimplefinServer(), new Date('2026-11-12T09:00:00Z')), 5);
    expect(await deletedAt()).toEqual(expect.any(Date));

    await sync(second, providerFor(fakeSimplefinServer(), new Date('2026-11-12T09:00:00Z')));
    expect(await deletedAt()).toBeNull();
    expect(await storedRows('ACT-CHECKING-1')).toHaveLength(3);

    await db.em().nativeUpdate(Account, { accountId: 'ACT-CHECKING-1' }, { deletedAt: new Date() }, { filters: false });
    await sync(second, providerFor(fakeSimplefinServer(), new Date('2026-11-13T09:00:00Z')), 5);
    await sync(first, providerFor(fakeSimplefinServer(), new Date('2026-11-13T09:00:00Z')), 5);
    expect(await deletedAt()).toEqual(expect.any(Date));
  });

  it('gives a second member who links the same bank their own account, and leaves the one the first deleted deleted', async () => {
    const household = await seedHousehold(db.em());
    const first = await linkSimplefin(household);
    await sync(first, providerFor(fakeSimplefinServer()));
    await db.em().nativeUpdate(Account, { accountId: 'ACT-CHECKING-1' }, { deletedAt: new Date() }, { filters: false });
    const partner = await addPartner(db.em(), household);

    const theirs = await linkSimplefin({ ...household, appuser: partner });
    await sync(theirs, providerFor(fakeSimplefinServer()));
    await sync(first, providerFor(fakeSimplefinServer(), new Date('2026-11-12T09:00:00Z')), 5);

    const accounts = await db.em().find(Account, { accountId: 'ACT-CHECKING-1' }, { filters: false, orderBy: { accountKey: 'ASC' } });
    expect(accounts.map((account) => [account.accountOwnerAppuserKey?.appuserKey, account.deletedAt == null])).toEqual([[household.appuser.appuserKey, false], [partner.appuserKey, true]]);
    expect(await db.em().count(Transaction, { accountKey: accounts[1] }, { filters: false })).toBe(3);
  });

  it('asks from the oldest pending hold, so one the server still lists is never expired', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    const now = new Date();
    const day = (n: number) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const set = accountSetV1();
    const checking = set.accounts[0] as { transactions: Record<string, unknown>[] };
    checking.transactions = [{ amount: '-200.00', description: 'Hotel Sol', id: 'TRN-HOLD', pending: true, posted: 0, transacted_at: at(day(14)) }];
    // Answers with the rows from the start date it was asked for only.
    const answering = () => {
      const server = fakeSimplefinServer({
        accounts: () => {
          const from = Number(new URL(server.calls.at(-1)?.url ?? '').searchParams.get('start-date'));
          return { ...set, accounts: set.accounts.map((account) => ({ ...account as object, transactions: (account as { transactions: { posted: number; transacted_at?: number }[] }).transactions.filter((row) => (row.posted || (row.transacted_at ?? 0)) >= from) })) };
        },
      });
      return server;
    };
    await sync(connection, providerFor(answering(), now));

    await sync(connection, providerFor(answering(), now), 5);
    expect((await storedRows('ACT-CHECKING-1')).map((row) => row.transactionStatusKey?.name)).toEqual(['PENDING']);

    checking.transactions = [];
    await sync(connection, providerFor(answering(), now), 5);
    expect((await storedRows('ACT-CHECKING-1')).map((row) => row.transactionStatusKey?.name)).toEqual(['EXPIRED']);
  });

  it('moves the connection to revoked on a 403 and fails the run as an ended consent', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    const provider = providerFor(fakeSimplefinServer({ accountsStatus: 403 }));

    const error = await sync(connection, provider).then(() => undefined, (rejection: unknown) => rejection);

    expect(classifyBankSyncError(error, { permanentErrorNames: [] })).toEqual({ code: 'consent_expired', isPermanent: true });
    const row = await db.em().findOneOrFail(BankConnection, { bankConnectionKey: connection.bankConnectionKey });
    expect(row.status).toBe(BankConnectionStatus.REVOKED);
    expect(await provider.getSessionStatus(bankConnectionRef(row))).toBe('ended');
  });

  it('records SimpleFIN\'s error list as the run\'s code, failing only the accounts it names', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);
    const set = accountSetV2({ errlist: [{ code: 'con.auth', conn_id: 'CON-B', msg: 'Example Trust needs you to sign in again' }] });
    set.accounts = set.accounts.filter((account) => account.id !== 'ACT-B2');

    const result = await sync(connection, providerFor(fakeSimplefinServer({ accounts: () => set })));

    expect(result).toMatchObject({ reportedErrorCode: 'institution_action_required', status: 'partial' });
    expect(await db.em().findOne(Account, { accountId: 'ACT-A1' }, { filters: false })).not.toBeNull();
    expect(await db.em().findOne(Account, { accountId: 'ACT-B1' }, { filters: false })).toBeNull();
  });

  it('leaves a custom-currency account out and says so', async () => {
    const household = await seedHousehold(db.em());
    const connection = await linkSimplefin(household);

    const result = await sync(connection, providerFor(fakeSimplefinServer({ accounts: () => accountSetV2() })));

    expect(result).toMatchObject({ reportedErrorCode: 'unsupported_currency', status: 'partial' });
    expect(await db.em().findOne(Account, { accountId: 'ACT-B2' }, { filters: false })).toBeNull();
    expect(await db.em().findOne(Account, { accountId: 'ACT-B1' }, { filters: false })).not.toBeNull();
  });
});
