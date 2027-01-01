import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
// What follows a trade reads the market data provider; the trade itself does not.
vi.mock('@service/portfolio/stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('@service/portfolio/portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('@service/portfolio/asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import { addAccount, addMerchant, addPartner, addShare, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { KEYED_REQUESTS, type KeyedRequestWorld } from '@app/__tests__/__helpers__/request-key-cases';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { ManualAsset } from '@entity/ManualAsset';
import { ManualAssetValuation } from '@entity/ManualAssetValuation';
import type { Transaction } from '@entity/Transaction';
import budgetRoutes from '@route/budget';
import expenseGroupRoutes from '@route/expense-group';
import goalRoutes from '@route/goal';
import installmentPlanRoutes from '@route/installment-plan';
import loanRoutes from '@route/loan';
import portfolioRoutes from '@route/portfolio';
import ruleRoutes from '@route/rule';
import { ManualAssetKind } from '@service/manual-asset/manual-asset-types';

type Change = (world: World) => Promise<unknown>;

type Prepared = Awaited<ReturnType<(typeof KEYED_REQUESTS)[string]['request']>>;

interface Refusal {
  body: { code?: string; message?: string };
  status: number;
}

/** The sender's household, where another member owns what the request names: an account with a payment on it, and a house. */
interface World extends KeyedRequestWorld {
  account: Account;
  house: ManualAsset;
  other: Appuser;
  payment: Transaction;
  sql: (statement: string, params?: unknown[]) => Promise<void>;
}

/*
 * Every `stillAllowed` check (`middleware/request-key-access.ts`): a repeat of a request that went
 * through gets the kept answer, until the person can no longer reach what the request named. Then it
 * gets the refusal its handler would give, with nothing of the answer in it.
 */
describe('a repeat is refused once what it names is out of reach', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const clients = Object.entries({
    '/v1/budget': budgetRoutes,
    '/v1/expense-groups': expenseGroupRoutes,
    '/v1/goals': goalRoutes,
    '/v1/installment-plans': installmentPlanRoutes,
    '/v1/loan': loanRoutes,
    '/v1/portfolio': portfolioRoutes,
    '/v1/rule': ruleRoutes,
  }).map(([mount, router]) => [mount, tenantHttp(mount, router, { enqueue: { send: vi.fn(() => Promise.resolve('job')), sendAfter: vi.fn(() => Promise.resolve('job')) } })] as const);

  async function newWorld(): Promise<World & { send: (request: Prepared) => Promise<{ body: unknown; status: number; text: string }> }> {
    const em = db.em();
    const household = await seedHousehold(em);
    const other = await addPartner(em, household);
    const account = await addAccount(em, household, { balance: 1000, name: 'Joint card', owner: other });
    const payment = await addTransaction(em, household, { account, amount: -20, appuser: other, date: new Date('2026-11-01T12:00Z'), merchant: await addMerchant(em, household, 'Corner shop'), status: 'BOOKED' });
    const house = em.create(ManualAsset, { currencyKey: household.currency, isPrivate: false, kind: ManualAssetKind.PROPERTY, name: 'Beach house', ownerAppuserKey: other, tenantKey: household.tenant }, { partial: true });
    em.create(ManualAssetValuation, { manualAssetKey: house, tenantKey: household.tenant, valuationDate: new Date('2026-01-01'), value: 200_000 }, { partial: true });
    await em.flush();
    const portfolio = await seedPortfolio(em, household);
    const post = async (path: string, body: object, key?: string) => {
      const client = clients.find(([mount]) => path.startsWith(mount))?.[1];
      if (!client) throw new Error(`No client for ${path}`);
      const pending = client.as(household.appuser).post(path);
      const { body: answer, status, text } = await (key ? pending.set('Idempotency-Key', key) : pending).send(body);
      return { body: answer as unknown, status, text };
    };
    return {
      account, db, house, household, other, payment, portfolio, post,
      send: ({ body, path }) => post(path, body, 'one-saved-form-key'),
      sql: async (statement, params = []) => { await db.em().execute(`${statement} returning 1`, params); },
    };
  }

  const makePrivate: Change = ({ account, sql }) => sql('update account set is_private = true where account_key = ?', [account.accountKey]);
  const shareToRead: Change = async (world) => {
    await makePrivate(world);
    await addShare(world.db.em(), world.household, world.account, world.household.appuser, 'read');
  };
  const removeBudgetAccess: Change = ({ other, sql }) => sql('update budget set owner_appuser_key = ?', [other.appuserKey]);
  const deleteAll = (table: string): Change => ({ sql }) => sql(`update "${table}" set deleted_at = now()`);
  const giveLoanAway: Change = ({ other, sql }) => sql('update loan set owner_appuser_key = ?', [other.appuserKey]);

  const READ_ONLY: Refusal = { body: { code: 'account_read_only' }, status: 403 };
  const notFound = (message: string): Refusal => ({ body: { message }, status: 404 });

  const prepared = (route: string, patch?: (world: World, body: Prepared['body']) => object) => async (world: World): Promise<Prepared> => {
    const request = await KEYED_REQUESTS[route]?.request(world);
    if (!request) throw new Error(`No request for ${route}`);
    return { body: { ...request.body, ...patch?.(world, request.body) }, path: request.path };
  };

  const settlementOfPayment = prepared('POST /v1/expense-groups/:groupId/settlements', ({ payment }, { fromMemberId, toMemberId }) => ({ fromMemberId: toMemberId, toMemberId: fromMemberId, transactionId: payment.transactionKey }));
  const goalPaysPayment = prepared('POST /v1/goals/:goalKey/fund-transaction', ({ payment }) => ({ transactionKey: payment.transactionKey }));
  const planOnCard = prepared('POST /v1/installment-plans', ({ account }) => ({ accountKey: account.accountKey }));
  const planWithPayment = prepared('POST /v1/installment-plans', ({ account, payment }) => ({ accountKey: account.accountKey, links: [{ installmentNumber: 1, transactionKey: payment.transactionKey }] }));
  const portfolioLinked = prepared('POST /v1/portfolio', ({ account }) => ({ accountLink: { accountId: account.accountKey, mode: 'cash_only' } }));
  const adjustment = prepared('POST /v1/loan/:loanId/adjustments');
  const ratePeriod = prepared('POST /v1/loan/:loanId/rate-periods');
  const trade = prepared('POST /v1/portfolio/:portfolioId/transaction');

  /** What can happen to the payment a request names. */
  const PAYMENT_GONE: [string, Change, Refusal][] = [
    ['was deleted', ({ payment, sql }) => sql('update transaction set deleted_at = now() where transaction_key = ?', [payment.transactionKey]), notFound('Transaction not found')],
    ['expired', ({ household, payment, sql }) => sql('update transaction set transaction_status_key = ? where transaction_key = ?', [household.statuses.EXPIRED.transactionStatusKey, payment.transactionKey]), notFound('Transaction not found')],
    ['is on an account that became private', makePrivate, notFound('Transaction not found')],
    ['is on an account that was deleted', ({ account, sql }) => sql('update account set deleted_at = now() where account_key = ?', [account.accountKey]), notFound('Transaction not found')],
    ['is on an account they may now only view', shareToRead, READ_ONLY],
  ];

  const CASES: [string, (world: World) => Promise<Prepared>, Change, Refusal][] = [
    ['a move in a budget that became another member\'s own', prepared('POST /v1/budget/:budgetKey/:year/:month/move'), removeBudgetAccess, notFound('Budget not found')],
    ['incomes of a budget that became another member\'s own', prepared('POST /v1/budget/:budgetKey/incomes'), removeBudgetAccess, notFound('Budget not found')],
    ['a member of a group that was deleted', prepared('POST /v1/expense-groups/:groupId/members'), deleteAll('expense_group'), notFound('Expense group not found')],
    ['a settlement in a group that was deleted', prepared('POST /v1/expense-groups/:groupId/settlements'), deleteAll('expense_group'), notFound('Expense group not found')],
    ...PAYMENT_GONE.map(([what, change, refusal]): (typeof CASES)[number] => [`a settlement whose transaction ${what}`, settlementOfPayment, change, refusal]),
    ['a payment from a goal that was deleted', goalPaysPayment, deleteAll('goal'), notFound('Goal not found')],
    ...PAYMENT_GONE.map(([what, change, refusal]): (typeof CASES)[number] => [`a goal's payment whose transaction ${what}`, goalPaysPayment, change, refusal]),
    ['a plan on a card that became private', planOnCard, makePrivate, { body: { code: 'not_found' }, status: 404 }],
    ['a plan on a card they may now only view', planOnCard, shareToRead, READ_ONLY],
    ['a plan whose linked payment was deleted', planWithPayment, deleteAll('transaction'), notFound('Transaction not found')],
    ['a loan on an asset that became private', prepared('POST /v1/loan', ({ house }) => ({ securedAssetKey: house.manualAssetKey })), ({ sql }) => sql('update manual_asset set is_private = true'), notFound('Asset not found')],
    ['an adjustment of a loan that is no longer theirs', adjustment, giveLoanAway, notFound('Loan not found')],
    ['an adjustment of a loan that was deleted', adjustment, deleteAll('loan'), notFound('Loan not found')],
    ['a rate of a loan that is no longer theirs', ratePeriod, giveLoanAway, notFound('Loan not found')],
    ['a rate of a loan that was deleted', ratePeriod, deleteAll('loan'), notFound('Loan not found')],
    ['a portfolio linked to an account that became private', portfolioLinked, makePrivate, { body: { code: 'not_found' }, status: 404 }],
    ['a portfolio linked to an account they may now only view', portfolioLinked, shareToRead, READ_ONLY],
    ['a trade in a portfolio that was deleted', trade, deleteAll('portfolio'), notFound('Portfolio not found')],
    ['a trade in a portfolio that was closed', trade, ({ sql }) => sql('update portfolio set closed_at = now()'), notFound('Portfolio not found')],
    ['a rule about an account that became private', prepared('POST /v1/rule', ({ account }) => ({ conditions: [{ field: 'account', operator: 'in', values: [account.accountKey] }] })), makePrivate, { body: { code: 'rule_reference_not_found' }, status: 400 }],
  ];

  it.each(CASES)('%s', async (_name, prepare, change, refusal) => {
    const world = await newWorld();
    const request = await prepare(world);
    const first = await world.send(request);
    expect([200, 201]).toContain(first.status);
    const again = await world.send(request);
    expect({ status: again.status, text: again.text }).toEqual({ status: first.status, text: first.text });

    await change(world);
    const refused = await world.send(request);
    expect(refused).toMatchObject(refusal);
    for (const secret of ['Joint card', 'Corner shop', 'Beach house']) expect(refused.text).not.toContain(secret);
  });

  it('a settlement\'s answer holds what the check keeps back: its account, merchant and amount', async () => {
    const world = await newWorld();
    const { text } = await world.send(await settlementOfPayment(world));
    for (const detail of ['Joint card', 'Corner shop', '20']) expect(text).toContain(detail);
  });
});
