import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/enable-banking/enable-banking-revocation', () => ({ revokeDeletedEnableBankingSession: vi.fn().mockResolvedValue('revoked') }));

import { addAccount, addPartner, addShare, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { AccountBalanceCheck } from '@entity/AccountBalanceCheck';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { AccountStandbyConnection } from '@entity/AccountStandbyConnection';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { BankWait, FxStatus, Transaction } from '@entity/Transaction';
import { TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionOCRImport, TransactionOCRImportStatus } from '@entity/TransactionOCRImport';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import bankingRoutes from '@route/banking';
import householdRoutes from '@route/household';
import { backfillAccountOpeningBalances } from '@service/account/account-opening-balance.service';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { setAccountShares } from '@service/account/account-share.service';
import { forecastBalances } from '@service/account/balance-forecast.service';
import { getBalanceSeries } from '@service/account/balance-series.service';
import { promoteStandbyConnections } from '@service/enable-banking/account-standby.service';
import { createInitialEnableBankingAccounts } from '@service/enable-banking/enable-banking-initial-accounts.service';
import { NetWorthService } from '@service/net-worth/net-worth.service';

import { chainAccountAmount } from '../balance-chain.service';
import { accountsConnectedToBank } from '../bank-wait.service';
import { keepBothTransactions, matchWithBankTransaction } from '../transaction-match.service';

import { bankRow, day, type MatchWorld, matchWorld } from './match-world';

const db = useTestDatabase();
useRequestContextEm(db);
const http = tenantHttp('/v1/account', accountRoutes);
const banking = tenantHttp('/v1/banking', bankingRoutes);
const households = tenantHttp('/v1/household', householdRoutes);

interface Expected { appuserCurrencyBalance: null | number; balance: number; entries: { amount: number; transactionKey: number }[] }
interface Row { balance: null | number; bankWait: null | string; bankWaitAnswerable: boolean; transactionKey: number }

const accountOf = async (world: MatchWorld, viewer: Appuser = world.household.appuser, accountKey = world.account.accountKey) => {
  const response = await http.as(viewer).get(`/v1/account/${accountKey}`);
  expect(response.status).toBe(200);
  return response.body.account as Record<string, unknown> & { balance: number; expectedBalance: Expected | null };
};
const expectedOf = async (world: MatchWorld) => (await accountOf(world)).expectedBalance;
/** The expected balance and the keys of the entries it counts, or null. */
const counted = async (world: MatchWorld) => { const expected = await expectedOf(world); return expected && [expected.balance, ...expected.entries.map((entry) => entry.transactionKey)]; };
const stateOf = async (world: MatchWorld, transactionKey: number, viewer: Appuser = world.household.appuser) => {
  const response = await http.as(viewer).get(`/v1/account/${world.account.accountKey}/transaction?limit=100`);
  const row = (response.body.transactions as Row[]).find((candidate) => candidate.transactionKey === transactionKey);
  return row && [row.bankWait, row.bankWaitAnswerable, row.balance];
};
const answer = (world: MatchWorld, transactionKey: number, included: boolean, viewer: Appuser = world.household.appuser) =>
  http.as(viewer).put(`/v1/account/transaction/${transactionKey}/bank-balance`).send({ included });
const keyOf = async (world: MatchWorld, id: string) => { const row = await world.byBankId(id); if (!row) throw new Error(`${id} is not stored`); return row.transactionKey; };
const refund = { type: 'DEPOSIT' };
const isoDay = (offset: number) => day(offset).toISOString().slice(0, 10);
const edit = async (world: MatchWorld, transactionKey: number, body: object) => { expect((await http.as(world.household.appuser).patch(`/v1/account/transaction/${transactionKey}`).send(body)).status).toBe(200); };
const hide = async (world: MatchWorld, transactionKey: number, hidden: boolean) => { expect((await http.as(world.household.appuser).patch('/v1/account/transaction').send({ hidden, transactionIds: [transactionKey] })).status).toBe(200); };
const remove = async (world: MatchWorld, transactionKey: number) => { expect((await http.as(world.household.appuser).delete(`/v1/account/transaction/${transactionKey}`)).status).toBe(204); };

/** What the account's opening is, worked out from the rows with a running balance; proves on the way that they add up to the bank's balance. */
async function openingOf(world: MatchWorld): Promise<null | number> {
  const live = await db.em().find(Transaction, { accountKey: world.account, deletedAt: null, transactionStatusKey: { name: 'BOOKED' } }, { filters: false, orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' }, populate: ['accountKey', 'settlementCurrencyKey', 'transactionStatusKey'] });
  const rows = live.filter((row) => row.bankWait !== BankWait.UNANSWERED);
  for (const row of live) if (row.bankWait === BankWait.UNANSWERED) expect([row.balance ?? null, row.appuserCurrencyBalance ?? null]).toEqual([null, null]);
  const [oldest] = rows;
  if (!oldest) return null;
  const opening = (oldest.balance ?? Number.NaN) - (chainAccountAmount(oldest) ?? 0);
  let balance = opening;
  for (const row of rows) {
    balance += chainAccountAmount(row) ?? 0;
    expect(row.balance).toBeCloseTo(balance, 4);
  }
  expect(await world.balance()).toBeCloseTo(balance, 4);
  return Number(opening.toFixed(4));
}

/** A bank-connected account with a payment the bank sent, twenty days ago: it opened with 1100. */
async function worldWithHistory() {
  const world = await matchWorld(db);
  // The net worth history counts an account from the day it was added.
  await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { createdAt: day(-120) }, { filters: false });
  await world.sync([bankRow('rent', -100, -20, 'Rent')]);
  expect(await openingOf(world)).toBe(1100);
  return world;
}

const disconnect = async (world: MatchWorld) => {
  const account = await db.em().findOneOrFail(Account, { accountKey: world.account.accountKey }, { filters: false });
  const key = account.enableBankingConnectionKey?.enableBankingConnectionKey;
  expect((await banking.as(world.household.appuser).delete(`/v1/banking/requisition/${key}`)).status).toBe(200);
};
/** Another live connection of `owner`, as a completed link leaves it. */
async function newConnection(world: MatchWorld, owner: Appuser = world.household.appuser) {
  const em = db.em().fork();
  const current = await em.findOneOrFail(EnableBankingConnection, { tenantKey: world.household.tenant }, { filters: false, populate: ['enableBankingCredentialKey'] });
  const session = `s-${Math.random()}`;
  const bankConnection = em.create(BankConnection, { appuserKey: owner, externalId: session, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: world.household.tenant }, { partial: true });
  const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 1e9), appuserKey: owner, aspspCountry: 'PT', aspspName: 'Bank', bankConnectionKey: bankConnection, enableBankingCredentialKey: current.enableBankingCredentialKey, sessionId: session, state: session, status: EnableBankingConnectionStatus.LINKED, tenantKey: world.household.tenant }, { partial: true });
  await em.flush();
  return connection;
}
const linkTo = (world: MatchWorld, connection: EnableBankingConnection) => db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { bankConnectionKey: connection.bankConnectionKey, enableBankingConnectionKey: connection }, { filters: false });
/** The bank's new balance and transactions, stored in the order a sync does. */
const syncWithBalance = async (world: MatchWorld, balance: number, rows: ReturnType<typeof bankRow>[]) => {
  await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { appuserCurrencyBalance: balance, balance }, { filters: false });
  await world.sync(rows);
};

