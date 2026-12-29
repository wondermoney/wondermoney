import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { balanceChainBreaks } from '@app/__tests__/__helpers__/balance-chain-breaks';
import { addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncAccountService from '@service/account/account-initial-sync-account.service';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { setAccountShares } from '@service/account/account-share.service';
import { settleStatementImport } from '@service/account/account-statement-transaction';
import { EnableBankingProvider } from '@service/bank-providers/enable-banking.provider';
import { runBankSyncPhases } from '@service/bank-sync-run/bank-sync-run';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';
import { lockAccounts } from '@service/transaction/transaction-lock';

import { forgetConnectionLinks, serveAccountFrom } from '../account-standby.service';
import type { EnableBankingClient } from '../enable-banking-client.service';
import { createInitialEnableBankingAccounts } from '../enable-banking-initial-accounts.service';

/*
 * A joint account syncs through one holder's bank connection, and loses it when its owner stops sharing
 * the account with them and has no connection of their own. Its balance then follows its transactions
 * like a manual account's, so what it opens on must be what it held before the oldest of them: the first
 * balance the bank gave already counts its history. The link, the sync, the change of who sees the
 * account, the typed payment, the import and Recalculate are all the real ones, over a stubbed bank.
 */

const IBAN = 'PT50000201231234567890154';
const DAY_MS = 24 * 60 * 60 * 1000;

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
const noonDaysAgo = (days: number) => new Date(`${daysAgo(days)}T12:00:00Z`);

/** A payment as the bank sends it. */
const paid = (id: string, days: number, amount: string, { currency = 'EUR', status = 'BOOK' } = {}) => ({
  booking_date: daysAgo(days), credit_debit_indicator: 'DBIT', creditor: { name: `Shop ${id}` }, entry_reference: id, remittance_information: [`SHOP ${id}`], status, transaction_amount: { amount, currency },
});

interface Bank { connection: BankConnection; enableBanking: EnableBankingConnection; who: Appuser }

interface Joint { accountKey: number; household: Household; partner: Appuser; theirs: Bank }

describe('an account that lost its bank link', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const bank = { balance: '1000.00' as null | string, onFetch: undefined as (() => Promise<unknown>) | undefined, rows: [] as unknown[] };
  const client = {
    getAccountBalances: () => Promise.resolve({ balances: bank.balance === null ? [] : [{ balance_amount: { amount: bank.balance, currency: 'EUR' }, balance_type: 'CLBD' }] }),
    getAccountTransactions: async () => { await bank.onFetch?.(); return { transactions: bank.rows }; },
  } as unknown as EnableBankingClient;
  const provider = new EnableBankingProvider({ clientFor: () => client });
  let sequence = 0;

  async function link(household: Household, who: Appuser, uid: string, type = 'CACC'): Promise<Bank> {
    sequence += 1;
    const em = db.em();
    const accessValidUntil = new Date(Date.now() + 90 * DAY_MS);
    const connection = em.create(BankConnection, { accessValidUntil, appuserKey: who, externalId: `session-${sequence}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBanking = em.create(EnableBankingConnection, { accessValidUntil, appuserKey: who, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: connection, sessionId: `session-${sequence}`, state: `state-${sequence}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await createInitialEnableBankingAccounts(em, enableBanking, [{ account_id: { iban: IBAN }, cash_account_type: type, currency: 'EUR', name: 'Conta conjunta', uid }]);
    return { connection, enableBanking, who };
  }

  const refOf = (household: Household, { connection, who }: Bank) => ({ appuserId: who.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: connection.externalId ?? '', provider: 'enable_banking' as const, status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey });
  const sync = (household: Household, from: Bank) => runBankSyncPhases({
    accountService: accountInitialSyncAccountService, connection: refOf(household, from), correlationId: 'correlation', fetchWindowDays: 90, provider, queueJobId: 'job', transactionService: accountInitialSyncTransactionService,
  });

  const stored = (accountKey: number) => db.em().findOneOrFail(Account, { accountKey }, { filters: false });
  const balanceOf = async (accountKey: number) => (await stored(accountKey)).balance ?? null;

  /** `owner` removes the connection they made, as the disconnect route does. */
  async function disconnect({ connection, enableBanking }: Bank) {
    const em = db.em();
    await em.nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: enableBanking.enableBankingConnectionKey }, { deletedAt: new Date() }, { filters: false });
    await em.nativeUpdate(BankConnection, { bankConnectionKey: connection.bankConnectionKey }, { deletedAt: new Date() }, { filters: false });
    await forgetConnectionLinks(em, [enableBanking.enableBankingConnectionKey]);
  }

  /**
   * The household owner's account, synced through their own connection from what `bank` holds and then,
   * once they removed it (or, with `ownerKeeps`, let it end), through their partner's. With
   * `accountOf: 'partner'` the two are the other way round.
   */
  async function jointAccount({ accountOf = 'owner', balance = '1000.00', ownerKeeps = false, rows = [] as unknown[], type = 'CACC' }: { accountOf?: 'owner' | 'partner'; balance?: null | string; ownerKeeps?: boolean; rows?: unknown[]; type?: string } = {}): Promise<Joint> {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
    const partner = await addPartner(em, household);
    const [holder, other] = accountOf === 'owner' ? [household.appuser, partner] : [partner, household.appuser];
    Object.assign(bank, { balance, onFetch: undefined, rows });
    const own = await link(household, holder, 'uid-owner', type);
    await sync(household, own);
    const { accountKey } = await db.em().findOneOrFail(Account, { accountNumber: IBAN }, { filters: false });
    const theirs = await link(household, other, 'uid-partner', type);
    if (ownerKeeps) await db.em().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: own.enableBanking.enableBankingConnectionKey }, { status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });
    else await disconnect(own);
    const mover = db.em();
    const connection = await mover.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: theirs.enableBanking.enableBankingConnectionKey }, { filters: false });
    expect(await serveAccountFrom(mover, await mover.findOneOrFail(Account, { accountKey }, { filters: false }), connection, 'uid-partner')).toMatchObject({ outcome: 'moved' });
    return { accountKey, household, partner, theirs };
  }

  /** The household owner makes the account private to its owner: the other holder's connection stops serving it. */
  async function stopSharing({ accountKey, household }: Joint) {
    const em = db.em();
    const actor = { appuserKey: household.appuser.appuserKey, householdRole: HouseholdRole.OWNER, tenantKey: household.tenant.tenantKey };
    setTenantContext(em, actor);
    await setAccountShares(em, accountKey, actor, { isPrivate: true, shares: [] });
    const account = await stored(accountKey);
    expect([account.bankConnectionKey ?? null, account.enableBankingConnectionKey ?? null]).toEqual([null, null]);
  }

  const type = ({ accountKey, household }: Joint, amount: number, date: Date) => transactionCreationService.createTransaction({
    accountId: accountKey, appuserKey: household.appuser.appuserKey, description: 'Typed', enteredByHand: true, settlementAmount: amount, settlementCurrencyId: household.currency.currencyKey,
    transactionDate: date, transactionMerchantName: 'Typed', transactionTypeId: household.types.cardPayment.transactionTypeKey,
  });

  /** Imports one row, as a statement's commit settles it. */
  const importRow = ({ accountKey, household }: Joint, amount: number, date: Date) => db.em().transactional(async (em) => {
    const account = await em.findOneOrFail(Account, { accountKey }, { filters: false, populate: ['accountOwnerAppuserKey', 'currencyKey'] });
    const existing = await em.find(Transaction, { accountKey: account, deletedAt: null, transactionStatusKey: { name: 'BOOKED' } }, { filters: false });
    const row = await addTransaction(em, household, { account, amount, date, status: 'BOOKED' });
    await settleStatementImport(em, account, existing, [await em.findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false })]);
  });

  /** Recalculate leaves the account at `balance` and every row where it was, and the opening balance plus the rows is that balance. */
  async function expectSettledAt({ accountKey, household }: Joint, balance: null | number) {
    expect(await balanceOf(accountKey)).toBe(balance);
    expect(await recalculateAccount(db.em(), accountKey)).toMatchObject({ balanceAfter: balance, balanceBefore: balance, rowsChanged: 0 });
    expect(await balanceOf(accountKey)).toBe(balance);
    if (balance !== null) expect(await balanceChainBreaks(db.em(), household.tenant.tenantKey)).toEqual([]);
  }

  it('keeps its balance, and moves by a payment typed afterwards, before and after Recalculate', async () => {
    const joint = await jointAccount({ rows: [paid('A', 10, '50.00')] });
    expect(await stored(joint.accountKey)).toMatchObject({ balance: 1000, openingBalance: 1000 });

    await stopSharing(joint);

    expect(await stored(joint.accountKey)).toMatchObject({ balance: 1000, openingBalance: 1050 });
    await expectSettledAt(joint, 1000);
    await type(joint, -20, new Date());
    await expectSettledAt(joint, 980);
    // Before everything the bank sent.
    await type(joint, -5, noonDaysAgo(40));
    await expectSettledAt(joint, 975);
  });

  it('moves by a payment imported afterwards, and not by one older than its history', async () => {
    const joint = await jointAccount({ rows: [paid('A', 10, '50.00')] });
    await stopSharing(joint);

    await importRow(joint, -20, noonDaysAgo(1));
    expect(await balanceOf(joint.accountKey)).toBe(980);
    await expectSettledAt(joint, 980);
    // As on any manual account: the balance it holds already counts it.
    await importRow(joint, -7, noonDaysAgo(40));
    await expectSettledAt(joint, 980);
  });

  describe('keeps its balance whatever it holds', () => {
    it.each<[string, { balance?: null | string; prepare?: (joint: Joint) => Promise<unknown>; rows?: unknown[]; type?: string }, null | number, null | number]>([
      ['no rows, once the balance has moved', { prepare: (joint) => db.em().nativeUpdate(Account, { accountKey: joint.accountKey }, { appuserCurrencyBalance: 700, balance: 700 }, { filters: false }) }, 700, 700],
      ['pending and expired rows', {
        prepare: async (joint) => addTransaction(db.em(), joint.household, { account: await stored(joint.accountKey), amount: -300, date: noonDaysAgo(20), status: 'EXPIRED' }),
        rows: [paid('A', 10, '50.00'), paid('P', 1, '200.00', { status: 'PDNG' })],
      }, 1000, 1050],
      ['a deleted row', {
        prepare: async (joint) => {
          await type(joint, -30, noonDaysAgo(5));
          const em = db.em();
          const typed = await em.find(Transaction, { accountKey: { accountKey: joint.accountKey }, settlementAmount: -30 }, { filters: false, populate: ['accountKey'] });
          await deleteTransactions(em, { appuserKey: joint.household.appuser.appuserKey, tenantKey: joint.household.tenant.tenantKey }, typed);
          expect(await db.em().count(Transaction, { accountKey: { accountKey: joint.accountKey }, deletedAt: { $ne: null } }, { filters: false })).toBe(1);
        },
        rows: [paid('A', 10, '50.00')],
      }, 1000, 1050],
      ['a hidden row', { prepare: (joint) => db.em().nativeUpdate(Transaction, { accountKey: { accountKey: joint.accountKey } }, { hidden: true }, { filters: false }), rows: [paid('A', 10, '50.00')] }, 1000, 1050],
      ['a row in another currency with no rate', { rows: [paid('A', 10, '50.00'), paid('U', 8, '80.00', { currency: 'USD' })] }, 1000, 1050],
      ['a credit card\'s purchases', { balance: '-240.10', rows: [paid('A', 10, '200.05'), paid('B', 4, '40.05')], type: 'CARD' }, -240.1, 0],
      // The last sync stored the bank's new balance and then failed on the transactions.
      ['rows that do not end on its balance', { prepare: (joint) => db.em().nativeUpdate(Account, { accountKey: joint.accountKey }, { appuserCurrencyBalance: 900, balance: 900 }, { filters: false }), rows: [paid('A', 10, '50.00')] }, 900, 950],
      ['no balance, which the bank never gave', { balance: null, rows: [paid('A', 10, '50.00')] }, null, null],
      ['neither a balance nor rows', { balance: null }, null, null],
    ])('%s', async (_case, { balance, prepare, rows, type: accountType }, expected, opening) => {
      await currencyFor(db.em(), 'USD');
      const joint = await jointAccount({ balance, rows, type: accountType });
      await prepare?.(joint);

      await stopSharing(joint);

      expect((await stored(joint.accountKey)).openingBalance ?? null).toBe(opening);
      expect(await db.em().count(Transaction, { accountKey: { accountKey: joint.accountKey } }, { filters: false })).toBeGreaterThanOrEqual(rows?.length ?? 0);
      await expect(recalculateAccount(db.em(), joint.accountKey)).resolves.toMatchObject({ balanceAfter: expected, balanceBefore: expected, rowsChanged: 0 });
      expect(await balanceOf(joint.accountKey)).toBe(expected);
      // With no balance known, the payment is the first thing to give it one, as on a manual account.
      const then = Number(((expected ?? 0) - 20).toFixed(2));
      await type(joint, -20, new Date());
      expect(await balanceOf(joint.accountKey)).toBe(then);
      await expect(recalculateAccount(db.em(), joint.accountKey)).resolves.toMatchObject({ balanceAfter: then, balanceBefore: then });
      expect(await balanceOf(joint.accountKey)).toBe(then);
    });
  });

  it('reads its rows when the household owner hides it from themselves', async () => {
    const joint = await jointAccount({ accountOf: 'partner', rows: [paid('A', 10, '50.00')] });

    await stopSharing(joint);

    expect((await stored(joint.accountKey)).openingBalance).toBe(1050);
    await expectSettledAt(joint, 1000);
  });

  it('opens on its rows, not on a figure stated before it was linked', async () => {
    const joint = await jointAccount({ rows: [paid('A', 10, '50.00')] });
    await db.em().nativeUpdate(Account, { accountKey: joint.accountKey }, { openingBalance: 300, openingBalanceStatedAt: noonDaysAgo(60) }, { filters: false });

    await stopSharing(joint);

    const account = await stored(joint.accountKey);
    expect([account.openingBalance, account.openingBalanceStatedAt ?? null]).toEqual([1050, null]);
    await expectSettledAt(joint, 1000);
  });

  it('keeps its balance when a sync that had already read it stores its last rows', async () => {
    const joint = await jointAccount({ rows: [paid('A', 10, '50.00')] });
    bank.rows = [paid('A', 10, '50.00'), paid('LATE', 2, '30.00')];
    // The account loses the connection while the bank is being asked.
    bank.onFetch = async () => { bank.onFetch = undefined; await stopSharing(joint); };

    await accountInitialSyncTransactionService.syncTransactionsForRequisition({ connection: refOf(joint.household, joint.theirs), fetchWindowDays: 90 }, { em: db.em(), provider });

    const rows = await db.em().find(Transaction, { accountKey: { accountKey: joint.accountKey } }, { filters: false, orderBy: { transactionDate: 'asc' } });
    expect(rows.map((row) => row.settlementAmount)).toEqual([-50, -30]);
    await expectSettledAt(joint, 1000);
    await type(joint, -20, new Date());
    await expectSettledAt(joint, 980);
  });

  it.runIf(process.env['TEST_POSTGRES_URL'])('waits for whoever holds the account, and counts what they wrote', async () => {
    const joint = await jointAccount({ rows: [paid('A', 10, '50.00')] });
    let released: Promise<unknown> | undefined;

    await db.em().transactional(async (em) => {
      await lockAccounts(em, joint.household.tenant.tenantKey, [joint.accountKey]);
      released = stopSharing(joint);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const account = await em.findOneOrFail(Account, { accountKey: joint.accountKey }, { filters: false });
      await addTransaction(em, joint.household, { account, amount: -100, appuserCurrencyBalance: 900, date: noonDaysAgo(1), status: 'BOOKED' });
      Object.assign(account, { appuserCurrencyBalance: 900, balance: 900 });
      await em.flush();
    });
    await released;

    expect((await stored(joint.accountKey)).openingBalance).toBe(1050);
    await expectSettledAt(joint, 900);
  });

  it('changes nothing on an account that goes back to its owner\'s ended connection', async () => {
    const joint = await jointAccount({ ownerKeeps: true, rows: [paid('A', 10, '50.00')] });
    const before = await stored(joint.accountKey);

    await setAccountShares(db.em(), joint.accountKey, { appuserKey: joint.household.appuser.appuserKey, tenantKey: joint.household.tenant.tenantKey }, { isPrivate: true, shares: [] });

    const after = await stored(joint.accountKey);
    expect(after.enableBankingConnectionKey).toBeTruthy();
    expect(after).toMatchObject({ balance: 1000, openingBalance: 1000, openingBalanceDate: before.openingBalanceDate });
    await expect(recalculateAccount(db.em(), joint.accountKey)).resolves.toMatchObject({ balanceAfter: 1000, rowsChanged: 0 });
  });

  it('follows the bank again once its owner links it', async () => {
    const joint = await jointAccount({ rows: [paid('A', 10, '50.00')] });
    await stopSharing(joint);
    await type(joint, -20, noonDaysAgo(3));

    Object.assign(bank, { balance: '940.00', rows: [paid('A', 10, '50.00'), paid('B', 1, '60.00')] });
    await sync(joint.household, await link(joint.household, joint.household.appuser, 'uid-owner-2'));

    const rowBalances = async () => (await db.em().find(Transaction, { accountKey: { accountKey: joint.accountKey } }, { filters: false, orderBy: { transactionDate: 'asc' } })).map((row) => row.balance);
    expect(await stored(joint.accountKey)).toMatchObject({ balance: 940 });
    expect(await rowBalances()).toEqual([1020, 1000, 940]);
    await expect(recalculateAccount(db.em(), joint.accountKey)).resolves.toMatchObject({ balanceAfter: 940, rowsChanged: 0 });
    // A payment typed on a linked account moves the balances before it, not the bank's.
    await type(joint, -10, new Date());
    expect(await balanceOf(joint.accountKey)).toBe(940);
    expect(await rowBalances()).toEqual([1030, 1010, 950, 940]);
  });
});
