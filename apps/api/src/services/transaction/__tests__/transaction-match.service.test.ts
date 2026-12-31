import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addPartner, addShare, addTransaction } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { HouseholdRole } from '@entity/AppuserTenant';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { Tag } from '@entity/Tag';
import { ManualTransferRole, Transaction } from '@entity/Transaction';
import { TransactionAttachment } from '@entity/TransactionAttachment';
import { TransactionAuditActorType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionTag } from '@entity/TransactionTag';
import { TransactionType } from '@entity/TransactionType';
import { GoalService } from '@service/goal/goal.service';
import { getCashflowReport } from '@service/reports/cashflow.service';
import { reportFiltersSchema } from '@validators/reports';

import { answerBankWait } from '../bank-wait.service';
import { listMatchCandidates } from '../match-suggestion.service';
import { keepBothTransactions, matchWithBankTransaction } from '../transaction-match.service';
import { getTransactionReimbursements, linkReimbursement } from '../transaction-reimbursement.service';
import { getTransactionReviewSummary } from '../transaction-review-summary.service';
import { setTransactionSplits } from '../transaction-split.service';
import { reconcileTransfers, rematchTransfersAfterEdit } from '../transfer-matching.service';

import { bankRow, day, type MatchWorld, matchWorld } from './match-world';

const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

const suggested = async (world: MatchWorld) => new Map((await world.list()).transactions.flatMap((row) => (row.matchSuggestion ? [[row.transactionKey, row.matchSuggestion.transactionKey] as const] : [])));
const match = (world: MatchWorld, entered: number, bank: number) => matchWithBankTransaction(db.em(), world.actor, entered, bank);
const keyOf = async (world: MatchWorld, id: string) => { const row = await world.byBankId(id); if (!row) throw new Error(`${id} is not stored`); return row.transactionKey; };
const expenses = async ({ household }: MatchWorld) => {
  const report = await getCashflowReport({ filters: reportFiltersSchema.parse({ fromDate: day(-40).toISOString(), toDate: day(1).toISOString() }), tenant: household.tenant, user: household.appuser });
  return report.data.reduce((sum, month) => sum + month.expenses, 0);
};
const codeOf = (promise: Promise<unknown>) => promise.then(() => undefined, (error: unknown) => { const { code, details } = error as { code?: string; details?: object }; return { code, ...details }; });

/** The oldest row opens where the account did, and the settled rows add up to its balance. */
async function expectChainToHold(world: MatchWorld) {
  const settled = (await world.live()).filter((row) => row.transactionStatusKey?.name === 'BOOKED');
  for (const [index, row] of settled.entries()) {
    const before = settled[index - 1];
    if (before) expect(row.balance).toBeCloseTo((before.balance ?? 0) + (row.settlementAmount ?? 0), 4);
  }
  expect(settled.at(-1)?.balance).toBe(await world.balance());
}