describe('the expected balance', () => {
  it('is the bank\'s balance and the entries the bank has not sent yet, which have no running balance', async () => {
    const world = await worldWithHistory();
    expect(await expectedOf(world)).toBeNull();

    const coffee = await world.enter(-20, -2, { description: 'Coffee beans' });
    const gift = await world.enter(50, -1, refund);

    expect(await accountOf(world)).toMatchObject({
      appuserCurrencyBalance: 1000,
      balance: 1000,
      expectedBalance: {
        appuserCurrencyBalance: 1030,
        balance: 1030,
        entries: [{ amount: 50, transactionDate: day(-1).toISOString(), transactionKey: gift }, { amount: -20, description: 'Coffee beans', merchantName: 'Continente', transactionDate: day(-2).toISOString(), transactionKey: coffee }],
      },
    });
    const list = await http.as(world.household.appuser).get('/v1/account');
    expect(list.body.accounts.find((account: { accountKey: number }) => account.accountKey === world.account.accountKey).expectedBalance.balance).toBe(1030);
    expect(await stateOf(world, coffee)).toEqual(['waiting', true, null]);
    // The payment twenty days ago still says what the account held then.
    expect(await openingOf(world)).toBe(1100);
  });

  it('is absent when what waits adds up to nothing', async () => {
    const world = await worldWithHistory();
    await world.enter(-20, -2);
    await world.enter(20, -1, refund);
    expect(await expectedOf(world)).toBeNull();
  });

  it('adds up on a card whose debt the bank sends as a negative balance', async () => {
    const world = await matchWorld(db);
    await syncWithBalance(world, -300, [bankRow('shop', -300, -20)]);
    await world.enter(-20, -1);
    expect(await counted(world)).toMatchObject([-320, expect.any(Number)]);
    await world.enter(100, 0, refund);
    expect((await expectedOf(world))?.balance).toBe(-220);
    expect(await openingOf(world)).toBe(0);
  });

  it('counts an entry for seven days from its date, and no longer marks it as waiting then', async () => {
    const world = await worldWithHistory();
    const last = await world.enter(-20, -6);
    const past = await world.enter(-30, -7);
    expect(await counted(world)).toEqual([980, last]);
    expect(await stateOf(world, last)).toEqual(['waiting', true, null]);
    expect(await stateOf(world, past)).toEqual(['not_sent', true, null]);
    expect(await openingOf(world)).toBe(1100);

    // The same calendar decides on both, and it is the viewer's.
    const tomorrow = new Date(Date.now() + 86_400_000);
    vi.useFakeTimers({ now: tomorrow, toFake: ['Date'] });
    try {
      expect(await counted(world)).toBeNull();
      expect(await stateOf(world, last)).toEqual(['not_sent', true, null]);
    } finally { vi.useRealTimers(); }
  });

  it('counts an entry dated in the future from that day on', async () => {
    const world = await worldWithHistory();
    const later = await world.enter(-20, 3);
    expect(await expectedOf(world)).toBeNull();
    expect(await stateOf(world, later)).toEqual(['upcoming', true, null]);
    vi.useFakeTimers({ now: new Date(Date.now() + 3 * 86_400_000), toFake: ['Date'] });
    try { expect(await counted(world)).toEqual([980, later]); } finally { vi.useRealTimers(); }
  });

  it('does not count a hidden entry until it is shown again', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -2);
    await hide(world, entered, true);
    expect(await expectedOf(world)).toBeNull();
    await hide(world, entered, false);
    expect(await counted(world)).toEqual([980, entered]);
    expect(await openingOf(world)).toBe(1100);
  });

  it('counts an entry in another currency converted, and leaves out one with no rate', async () => {
    const world = await worldWithHistory();
    const usd = await currencyFor(db.em(), 'USD');
    const converted = await world.enter(-20, -2);
    const waitsForRate = await world.enter(-7, -1);
    await db.em().nativeUpdate(Transaction, { transactionKey: converted }, { appuserSettlementAmount: -18.5, fxStatus: FxStatus.EXACT, settlementCurrencyKey: usd }, { filters: false });
    await db.em().nativeUpdate(Transaction, { transactionKey: waitsForRate }, { appuserSettlementAmount: null, fxStatus: FxStatus.MISSING, settlementCurrencyKey: usd }, { filters: false });

    expect(await expectedOf(world)).toMatchObject({ appuserCurrencyBalance: 981.5, balance: 981.5, entries: [{ amount: -18.5, transactionKey: converted }] });
  });

  it('says the owner\'s currency beside the account\'s, and nothing of it without a rate', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -2);
    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { appuserCurrencyBalance: 900 }, { filters: false });
    await db.em().nativeUpdate(Transaction, { transactionKey: entered }, { appuserSettlementAmount: -18 }, { filters: false });
    expect(await expectedOf(world)).toMatchObject({ appuserCurrencyBalance: 882, balance: 980 });
    await db.em().nativeUpdate(Transaction, { transactionKey: entered }, { appuserSettlementAmount: null, fxStatus: FxStatus.MISSING }, { filters: false });
    expect(await expectedOf(world)).toMatchObject({ appuserCurrencyBalance: null, balance: 980 });
  });
});