describe('suggesting that an entry is the bank\'s transaction', () => {
  it.each([0, 1, 3, -3])('suggests the same amount %i days apart, whichever was there first', async (apart) => {
    for (const enteredFirst of [true, false]) {
      const world = await matchWorld(db);
      if (!enteredFirst) await world.sync([bankRow('b', -20, -10 + apart)]);
      const entered = await world.enter(-20, -10);
      if (enteredFirst) await world.sync([bankRow('b', -20, -10 + apart)]);

      expect(await suggested(world)).toEqual(new Map([[entered, await keyOf(world, 'b')]]));
    }
  });

  it.each([
    ['four days apart', bankRow('b', -20, -6)],
    ['a cent apart', bankRow('b', -20.01, -10)],
    ['money in', bankRow('b', 20, -10)],
  ])('suggests nothing for a transaction %s', async (_, row) => {
    const world = await matchWorld(db);
    await world.enter(-20, -10);
    await world.sync([row]);
    expect(await suggested(world)).toEqual(new Map());
  });

  it('suggests one of two identical payments, and each to one of two entries', async () => {
    const world = await matchWorld(db);
    const first = await world.enter(-20, -10);
    await world.sync([bankRow('a', -20, -9), bankRow('b', -20, -10)]);
    expect(await suggested(world)).toEqual(new Map([[first, await keyOf(world, 'b')]]));

    const second = await world.enter(-20, -10);
    const both = await suggested(world);
    expect([...both.keys()].sort()).toEqual([first, second].sort());
    expect(new Set(both.values()).size).toBe(2);
  });

  it('leaves out hidden, deleted, imported and expired rows, and accounts with no bank', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -10);
    await world.sync([bankRow('b', -20, -10)]);
    const bank = await keyOf(world, 'b');
    const change = (key: number, changes: object) => db.em().nativeUpdate(Transaction, { transactionKey: key }, changes, { filters: false });
    const { EXPIRED } = world.household.statuses;
    for (const [key, changes, back] of [
      [bank, { hidden: true }, { hidden: false }], [entered, { hidden: true }, { hidden: false }], [bank, { deletedAt: new Date() }, { deletedAt: null }],
      [entered, { externalTransactionId: 'file-1' }, { externalTransactionId: null }], [entered, { descriptionDirty: 'File text' }, { descriptionDirty: null }], [bank, { transactionStatusKey: EXPIRED }, { transactionStatusKey: world.household.statuses.BOOKED }],
    ] as const) {
      await change(key, changes);
      expect(await suggested(world)).toEqual(new Map());
      await change(key, back);
    }
    expect((await suggested(world)).size).toBe(1);
    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { enableBankingConnectionKey: null }, { filters: false });
    expect(await suggested(world)).toEqual(new Map());
  });

  it('waits in the review list, though the entry is reviewed, until a person keeps both', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -10);
    await world.sync([bankRow('b', -20, -10)]);
    const bank = await keyOf(world, 'b');
    await db.em().nativeUpdate(Transaction, { transactionKey: bank }, { reviewed: true }, { filters: false });
    const toReview = async () => { const page = await world.list({ filters: { unreviewedOnly: true } }); return { keys: page.transactions.map((row) => row.transactionKey), total: page.total }; };
    const count = async () => (await getTransactionReviewSummary({ householdRole: HouseholdRole.OWNER, tenantKey: world.actor.tenantKey, viewerAppuserKey: world.actor.appuserKey })).count;

    expect(await toReview()).toEqual({ keys: [entered], total: 1 });
    expect(await count()).toBe(1);

    await keepBothTransactions(db.em(), world.actor, entered, bank);
    await keepBothTransactions(db.em(), world.actor, entered, bank);
    await world.sync([bankRow('b', -20, -10)]);
    expect(await suggested(world)).toEqual(new Map());
    expect(await toReview()).toEqual({ keys: [], total: 0 });
    expect(await count()).toBe(0);

    // Only that pair was kept apart: the bank's next payment like it is suggested.
    await world.sync([bankRow('b', -20, -10), bankRow('c', -20, -9)]);
    expect(await suggested(world)).toEqual(new Map([[entered, await keyOf(world, 'c')]]));
  });

  it('shows a member only the suggestions of accounts they can change, and lets nobody else match', async () => {
    const world = await matchWorld(db);
    const partner = await addPartner(db.em(), world.household);
    const entered = await world.enter(-20, -10);
    await world.sync([bankRow('b', -20, -10)]);
    const bank = await keyOf(world, 'b');
    const seenBy = async (role: HouseholdRole) => (await world.list({ householdRole: role, viewerAppuserKey: partner.appuserKey })).transactions.filter((row) => row.matchSuggestion).length;
    const as = (role: HouseholdRole) => ({ appuserKey: partner.appuserKey, householdRole: role, tenantKey: world.actor.tenantKey });
    expect(await seenBy(HouseholdRole.MEMBER)).toBe(1);
    expect(await seenBy(HouseholdRole.VIEWER)).toBe(0);

    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { isPrivate: true }, { filters: false });
    for (const attempt of [matchWithBankTransaction, keepBothTransactions]) {
      await expect(attempt(db.em(), as(HouseholdRole.MEMBER), entered, bank)).rejects.toMatchObject({ status: 404 });
    }
    await addShare(db.em(), world.household, world.account, partner, 'read');
    expect(await seenBy(HouseholdRole.MEMBER)).toBe(0);
    for (const attempt of [matchWithBankTransaction, keepBothTransactions]) {
      await expect(attempt(db.em(), as(HouseholdRole.MEMBER), entered, bank)).rejects.toMatchObject({ status: 403 });
    }
    const stranger = await matchWorld(db);
    await expect(matchWithBankTransaction(db.em(), stranger.actor, entered, bank)).rejects.toMatchObject({ status: 404 });
    expect((await world.live()).length).toBe(2);
  });
});