describe('what waits for the bank', () => {
  it('is no entry on an account with no bank, and none from before the account had one', async () => {
    const world = await matchWorld(db);
    const manual = await addAccount(db.em(), world.household, { appuserCurrencyBalance: 500, balance: 500, name: 'Cash' });
    const before = await world.enter(-20, -2, { accountId: manual.accountKey });
    expect(await db.em().findOneOrFail(Transaction, { transactionKey: before }, { filters: false })).toMatchObject({ balance: 480, bankWait: null });

    const connection = await newConnection(world);
    await db.em().nativeUpdate(Account, { accountKey: manual.accountKey }, { enableBankingConnectionKey: connection }, { filters: false });
    expect((await accountOf(world, world.household.appuser, manual.accountKey)).expectedBalance).toBeNull();
    expect(await db.em().findOneOrFail(Transaction, { transactionKey: before }, { filters: false })).toMatchObject({ balance: 480, bankWait: null });
  });

  it('is nothing imported from a file or sent by the bank', async () => {
    const world = await worldWithHistory();
    const imported = await world.enter(-20, -2, { enteredByHand: false });
    expect(await stateOf(world, imported)).toEqual([null, false, 1000]);
    expect(await stateOf(world, await keyOf(world, 'rent'))).toEqual([null, false, 1020]);
    expect(await expectedOf(world)).toBeNull();
  });

  it('is an entry read from a receipt too', async () => {
    const world = await worldWithHistory();
    const { appuser, currency, tenant } = world.household;
    const em = db.em().fork();
    const receipt = em.create(TransactionOCRImport, { appuserKey: appuser, fileUrl: 'receipt.jpg', status: TransactionOCRImportStatus.STARTED, tenantKey: tenant, tokensSpent: 0 }, { partial: true });
    await em.flush();
    const payment = await em.findOneOrFail(TransactionType, { name: 'PAYMENT' });
    const response = await http.as(appuser).put(`/v1/account/transaction/ocr/${receipt.transactionOCRImportKey}/confirm`)
      .send({ accountId: world.account.accountKey, settlementAmount: '12.5', settlementCurrencyId: currency.currencyKey, transactionDate: day(-1).toISOString(), transactionMerchantName: 'Cafe', transactionTypeId: payment.transactionTypeKey });
    expect(response.status).toBe(201);
    expect(await expectedOf(world)).toMatchObject({ balance: 987.5, entries: [{ amount: -12.5, merchantName: 'Cafe' }] });
  });

  it('is an entry on an account whose access expired, but not on one only GoCardless served', async () => {
    const world = await worldWithHistory();
    await db.em().nativeUpdate(EnableBankingConnection, { tenantKey: world.household.tenant }, { accessValidUntil: day(-1), status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });
    await world.enter(-20, -2);
    expect((await expectedOf(world))?.balance).toBe(980);

    const em = db.em().fork();
    const { appuser, tenant } = world.household;
    const requisition = em.create(NordigenRequisition, { appuserKey: appuser, internalReference: `ref-${tenant.tenantKey}`, requisitionId: `req-${tenant.tenantKey}`, status: NordigenRequisitionStatus.LN, tenantKey: tenant }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Account, { accountKey: world.account.accountKey }, { enableBankingConnectionKey: null, nordigenRequisitionKey: requisition }, { filters: false });
    const legacy = await world.enter(-30, -2);
    expect((await stateOf(world, legacy))?.[0]).toBeNull();
  });

  it('takes an entry\'s new date and amount without moving a balance', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -2);

    await edit(world, entered, { updatedAmount: -15 });
    expect(await counted(world)).toEqual([985, entered]);
    expect(await openingOf(world)).toBe(1100);

    await edit(world, entered, { transactionDate: isoDay(-30) });
    expect(await expectedOf(world)).toBeNull();
    expect((await stateOf(world, entered))?.[0]).toBe('not_sent');
    expect(await openingOf(world)).toBe(1100);

    await edit(world, entered, { transactionDate: isoDay(-1) });
    expect(await counted(world)).toEqual([985, entered]);
    expect(await openingOf(world)).toBe(1100);
  });

  it('stops with the entry when it is deleted', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -2);
    await remove(world, entered);
    expect(await expectedOf(world)).toBeNull();
    expect(await openingOf(world)).toBe(1100);
  });

  it('stops when the entry is matched, however late, and goes on when both are kept', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -8);
    const kept = await world.enter(-20, -2);
    await syncWithBalance(world, 980, [bankRow('rent', -100, -20, 'Rent'), bankRow('b', -20, -7)]);
    await keepBothTransactions(db.em(), world.actor, kept, await keyOf(world, 'b'));
    expect(await counted(world)).toEqual([960, kept]);
    expect((await stateOf(world, entered))?.[0]).toBe('not_sent');

    await matchWithBankTransaction(db.em(), world.actor, entered, await keyOf(world, 'b'));

    expect(await stateOf(world, entered)).toEqual([null, false, 980]);
    expect(await counted(world)).toEqual([960, kept]);
    expect(await openingOf(world)).toBe(1100);
  });
});

describe('saying that the bank\'s balance already has an entry', () => {
  it('puts it in the running balances, once however often it is said, and can be taken back', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -2);
    for (let times = 0; times < 2; times += 1) {
      const response = await answer(world, entered, true);
      expect([response.status, response.body]).toEqual([200, { transactionKey: entered }]);
      expect(await stateOf(world, entered)).toEqual(['in_balance', true, 1000]);
      expect(await expectedOf(world)).toBeNull();
      // The bank's balance stays, so it is what came before the entry that is now 20 higher.
      expect(await openingOf(world)).toBe(1120);
    }
    expect(await db.em().count(TransactionAuditLog, { source: 'bank-wait', transactionKey: { transactionKey: entered } }, { filters: false })).toBe(1);

    for (let times = 0; times < 2; times += 1) {
      expect((await answer(world, entered, false)).status).toBe(200);
      expect(await stateOf(world, entered)).toEqual(['waiting', true, null]);
      expect(await counted(world)).toEqual([980, entered]);
      expect(await openingOf(world)).toBe(1100);
    }
  });

  it('answers for an entry the bank did not send in time', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -15);
    expect((await answer(world, entered, true)).status).toBe(200);
    expect(await stateOf(world, entered)).toEqual(['in_balance', true, 1000]);
    expect(await openingOf(world)).toBe(1120);
    // It can still be matched, and then it counts once.
    await syncWithBalance(world, 1000, [bankRow('rent', -100, -20, 'Rent'), bankRow('b', -20, -14)]);
    await matchWithBankTransaction(db.em(), world.actor, entered, await keyOf(world, 'b'));
    expect((await stateOf(world, entered))?.slice(0, 2)).toEqual([null, false]);
    expect(await openingOf(world)).toBe(1120);
  });

  it('keeps the bank\'s balance when the entry\'s amount changes, and the earlier balances take the difference', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -2);
    const waiting = await world.enter(-30, -1);
    await answer(world, entered, true);
    expect(await openingOf(world)).toBe(1120);

    await edit(world, entered, { updatedAmount: -15 });
    expect(await world.balance()).toBe(1000);
    expect(await openingOf(world)).toBe(1115);
    expect(await stateOf(world, entered)).toEqual(['in_balance', true, 1000]);
    expect(await counted(world)).toEqual([970, waiting]);
    // With its date in one request too.
    await edit(world, entered, { transactionDate: isoDay(-30), updatedAmount: -10 });
    expect(await world.balance()).toBe(1000);
    expect(await openingOf(world)).toBe(1110);
  });

  it('is refused for a transaction that never waits', async () => {
    const world = await worldWithHistory();
    const imported = await world.enter(-20, -2, { enteredByHand: false });
    for (const key of [imported, await keyOf(world, 'rent')]) {
      for (const included of [true, false]) {
        const response = await answer(world, key, included);
        expect([response.status, response.body.code]).toEqual([409, 'transaction_not_waiting']);
      }
    }
    expect((await answer(world, 0, true)).status).toBe(400);
  });

  it('takes a member who can change the account, of its own household', async () => {
    const world = await worldWithHistory();
    const entered = await world.enter(-20, -2);
    const { household } = world;
    const partner = await addPartner(db.em(), household);
    const reader = await addPartner(db.em(), household, { role: HouseholdRole.VIEWER });
    const stranger = (await seedHousehold(db.em())).appuser;
    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { isPrivate: true }, { filters: false });
    const account = await db.em().findOneOrFail(Account, { accountKey: world.account.accountKey }, { filters: false });

    // Not theirs to see.
    for (const member of [partner, stranger]) expect((await answer(world, entered, true, member)).status).toBe(404);
    await addShare(db.em(), household, account, partner, 'read');
    await addShare(db.em(), household, account, reader, 'write');
    expect(await stateOf(world, entered, partner)).toEqual(['waiting', false, null]);
    expect((await accountOf(world, partner)).expectedBalance?.balance).toBe(980);
    for (const member of [partner, reader]) expect((await answer(world, entered, true, member)).status).toBe(403);
    expect((await stateOf(world, entered, reader))?.[1]).toBe(false);
    expect(await stateOf(world, entered)).toEqual(['waiting', true, null]);
  });
});