describe('choosing the bank\'s transaction by hand', () => {
  it('offers the account\'s bank rows of the same direction, the same amount and the closest first', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -10);
    await world.sync([bankRow('far', -20, -45), bankRow('other', -24, -10, 'Cafe 100%'), bankRow('later', -20, -5), bankRow('close', -20, -9), bankRow('in', 20, -10)]);
    const offered = async (key: number, search?: string) => (await listMatchCandidates(db.em(), world.actor, key, { limit: 20, search })).map((row) => row.transactionKey);
    const [far, other, later, close] = [await keyOf(world, 'far'), await keyOf(world, 'other'), await keyOf(world, 'later'), await keyOf(world, 'close')];

    expect(await offered(entered)).toEqual([close, later, other]);
    expect(await offered(entered, 'continente')).toEqual([close, later, far]);
    expect(await offered(entered, '0%')).toEqual([other]);
    expect(await offered(close)).toEqual([]);
    expect((await world.list()).transactions.filter((row) => row.bankMatchable).map((row) => row.transactionKey)).toEqual([entered]);

    const partner = await addPartner(db.em(), world.household);
    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { isPrivate: true }, { filters: false });
    await expect(listMatchCandidates(db.em(), { ...world.actor, appuserKey: partner.appuserKey }, entered, { limit: 20 })).rejects.toMatchObject({ status: 404 });
  });
});

describe('matching an entry with the bank\'s transaction', () => {
  it('leaves one transaction with the date and what else the person entered, counted once', async () => {
    const world = await matchWorld(db);
    const em = db.em();
    const groceries = await addCategory(em, world.household, 'Groceries');
    await world.sync([bankRow('old', -100, -20, 'Rent')]);
    const entered = await world.enter(-20, -10, { categoryId: groceries.categoryKey, description: 'Dinner supplies', notes: 'For Friday' });
    await em.flush();
    await world.sync([bankRow('old', -100, -20, 'Rent'), bankRow('b', -20, -8), bankRow('new', -5, -7, 'Cafe')]);
    const opening = (await world.row(await keyOf(world, 'old'))).balance;
    expect(await expenses(world)).toBe(145);

    await match(world, entered, await keyOf(world, 'b'));

    const row = await world.row(entered);
    expect(row).toMatchObject({ bankTransactionDate: day(-8), description: 'Dinner supplies', enableBankingTransactionId: 'b', notes: 'For Friday', reviewed: true, settlementAmount: -20, transactionDate: day(-10) });
    expect((await world.live()).length).toBe(3);
    expect(await expenses(world)).toBe(125);
    expect(await world.balance()).toBe(1000);
    // The entry was in no balance while it waited for the bank, and has the bank's copy's place in them now.
    expect((await world.row(await keyOf(world, 'old'))).balance).toBe(opening);
    await expectChainToHold(world);
    expect(await db.em().count(AppuserTransactionCategory, { categoryKey: groceries, deletedAt: null, transactionKey: { transactionKey: entered } }, { filters: false })).toBe(1);
    const history = await db.em().find(TransactionAuditLog, { source: 'transaction-match', transactionKey: { transactionKey: entered } }, { filters: false });
    expect(history).toHaveLength(1);
    expect(history[0]?.changes).toMatchObject({ bankTransactionDate: { from: null, to: day(-8).toISOString() }, transactionDate: { from: day(-10).toISOString(), to: day(-10).toISOString() } });
  });

  it('is the row later syncs refresh, without storing the payment again or undoing what was entered', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -10, { description: 'Dinner supplies', transactionMerchantName: 'My shop' });
    await world.sync([bankRow('b', -20, -9)]);
    await match(world, entered, await keyOf(world, 'b'));

    await world.sync([bankRow('b', -21.5, -8)]);
    expect(await world.row(entered)).toMatchObject({ bankTransactionDate: day(-8), description: 'Dinner supplies', settlementAmount: -21.5, transactionDate: day(-10), transactionMerchantKey: { name: 'My shop' } });
    // The bank changes the payment's id: it is found by what it says, as any synced row is.
    await world.sync([bankRow('renamed', -21.5, -8)]);
    expect((await world.live()).map((row) => [row.transactionKey, row.enableBankingTransactionId])).toEqual([[entered, 'renamed']]);
    await expectChainToHold(world);
  });

  it('fills in from the bank\'s copy what the entry leaves out', async () => {
    const world = await matchWorld(db);
    const em = db.em();
    const tag = (name: string) => em.create(Tag, { color: '#000000', name, tenantKey: world.household.tenant }, { partial: true });
    const [travel, tagA, tagB] = [await addCategory(em, world.household, 'Travel'), tag('a'), tag('b')];
    await em.flush();
    const entered = await world.enter(-20, -10);
    await db.em().nativeUpdate(Transaction, { transactionKey: entered }, { transactionMerchantKey: null }, { filters: false });
    await world.sync([bankRow('b', -20, -10)]);
    const bank = await keyOf(world, 'b');
    const own = db.em();
    const rowOf = (transactionKey: number) => own.findOneOrFail(Transaction, { transactionKey }, { filters: false });
    const { appuser, tenant } = world.household;
    own.create(AppuserTransactionCategory, { appuserKey: appuser, categoryKey: travel, source: Source.USER, transactionKey: await rowOf(bank) }, { partial: true });
    for (const [key, tag] of [[entered, tagA], [bank, tagA], [bank, tagB]] as const) own.create(TransactionTag, { tagKey: tag, tenantKey: tenant, transactionKey: await rowOf(key) }, { partial: true });
    own.create(TransactionAttachment, { contentType: 'image/png', fileName: 'r.png', sizeBytes: 1, storageKey: `k-${bank}`, tenantKey: tenant, transactionKey: await rowOf(bank), uploadedByAppuserKey: appuser }, { partial: true });
    await own.flush();
    await db.em().nativeUpdate(Transaction, { transactionKey: bank }, { notes: 'From the bank row' }, { filters: false });

    await match(world, entered, bank);

    expect(await world.row(entered)).toMatchObject({ description: 'Continente text', notes: 'From the bank row', transactionMerchantKey: { name: 'Continente' } });
    const on = { transactionKey: { transactionKey: entered } };
    expect(await db.em().count(AppuserTransactionCategory, { ...on, categoryKey: { categoryKey: travel.categoryKey }, deletedAt: null }, { filters: false })).toBe(1);
    expect((await db.em().find(TransactionTag, on, { filters: false })).map((tag) => tag.tagKey.tagKey).sort()).toEqual([tagA.tagKey, tagB.tagKey].sort());
    expect(await db.em().count(TransactionAttachment, on, { filters: false })).toBe(1);
  });

  it('takes the bank\'s amount when chosen by hand, and the entry\'s split and refund follow it', async () => {
    const world = await matchWorld(db);
    const em = db.em();
    const [food, home] = [await addCategory(em, world.household, 'Food'), await addCategory(em, world.household, 'Home')];
    const refund = await addTransaction(em, world.household, { account: world.account, amount: 10, date: day(-2), status: 'BOOKED' });
    const entered = await world.enter(-20, -10, { categoryId: food.categoryKey });
    await linkReimbursement(db.em(), world.actor, refund.transactionKey, { amount: 10, expenseTransactionKey: entered });
    await setTransactionSplits(db.em(), world.actor, entered, [{ amount: -15, categoryKey: food.categoryKey }, { amount: -5, categoryKey: home.categoryKey }]);
    await world.sync([bankRow('b', -24, -5)]);
    expect(await suggested(world)).toEqual(new Map());

    await match(world, entered, await keyOf(world, 'b'));

    expect(await world.row(entered)).toMatchObject({ bankTransactionDate: day(-5), settlementAmount: -24, transactionDate: day(-10) });
    const lines = await db.em().find(TransactionSplit, { deletedAt: null, transactionKey: { transactionKey: entered } }, { filters: false, orderBy: { position: 'ASC' } });
    expect(lines.map((line) => line.amount)).toEqual([-18, -6]);
    expect((await getTransactionReimbursements(db.em(), world.actor, entered)).linkedAmount).toBe(10);
    await expectChainToHold(world);
  });

  it('matches with a payment still pending, and keeps what was entered when the bank posts it', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -2, { description: 'Dinner supplies' });
    await world.sync([], [bankRow('p', -20, -2)]);
    await match(world, entered, await keyOf(world, 'p'));
    expect(await world.row(entered)).toMatchObject({ balance: null, transactionStatusKey: { name: 'PENDING' } });

    await world.sync([bankRow('posted', -20, -1)]);
    expect((await world.live()).map((row) => [row.transactionKey, row.description, row.transactionStatusKey?.name])).toEqual([[entered, 'Dinner supplies', 'BOOKED']]);
    await expectChainToHold(world);
  });

  it('knows the pending copy the bank still lists after posting it', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -2);
    await world.sync([], [bankRow('p', -20, -2)]);
    const both = () => world.sync([bankRow('posted', -20, -1)], [bankRow('p', -20, -2)]);
    await world.sync([bankRow('posted', -20, -1)]);
    await match(world, entered, await keyOf(world, 'posted'));
    await both();
    await both();
    expect((await world.live()).map((row) => row.transactionKey)).toEqual([entered]);
  });

  it('stays a transfer when the bank\'s copy was paired with another account', async () => {
    const world = await matchWorld(db);
    const savings = await addAccount(db.em(), world.household, { name: 'Savings' });
    const entered = await world.enter(-20, -10);
    const arrived = await addTransaction(db.em(), world.household, { account: savings, amount: 20, date: day(-10), enableBankingTransactionId: 'in', status: 'BOOKED', type: await db.em().findOneOrFail(TransactionType, { name: 'DEPOSIT' }) });
    await world.sync([bankRow('b', -20, -10)]);
    await rematchTransfersAfterEdit(db.em(), { dates: [day(-10)], tenantKey: world.actor.tenantKey });
    const bank = await keyOf(world, 'b');
    expect((await world.row(bank)).transferCounterpartKey?.transactionKey).toBe(arrived.transactionKey);

    await match(world, entered, bank);

    expect(await world.row(entered)).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_OUT' }, transferCounterpartKey: { transactionKey: arrived.transactionKey } });
    expect(await world.row(arrived.transactionKey)).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_IN' }, transferCounterpartKey: { transactionKey: entered } });
    expect((await world.row(bank)).transferCounterpartKey ?? null).toBeNull();
    expect(await expenses(world)).toBe(0);
  });

  it('keeps the typed date when the bank posts the payment later, and what the bank changes in the history', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -5, { description: 'Dinner supplies' });
    await world.sync([], [bankRow('p', -20, -5)]);
    await match(world, entered, await keyOf(world, 'p'));
    // Nothing differed at the match; the bank then posts the payment later and for more.
    await world.sync([bankRow('p', -21, -3)]);
    expect(await world.row(entered)).toMatchObject({ bankTransactionDate: day(-3), settlementAmount: -21, transactionDate: day(-5) });

    const history = await db.em().findOneOrFail(TransactionAuditLog, { source: 'transaction-match', transactionKey: { transactionKey: entered } }, { filters: false });
    expect(history.changes).toMatchObject({ description: { from: 'Dinner supplies' }, settlementAmount: { from: -20 }, transactionDate: { from: day(-5).toISOString() } });
  });

  it.each([31, -31])('keeps the typed date %i days from the bank\'s, and no further', async (apart) => {
    const world = await matchWorld(db);
    const [near, far] = [await world.enter(-20, -35 + apart), await world.enter(-30, -35 + apart + Math.sign(apart))];
    await world.sync([bankRow('n', -20, -35), bankRow('f', -30, -35)]);
    await match(world, near, await keyOf(world, 'n'));
    await match(world, far, await keyOf(world, 'f'));

    expect(await world.row(near)).toMatchObject({ bankTransactionDate: day(-35), transactionDate: day(-35 + apart) });
    const beyond = await world.row(far);
    expect(beyond.transactionDate).toEqual(day(-35));
    expect(beyond.bankTransactionDate ?? null).toBeNull();
    await expectChainToHold(world);
    expect(await world.balance()).toBe(1000);
  });

  it('keeps the time an entry was typed with, which may fall on another day where the person is', async () => {
    const world = await matchWorld(db);
    const typed = new Date(day(-10).getTime() + 23.5 * 3_600_000);
    const entered = await world.enter(-20, -10, { transactionDate: typed });
    await world.sync([bankRow('b', -20, -10)]);
    await match(world, entered, await keyOf(world, 'b'));
    expect(await world.row(entered)).toMatchObject({ bankTransactionDate: day(-10), transactionDate: typed });
  });

  it('takes the bank\'s date for an entry typed on a day still to come', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, 5);
    await world.sync([bankRow('b', -20, -1)]);
    await match(world, entered, await keyOf(world, 'b'));
    const row = await world.row(entered);
    expect(row.transactionDate).toEqual(day(-1));
    expect(row.bankTransactionDate ?? null).toBeNull();
  });

  it('measures the typed date from the bank\'s own date, which the suggestion and the candidates send', async () => {
    const world = await matchWorld(db);
    await world.sync([bankRow('b', -20, -2)]);
    const bank = await keyOf(world, 'b');
    // A person moved it 31 days back; the entry is 2 days from that, and 33 from the bank's date.
    await db.em().nativeUpdate(Transaction, { transactionKey: bank }, { bankTransactionDate: day(-2), transactionDate: day(-33) }, { filters: false });
    const entered = await world.enter(-20, -35);

    const offered = { bankTransactionDate: day(-2), transactionDate: day(-33), transactionKey: bank };
    expect((await world.list()).transactions.find((row) => row.transactionKey === entered)?.matchSuggestion).toMatchObject(offered);
    expect(await listMatchCandidates(db.em(), world.actor, entered, { limit: 20 })).toMatchObject([offered]);
    await match(world, entered, bank);
    expect(await world.row(entered)).toMatchObject({ bankTransactionDate: day(-2), transactionDate: day(-33) });
  });

  it('gives its loan repayment the date that stays', async () => {
    const world = await matchWorld(db);
    for (const [amount, typed, stays] of [[-20, -10, -10], [-30, -45, -8]] as const) {
      const entered = await world.enter(amount, typed);
      const paidOn = await world.repayLoan(entered);
      await world.sync([bankRow(`b${typed}`, amount, -8)]);
      await match(world, entered, await keyOf(world, `b${typed}`));
      expect(await paidOn()).toEqual(day(stays));
    }
  });

  it('refuses a payment a goal still pays for, and takes the goal\'s history along once it no longer does', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -10);
    await world.sync([bankRow('b', -20, -10)]);
    const bank = await keyOf(world, 'b');
    const context = { appuserKey: world.actor.appuserKey, tenantKey: world.actor.tenantKey };
    const goals = () => new GoalService(db.em());
    const { goalKey } = await goals().createGoal({ ...context, currencyKey: world.household.currency.currencyKey, name: 'Trip', targetAmount: 100 });
    await goals().assignMoneyToGoal({ ...context, amount: 50, goalKey });
    const funding = await goals().fundTransactionFromGoal({ ...context, amount: 20, goalKey, transactionKey: bank });
    expect(await codeOf(match(world, entered, bank))).toEqual({ code: 'transaction_match_linked', links: 'goal' });

    await goals().undoTransactionFunding({ ...context, goalKey, goalTransactionFundingKey: funding.goalTransactionFundingKey });
    await match(world, entered, bank);

    const { activities } = await goals().getGoalActivity({ ...context, goalKey, limit: 10, offset: 0 });
    expect(activities.flatMap((activity) => activity.transactionKey ?? [])).toEqual([entered, entered]);
  });

  it('leaves no transfer pointing at the removed copy when the entry is paired already', async () => {
    const world = await matchWorld(db);
    const savings = await addAccount(db.em(), world.household, { name: 'Savings' });
    const deposit = await db.em().findOneOrFail(TransactionType, { name: 'DEPOSIT' });
    const [own, far] = await Promise.all([-10, -25].map((offset) => addTransaction(db.em(), world.household, { account: savings, amount: 20, date: day(offset), enableBankingTransactionId: `in${offset}`, status: 'BOOKED', type: deposit })));
    const entered = await world.enter(-20, -10, { type: 'TRANSFER_OUT' });
    await world.sync([bankRow('b', -20, -10)]);
    const bank = await keyOf(world, 'b');
    // The entry is paired with the deposit of its day, and the bank's copy with one much further away.
    const em = db.em();
    await em.nativeUpdate(Transaction, { tenantKey: world.household.tenant }, { transferCounterpartKey: null }, { filters: false });
    for (const [out, into] of [[entered, own?.transactionKey ?? 0], [bank, far?.transactionKey ?? 0]] as const) {
      const [paid, arrived] = await Promise.all([out, into].map((transactionKey) => em.findOneOrFail(Transaction, { transactionKey }, { filters: false })));
      Object.assign(paid ?? {}, { transferCounterpartKey: arrived });
      Object.assign(arrived ?? {}, { transferCounterpartKey: paid });
    }
    await em.flush();

    await match(world, entered, bank);

    expect((await world.row(far?.transactionKey ?? 0)).transferCounterpartKey ?? null).toBeNull();
    expect((await world.row(entered)).transferCounterpartKey?.transactionKey).toBe(own?.transactionKey);
  });

  it('keeps an entry added with the transfer known as one, on either row', async () => {
    const world = await matchWorld(db);
    // Private: only a pair a person made joins it to the shared account, so matching must know it as one.
    const savings = await addAccount(db.em(), world.household, { isPrivate: true, name: 'Savings' });
    const entered = await world.enter(-20, -10);
    await world.sync([bankRow('b', -20, -10)]);
    const bank = await keyOf(world, 'b');
    const em = db.em();
    const added = await addTransaction(em, world.household, { account: savings, amount: 20, date: day(-10), status: 'BOOKED', type: await em.findOneOrFail(TransactionType, { name: 'TRANSFER_IN' }) });
    const paid = await em.findOneOrFail(Transaction, { transactionKey: bank }, { filters: false });
    Object.assign(paid, { manualTransferRole: ManualTransferRole.OUTGOING, transactionTypeKey: await em.findOneOrFail(TransactionType, { name: 'TRANSFER_OUT' }), transferCounterpartKey: added, transferDestinationAccountKey: savings });
    Object.assign(added, { manualTransferRole: ManualTransferRole.CREATED, transferCounterpartKey: paid });
    await em.flush();

    await match(world, entered, bank);
    await reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'test', tenantKey: world.actor.tenantKey });

    expect(await world.row(entered)).toMatchObject({ manualTransferRole: 'outgoing', transferCounterpartKey: { transactionKey: added.transactionKey } });
    expect(await world.row(added.transactionKey)).toMatchObject({ manualTransferRole: 'created', transferCounterpartKey: { transactionKey: entered } });
    expect((await world.row(bank)).manualTransferRole ?? null).toBeNull();
  });

  it('keeps the file\'s id of an imported entry, so the same file is not imported again', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -10);
    await db.em().nativeUpdate(Transaction, { transactionKey: entered }, { descriptionDirty: 'FILE LINE', externalTransactionId: 'fitid-1' }, { filters: false });
    await world.sync([bankRow('b', -20, -10)]);
    await match(world, entered, await keyOf(world, 'b'));
    expect(await world.row(entered)).toMatchObject({ enableBankingTransactionId: 'b', externalTransactionId: 'fitid-1' });
  });

  it.each([
    ['takes one of the two off a balance worked out from the rows', false, 20],
    ['leaves a balance worked out from the rows without the entry as it was', true, 0],
  ])('%s', async (_case, enteredByHand, change) => {
    const world = await matchWorld(db);
    await world.sync([bankRow('old', -100, -20, 'Rent')]);
    const entered = await world.enter(-20, -10, { enteredByHand });
    const posted = [bankRow('old', -100, -20, 'Rent'), bankRow('b', -20, -10)];
    await world.sync(posted, [], { withoutBalance: true });
    expect(await world.balance()).toBe(980);

    await match(world, entered, await keyOf(world, 'b'));

    expect(await world.balance()).toBe(980 + change);
    await world.sync(posted, [], { withoutBalance: true });
    expect(await world.balance()).toBe(980 + change);
    await expectChainToHold(world);
  });

  describe('of an entry said to be in a balance the bank then stops sending', () => {
    const without = { withoutBalance: true };
    const old = bankRow('old', -100, -20, 'Rent');
    const payment = bankRow('b', -20, -1);
    const posted = [old, payment];

    async function expectStableBalance(world: MatchWorld, balance: number) {
      const check = async () => {
        const account = await db.em().findOneOrFail(Account, { accountKey: world.account.accountKey }, { filters: false });
        expect(account.balance).toBe(balance);
        expect(account.appuserCurrencyBalance).toBe(balance);
        await expectChainToHold(world);
      };
      await check();
      expect(await world.sync(posted, [], without)).toMatchObject({ transactionsCreated: 0, transactionsFailed: 0 });
      await check();
    }

    it('keeps a payment already in the bank balance when a matched pending copy posts without a balance', async () => {
      const world = await matchWorld(db);
      await world.sync([old]);
      const entered = await world.enter(-20, -2);
      await answerBankWait(db.em(), world.actor, entered, true);
      await world.sync([old], [payment]);
      await match(world, entered, await keyOf(world, 'b'));
      expect(await world.balance()).toBe(1000);
      await world.sync(posted, [], without);
      await expectStableBalance(world, 1000);
    });

    it('undoes the bank amount when the entry said to be in the balance had a different amount', async () => {
      const world = await matchWorld(db);
      await world.sync([old]);
      const entered = await world.enter(-15, -2);
      await answerBankWait(db.em(), world.actor, entered, true);
      await world.sync(posted, [], without);
      expect(await world.balance()).toBe(980);
      await match(world, entered, await keyOf(world, 'b'));
      expect((await world.row(entered)).settlementAmount).toBe(-20);
      await expectStableBalance(world, 1000);
    });

    it.each([true, false])('leaves a bank copy covered by a real balance alone when the next sync lacks one (typed by hand: %s)', async (enteredByHand) => {
      const world = await matchWorld(db);
      await world.sync([old]);
      const entered = await world.enter(-20, -2, { enteredByHand });
      if (enteredByHand) await answerBankWait(db.em(), world.actor, entered, true);
      await world.sync(posted);
      await world.sync(posted, [], without);
      expect(await world.balance()).toBe(1000);
      await match(world, entered, await keyOf(world, 'b'));
      await expectStableBalance(world, 1000);
    });

    it('forgets the previous contribution when the bank replaces a derived balance', async () => {
      const world = await matchWorld(db);
      await world.sync([old]);
      const entered = await world.enter(-20, -2);
      await answerBankWait(db.em(), world.actor, entered, true);
      await world.sync(posted, [], without);
      expect(await world.balance()).toBe(980);
      await world.sync(posted, [], { balance: 1050 });
      await world.sync(posted, [], without);
      expect(await world.balance()).toBe(1050);
      await match(world, entered, await keyOf(world, 'b'));
      await expectStableBalance(world, 1050);
    });

    it('does not undo a backdated copy absorbed by the opening balance', async () => {
      const world = await matchWorld(db);
      await world.sync([old]);
      const entered = await world.enter(-20, -22);
      await answerBankWait(db.em(), world.actor, entered, true);
      const rows = [old, bankRow('b', -20, -23), bankRow('other', -10, -1, 'Bus')];
      await world.sync(rows, [], without);
      expect(await world.balance()).toBe(990);
      await match(world, entered, await keyOf(world, 'b'));
      expect(await world.balance()).toBe(990);
      await world.sync(rows, [], without);
      expect(await world.balance()).toBe(990);
      await expectChainToHold(world);
    });

    it('uses the latest answer when the first is taken back after the copy was counted', async () => {
      const world = await matchWorld(db);
      await world.sync([old]);
      const entered = await world.enter(-20, -2);
      const answer = (included: boolean) => answerBankWait(db.em(), world.actor, entered, included);
      await answer(true);
      await world.sync(posted, [], without);
      await answer(false);
      await answer(true);
      await world.sync(posted, [], without);
      expect(await world.balance()).toBe(980);
      await match(world, entered, await keyOf(world, 'b'));
      await expectStableBalance(world, 980);
    });

    it('rolls back the correction with the match and applies it once on retry', async () => {
      const world = await matchWorld(db);
      await world.sync([old]);
      const entered = await world.enter(-20, -2);
      await answerBankWait(db.em(), world.actor, entered, true);
      await world.sync(posted, [], without);
      const bank = await keyOf(world, 'b');
      await expect(db.em().transactional(async (tx) => {
        await matchWithBankTransaction(tx, world.actor, entered, bank);
        throw new Error('Cancel the outer transaction');
      })).rejects.toThrow('Cancel the outer transaction');
      expect(await world.balance()).toBe(980);
      expect(await keyOf(world, 'b')).toBe(bank);
      await world.sync(posted, [], without);
      await match(world, entered, bank);
      await expectStableBalance(world, 1000);
    });

    it.each<[string, 'answered' | 'sent', number]>([
      ['counts the payment once when the balance had it before the bank sent its copy', 'answered', 1000],
      ['leaves the balance when it was said of one that counts the bank\'s copy', 'sent', 980],
    ])('%s', async (_case, first, expected) => {
      const world = await matchWorld(db);
      await world.sync([old]);
      const entered = await world.enter(-20, -2);
      const answer = () => answerBankWait(db.em(), world.actor, entered, true);
      if (first === 'answered') await answer();
      await world.sync(posted, [], without);
      expect(await world.balance()).toBe(980);
      if (first === 'sent') await answer();

      await match(world, entered, await keyOf(world, 'b'));
      await expectStableBalance(world, expected);
    });

    it('goes by when the bank posted a payment it sent as pending, on either side of the match', async () => {
      for (const matchedWhile of ['pending', 'posted']) {
        const world = await matchWorld(db);
        await world.sync([old]);
        const entered = await world.enter(-20, -2);
        await world.sync([old], [bankRow('p', -20, -1)], without);
        // The bank's last balance held the payment back already.
        await answerBankWait(db.em(), world.actor, entered, true);
        if (matchedWhile === 'pending') await match(world, entered, await keyOf(world, 'p'));
        expect(await world.balance()).toBe(1000);
        await world.sync([old, bankRow('p', -20, -1)], [], without);
        if (matchedWhile === 'posted') await match(world, entered, await keyOf(world, 'p'));
        expect([matchedWhile, await world.balance()]).toEqual([matchedWhile, 1000]);
        await expectChainToHold(world);
      }
    });
  });

  it('refuses, and changes nothing, when the two cannot be one', async () => {
    const world = await matchWorld(db);
    const em = db.em();
    const entered = await world.enter(-20, -10, { description: 'Mine' });
    await world.sync([bankRow('b', -20, -10), bankRow('c', -20, -10, 'Other'), bankRow('in', 20, -10)]);
    const [bank, other, income] = [await keyOf(world, 'b'), await keyOf(world, 'c'), await keyOf(world, 'in')];
    const elsewhere = await addTransaction(em, world.household, { amount: -20, date: day(-10), enableBankingTransactionId: 'x', status: 'BOOKED' });
    await linkReimbursement(db.em(), world.actor, income, { amount: 5, expenseTransactionKey: bank });
    const stored = async () => (await world.live()).map((row) => [row.transactionKey, row.enableBankingTransactionId, row.balance, row.description]);
    const before = await stored();

    expect(await codeOf(match(world, entered, bank))).toEqual({ code: 'transaction_match_linked', links: 'reimbursement' });
    expect(await codeOf(match(world, entered, income))).toEqual({ code: 'transaction_match_not_possible' });
    expect(await codeOf(match(world, bank, other))).toEqual({ code: 'transaction_match_not_possible' });
    await expect(match(world, entered, elsewhere.transactionKey)).rejects.toMatchObject({ status: 404 });
    await expect(match(world, entered, entered)).rejects.toMatchObject({ status: 404 });
    expect(await stored()).toEqual(before);

    await match(world, entered, other);
    expect(await codeOf(match(world, entered, bank))).toEqual({ code: 'transaction_match_not_possible' });
  });
});