describe('every other figure', () => {
  /** What the app says of the household's money, apart from the expected balance and the entries themselves. */
  async function figures(world: MatchWorld) {
    const { household } = world;
    const scope = { tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey };
    const list = await http.as(household.appuser).get('/v1/account');
    const netWorth = new NetWorthService();
    const { expectedBalance: _expected, updatedAt: _updated, ...account } = await accountOf(world);
    return JSON.parse(JSON.stringify({
      account,
      chart: await getBalanceSeries(db.em(), { ...scope, fromDate: day(-25), scope: 'all-accounts' }),
      forecast: await forecastBalances(db.em(), { ...scope, days: 30 }),
      history: await netWorth.getNetWorthHistory(household.appuser, { months: 3 }),
      netWorth: await netWorth.getNetWorth(household.appuser),
      totals: { ...list.body, accounts: undefined },
    }));
  }

  it('stays the bank\'s with entries waiting: net worth, Home, the chart, the forecast and the available balance', async () => {
    const world = await worldWithHistory();
    await world.sync([bankRow('rent', -100, -20, 'Rent')], [bankRow('hold', -40, -1, 'Hotel')]);
    const before = await figures(world);
    await world.enter(-20, -2);
    await world.enter(-30, -12);
    await world.enter(-35, -65);
    await world.enter(-15, 4);
    expect((await expectedOf(world))?.balance).toBe(980);
    expect(await figures(world)).toEqual(before);
  });

  it('leaves the net worth of an evening, west of UTC, without an entry dated the next day', async () => {
    // At midday, New York has the same date. In the first hours of a month it is still the last day of
    // the one before there, whose point is then today's and shows the live balance.
    const now = new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`);
    vi.useFakeTimers({ now, toFake: ['Date'] });
    try {
      const world = await worldWithHistory();
      const { household } = world;
      const firstOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      // Eight in the evening in New York, on the last day of the month before.
      const evening = new Date(firstOfMonth.getTime() + 3_600_000);
      await addTransaction(db.em(), household, { account: await db.em().findOneOrFail(Account, { accountKey: world.account.accountKey }, { filters: false }), amount: -10, appuserCurrencyBalance: 640, date: evening, status: 'BOOKED' });
      const lastMonth = async () => (await new NetWorthService().getNetWorthHistory(household.appuser, { months: 2, timeZone: 'America/New_York' })).points
        .find((point) => point.date === new Date(firstOfMonth.getTime() - 86_400_000).toISOString().slice(0, 10))?.accountsTotal;
      expect(await lastMonth()).toBe(640);
      await world.enter(-30, 0, { transactionDate: firstOfMonth });
      expect(await lastMonth()).toBe(640);
    } finally { vi.useRealTimers(); }
  });

  it('works out a missing opening balance without them', async () => {
    const world = await worldWithHistory();
    await world.enter(-35, -65);
    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { openingBalance: null }, { filters: false });
    await backfillAccountOpeningBalances(db.em());
    expect((await db.em().findOneOrFail(Account, { accountKey: world.account.accountKey }, { filters: false })).openingBalance).toBe(1100);
  });

  it('gives an imported row its balance from the row before it that has one', async () => {
    const world = await worldWithHistory();
    await world.enter(-35, -10);
    const imported = await world.enter(-5, -9, { enteredByHand: false });
    expect((await stateOf(world, imported))?.[2]).toBe(1000);
    expect(await openingOf(world)).toBe(1105);
  });

  it('checks the bank\'s balance against its transactions as if nothing waited', async () => {
    const checks = async (entries: boolean) => {
      const world = await worldWithHistory();
      if (entries) for (const offset of [-15, -2]) await world.enter(-20, offset);
      await syncWithBalance(world, 950, [bankRow('rent', -100, -20, 'Rent'), bankRow('b', -20, -2)]);
      const rows = await db.em().find(AccountBalanceCheck, { accountKey: world.account }, { filters: false, orderBy: { accountBalanceCheckKey: 'asc' } });
      return rows.map(({ balance, countedFrom, openingBalance, unexplained }) => ({ balance, countedFrom, openingBalance, unexplained }));
    };
    const without = await checks(false);
    expect(without.at(-1)?.unexplained).toBe(-30);
    expect(await checks(true)).toEqual(without);
  });
});

describe('an account the bank has sent nothing for but its balance', () => {
  it('still shows that balance in its list beside an entry that waits, and what it opened with once one is in it', async () => {
    const world = await matchWorld(db);
    const list = async () => {
      const response = await http.as(world.household.appuser).get(`/v1/account/${world.account.accountKey}/transaction?limit=100`);
      return (response.body.transactions as (Row & { description: string })[]).map((row) => [row.description, row.balance]);
    };
    expect(await list()).toEqual([['Initial balance', 1000]]);
    const entered = await world.enter(-20, -2, { description: 'Coffee' });
    expect((await list()).sort()).toEqual([['Coffee', null], ['Initial balance', 1000]]);
    await answer(world, entered, true);
    expect(await list()).toEqual([['Coffee', 1000], ['Initial balance', 1020]]);
  });
});

describe('an account with a history moved from another bank service', () => {
  it('keeps the balances recorded then, whatever entries join and leave the later ones', async () => {
    const world = await worldWithHistory();
    const { account, household } = world;
    // Recorded by the earlier service, and no sum of the rows after it.
    const old = await addTransaction(db.em(), household, { account: await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false }), amount: -10, appuserCurrencyBalance: 777, date: day(-90), status: 'BOOKED' });
    await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { legacyBankHistoryThrough: isoDay(-60) }, { filters: false });
    const entered = await world.enter(-20, -2);
    const balances = async () => [(await world.row(old.transactionKey)).balance, (await world.row(await keyOf(world, 'rent'))).balance, (await world.row(entered)).balance ?? null, await world.balance()];
    const before = await balances();
    expect(before).toEqual([777, 1000, null, 1000]);
    await answer(world, entered, true);
    expect((await balances())[0]).toBe(777);
    expect((await balances()).slice(2)).toEqual([1000, 1000]);
    await answer(world, entered, false);
    expect((await balances())[0]).toBe(777);
    expect((await balances())[2]).toBeNull();
  });
});

describe('when the account\'s bank connection is removed', () => {
  /** Entries in every state, and the opening they leave: 20 and 30 unanswered, 40 said to be in the balance. */
  async function worldWithEntries() {
    const world = await worldWithHistory();
    const waiting = await world.enter(-20, -2);
    const notSent = await world.enter(-30, -12);
    const inBalance = await world.enter(-40, -3);
    await answer(world, inBalance, true);
    expect(await openingOf(world)).toBe(1140);
    return { ...world, inBalance, notSent, waiting };
  }
  type Entries = Awaited<ReturnType<typeof worldWithEntries>>;

  async function expectNothingWaits(world: Entries) {
    expect(await expectedOf(world)).toBeNull();
    expect((await stateOf(world, world.waiting))?.slice(0, 2)).toEqual([null, false]);
    expect((await stateOf(world, world.notSent))?.slice(0, 2)).toEqual([null, false]);
    expect((await stateOf(world, world.inBalance))?.slice(0, 2)).toEqual(['in_balance', false]);
    expect(await world.balance()).toBe(1000);
    // What came before took the two entries in: the bank's last figure stands.
    expect(await openingOf(world)).toBe(1190);
  }

  it('makes the unanswered entries normal ones, for good', async () => {
    const world = await worldWithEntries();
    await disconnect(world);
    await expectNothingWaits(world);
    expect(await stateOf(world, world.waiting)).toEqual([null, false, 1000]);
    for (const included of [true, false]) expect((await answer(world, world.waiting, included)).status).toBe(409);
    expect((await answer(world, world.inBalance, false)).status).toBe(409);
    // Typed now, there is no bank to wait for.
    expect((await stateOf(world, await world.enter(-5, -1)))?.[0]).toBeNull();

    await linkTo(world, await newConnection(world));
    expect(await expectedOf(world)).toBeNull();
    expect((await stateOf(world, world.waiting))?.[0]).toBeNull();
  });

  it('does so for a SimpleFIN connection', async () => {
    const world = await worldWithEntries();
    const { household } = world;
    const [{ connection, simplefin } = { connection: 0, simplefin: 0 }] = await db.em().getConnection().execute<{ connection: number; simplefin: number }[]>(
      `with linked as (insert into bank_connection (created_at, updated_at, appuser_key, tenant_key, external_id, provider, status) values (now(), now(), ?, ?, ?, 'simplefin', 'linked') returning bank_connection_key)
       insert into simplefin_connection (created_at, updated_at, appuser_key, tenant_key, bank_connection_key, server_host)
       select now(), now(), ?, ?, bank_connection_key, 'bridge.example' from linked returning bank_connection_key as connection, simplefin_connection_key as simplefin`,
      [household.appuser.appuserKey, household.tenant.tenantKey, `sf-${household.tenant.tenantKey}`, household.appuser.appuserKey, household.tenant.tenantKey]);
    await db.em().getConnection().execute('update account set enable_banking_connection_key = null, bank_connection_key = ? where account_key = ?', [connection, world.account.accountKey]);
    expect(await accountsConnectedToBank(db.em(), [world.account.accountKey])).toEqual(new Set([world.account.accountKey]));

    expect((await banking.as(household.appuser).delete(`/v1/banking/simplefin/connections/${simplefin}`)).status).toBeLessThan(300);
    await expectNothingWaits(world);
  });

  it('does so when the member whose connection it was leaves the household', async () => {
    const world = await worldWithEntries();
    const partner = await addPartner(db.em(), world.household);
    await linkTo(world, await newConnection(world, partner));
    expect((await households.as(partner).delete(`/v1/household/members/${partner.appuserKey}`)).status).toBe(200);
    await expectNothingWaits(world);
  });

  it.each([['', null], [' that keeps an older bank history', isoDay(-60)]])('does so for a private account%s of a member somebody else removes', async (_case, legacyBankHistoryThrough) => {
    const world = await worldWithEntries();
    const partner = await addPartner(db.em(), world.household);
    const theirs = await newConnection(world, partner);
    await linkTo(world, theirs);
    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { accountOwnerAppuserKey: partner, isPrivate: true, legacyBankHistoryThrough }, { filters: false });
    expect((await households.as(world.household.appuser).delete(`/v1/household/members/${partner.appuserKey}`)).status).toBe(200);
    expect((await world.live()).filter((row) => row.bankWait === BankWait.UNANSWERED)).toEqual([]);
    expect(await openingOf(world)).toBe(1190);
  });

  it('does so when the member whose connection it was no longer sees the account', async () => {
    const world = await worldWithEntries();
    const partner = await addPartner(db.em(), world.household);
    await linkTo(world, await newConnection(world, partner));
    await setAccountShares(db.em().fork(), world.account.accountKey, world.actor, { isPrivate: true, shares: [] });
    expect(await db.em().findOneOrFail(Account, { accountKey: world.account.accountKey }, { filters: false })).toMatchObject({ bankConnectionKey: null, enableBankingConnectionKey: null, openingBalance: 1190 });
    await expectNothingWaits(world);
    // It follows its transactions from here on, and they add up to the bank's last figure.
    expect(await recalculateAccount(db.em(), world.account.accountKey)).toMatchObject({ balanceAfter: 1000, rowsChanged: 0 });
  });

  it('leaves them waiting where another connection serves the account, without a gap', async () => {
    const world = await worldWithEntries();
    const partner = await addPartner(db.em(), world.household);
    const theirs = await newConnection(world, partner);
    const em = db.em().fork();
    em.create(AccountStandbyConnection, { accountId: 'uid-partner', accountKey: world.account, appuserKey: partner, enableBankingConnectionKey: theirs, tenantKey: world.household.tenant }, { partial: true });
    await em.flush();

    await disconnect(world);

    const stillWaits = async () => {
      expect(await counted(world)).toEqual([980, world.waiting]);
      expect((await stateOf(world, world.notSent))?.[0]).toBe('not_sent');
      expect(await openingOf(world)).toBe(1140);
    };
    await stillWaits();
    // The next sync round moves the account onto it.
    expect(await promoteStandbyConnections(db.em())).toBe(1);
    await stillWaits();

    // Then the last one goes, and nothing is left to wait for.
    expect((await households.as(partner).delete(`/v1/household/members/${partner.appuserKey}`)).status).toBe(200);
    await expectNothingWaits(world);
  });

  it('makes them normal ones when the connection standing by goes after the account\'s own', async () => {
    const world = await worldWithEntries();
    const partner = await addPartner(db.em(), world.household);
    const theirs = await newConnection(world, partner);
    const em = db.em().fork();
    em.create(AccountStandbyConnection, { accountId: 'uid-partner', accountKey: world.account, appuserKey: partner, enableBankingConnectionKey: theirs, tenantKey: world.household.tenant }, { partial: true });
    await em.flush();
    await disconnect(world);
    expect((await banking.as(partner).delete(`/v1/banking/requisition/${theirs.enableBankingConnectionKey}`)).status).toBe(200);
    await expectNothingWaits(world);
  });

  describe('and the connection standing by is retired because its member reconnected', () => {
    const joint = { iban: 'PT50000201231234567890154' };
    const session = (uid: string, iban: string) => ({ account_id: { iban }, cash_account_type: 'CACC', currency: 'EUR', name: uid, uid });

    /** The account of a removed connection, which only a partner's expired one still serves. */
    async function servedByAnExpiredOne() {
      const world = await worldWithEntries();
      const partner = await addPartner(db.em(), world.household);
      const old = await newConnection(world, partner);
      const em = db.em().fork();
      await createInitialEnableBankingAccounts(em, await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: old.enableBankingConnectionKey }, { filters: false }), [session('own', 'PT50000201231234567890999')]);
      const institution = await em.findOneOrFail(AccountFinancialInstitution, { name: 'Bank' });
      await em.nativeUpdate(Account, { accountKey: world.account.accountKey }, { accountFinancialInstitutionKey: institution, accountNumber: joint.iban }, { filters: false });
      em.create(AccountStandbyConnection, { accountId: 'uid-partner', accountKey: world.account, appuserKey: partner, enableBankingConnectionKey: old, tenantKey: world.household.tenant }, { partial: true });
      await em.flush();
      await em.nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: old.enableBankingConnectionKey }, { accessValidUntil: day(-1), status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });
      await disconnect(world);
      expect(await counted(world)).toEqual([980, world.waiting]);
      const reconnect = async (accounts: ReturnType<typeof session>[]) => {
        const renewed = await newConnection(world, partner);
        const own = db.em().fork();
        return createInitialEnableBankingAccounts(own, await own.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: renewed.enableBankingConnectionKey }, { filters: false }), accounts);
      };
      return { reconnect, world };
    }

    it('makes them normal ones when the new connection leaves the account out', async () => {
      const { reconnect, world } = await servedByAnExpiredOne();
      expect(await reconnect([session('own-2', 'PT50000201231234567890999')])).toMatchObject({ connectionsRetired: 1 });
      expect(await accountsConnectedToBank(db.em(), [world.account.accountKey])).toEqual(new Set());
      await expectNothingWaits(world);
    });

    it('leaves them waiting when the new connection has the account too', async () => {
      const { reconnect, world } = await servedByAnExpiredOne();
      expect(await reconnect([session('own-2', 'PT50000201231234567890999'), session('joint-2', joint.iban)])).toMatchObject({ connectionsRetired: 1 });
      expect(await counted(world)).toEqual([980, world.waiting]);
      expect(await openingOf(world)).toBe(1140);
    });
  });

  it('leaves another account\'s entries waiting', async () => {
    const world = await worldWithEntries();
    const other = await worldWithEntries();
    await disconnect(world);
    expect(await counted(other)).toEqual([980, other.waiting]);
  });
});

describe('any sequence of entries, answers, matches, syncs and disconnects', () => {
  const pick = fc.nat({ max: 1000 });
  const step = fc.oneof(
    { arbitrary: fc.record({ amount: fc.integer({ max: 9000, min: -9000 }).filter((cents) => cents !== 0), kind: fc.constant('enter' as const), offset: fc.integer({ max: 2, min: -12 }) }), weight: 4 },
    { arbitrary: fc.record({ amount: fc.integer({ max: 9000, min: -9000 }).filter((cents) => cents !== 0), drift: fc.constantFrom(0, 0, 1234), kind: fc.constant('sync' as const), offset: fc.integer({ max: 0, min: -12 }) }), weight: 3 },
    { arbitrary: fc.record({ included: fc.boolean(), kind: fc.constant('answer' as const), pick }), weight: 3 },
    { arbitrary: fc.record({ bank: pick, kind: fc.constant('match' as const), pick }), weight: 3 },
    { arbitrary: fc.record({ kind: fc.constant('halve' as const), pick }), weight: 1 },
    { arbitrary: fc.record({ kind: fc.constantFrom('delete' as const, 'hide' as const, 'redate' as const), offset: fc.integer({ max: 2, min: -12 }), pick }), weight: 2 },
    { arbitrary: fc.record({ kind: fc.constantFrom('disconnect' as const, 'replace' as const) }), weight: 1 },
  );

  it('leaves the opening and the rows with a running balance adding up to the bank\'s balance', async () => {
    await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 22, minLength: 6 }), async (steps) => {
      const world = await matchWorld(db);
      let bankBalance = 1000;
      let connected = true;
      const sent: ReturnType<typeof bankRow>[] = [];
      const entries = async () => (await world.live()).filter((row) => row.enableBankingTransactionId == null).map((row) => row.transactionKey);
      for (const [index, action] of steps.entries()) {
        const typed = await entries();
        const chosen = 'pick' in action && typed.length > 0 ? typed[action.pick % typed.length] : undefined;
        if (action.kind === 'enter') await world.enter(action.amount / 100, action.offset);
        else if (action.kind === 'sync') {
          if (!connected) { await linkTo(world, await newConnection(world)); connected = true; }
          const { bankConnectionKey } = await db.em().findOneOrFail(Account, { accountKey: world.account.accountKey }, { filters: false });
          // The world's own connection is what its sync reads.
          await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { bankConnectionKey: null, enableBankingConnectionKey: world.account.enableBankingConnectionKey }, { filters: false });
          sent.push(bankRow(`b${index}`, action.amount / 100, action.offset));
          bankBalance = Number((bankBalance + (action.amount + action.drift) / 100).toFixed(2));
          await syncWithBalance(world, bankBalance, sent);
          if (bankConnectionKey) await linkTo(world, await newConnection(world));
        } else if (action.kind === 'disconnect') {
          if (connected) await disconnect(world);
          connected = false;
        } else if (action.kind === 'replace') {
          if (connected) await linkTo(world, await newConnection(world));
        } else if (chosen !== undefined) {
          if (action.kind === 'answer') await answer(world, chosen, action.included);
          else if (action.kind === 'match') {
            const { settlementAmount } = await world.row(chosen);
            // One is never money in and the other money out.
            const banks = (await world.live()).filter((row) => row.enableBankingTransactionId != null && Math.sign(row.settlementAmount ?? 0) === Math.sign(settlementAmount ?? 0));
            const bank = banks[action.bank % Math.max(banks.length, 1)];
            if (bank) await matchWithBankTransaction(db.em(), world.actor, chosen, bank.transactionKey);
          } else if (action.kind === 'delete') await remove(world, chosen);
          else if (action.kind === 'hide') await hide(world, chosen, true);
          else if (action.kind === 'redate') await edit(world, chosen, { transactionDate: isoDay(action.offset) });
          else {
            // Of an entry in the running balances, a new amount moves the balance until the next sync.
            const { bankWait, settlementAmount } = await world.row(chosen);
            if (bankWait === BankWait.UNANSWERED) await edit(world, chosen, { updatedAmount: Math.trunc((settlementAmount ?? 0) * 50) / 100 });
          }
        }
        expect(await world.balance()).toBe(bankBalance);
        await openingOf(world);
        const unanswered = (await world.live()).filter((row) => row.bankWait === BankWait.UNANSWERED);
        expect(connected ? [] : unanswered).toEqual([]);
      }
    }), { numRuns: 25 });
  }, 120_000);
});
