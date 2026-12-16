import { RequestContext } from '@mikro-orm/postgresql';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { TEST_USER_HEADER } from '@app/__tests__/__helpers__/auth-session-double';
import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addPartner, addShare, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { AUTHED_MOUNTS } from '@app/openapi/route-discovery';
import { AccountOwnership } from '@entity/AccountOwnership';
import { AccountShare } from '@entity/AccountShare';
import type { Appuser } from '@entity/Appuser';
import { AppuserAccountPosition } from '@entity/AppuserAccountPosition';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { Goal } from '@entity/Goal';
import { GoalAccountLink } from '@entity/GoalAccountLink';
import { Portfolio, PortfolioAccountBalanceMode } from '@entity/Portfolio';
import { Transaction } from '@entity/Transaction';
import { TransactionOCRImport } from '@entity/TransactionOCRImport';
import { TransactionTemplate, TransactionTemplateDirection } from '@entity/TransactionTemplate';
import { TransactionType } from '@entity/TransactionType';
import { errorHandler } from '@middleware/error-handler';
import { authedTenant } from '@middleware/stacks';
import { budgetMonthOf } from '@service/budget/budget-period';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';

/*
 * Records that name an account: a transaction template, a receipt scan, a portfolio's link, a goal's
 * link, a card's settings, ownership shares, a transfer's destination and a member's account order.
 * They were made while the member could see the account, and then the account left their sight in
 * one of three ways: it is another member's private account they were never given, its share was
 * taken back (the row deleted, as the API does), or it is an account of another household. From
 * then on no answer names the account, and nothing the member does reaches it: every read leaves
 * it out (or is a 404 when it is about the account), every write to it is refused.
 *
 * The account and the other household's member carry a marker name, so any answer that names them
 * is caught; while the account is shared with the member the marker is in their answers, so its
 * absence means something.
 */
const MARKER = 'SENTINELREFERENCE';

type Way = 'another household' | 'never shared' | 'share removed';
const WAYS: Way[] = ['never shared', 'share removed', 'another household'];

describe('a record that names an account the member can no longer see', () => {
  const db = useTestDatabase();
  beforeEach(() => {
    DI.em = db.orm.em;
  });

  async function app() {
    const server = express();
    server.use((_req, _res, next) => {
      RequestContext.create(db.orm.em, next);
    });
    server.use(express.json());
    for (const [mount, load] of Object.entries(AUTHED_MOUNTS)) server.use(mount, ...authedTenant(), await load());
    server.use(errorHandler);
    return server;
  }

  const as = (server: express.Express, user: Appuser) => ({
    delete: (path: string) => request(server).delete(path).set(TEST_USER_HEADER, user.externalUserId),
    get: (path: string) => request(server).get(path).set(TEST_USER_HEADER, user.externalUserId),
    patch: (path: string) => request(server).patch(path).set(TEST_USER_HEADER, user.externalUserId),
    post: (path: string) => request(server).post(path).set(TEST_USER_HEADER, user.externalUserId),
    put: (path: string) => request(server).put(path).set(TEST_USER_HEADER, user.externalUserId),
  });

  async function type(name: string): Promise<TransactionType> {
    const em = db.em();
    const found = (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
    return found;
  }

  /**
   * The household (its owner holds the account), the member, and every record naming the account,
   * as they stand when the member can see it (a private account shared with them for writing), or,
   * with `shared: false`, without ever giving the member the account.
   */
  async function seed({ shared = true }: { shared?: boolean } = {}) {
    const em = db.em();
    const household = await seedHousehold(em);
    const member = await addPartner(em, household);
    const account = await addAccount(em, household, { balance: 4321, isPrivate: true, name: `${MARKER} savings` });
    const share = shared ? await addShare(em, household, account, member, 'write') : null;
    const transferOut = await type('TRANSFER_OUT');
    await type('PAYMENT');
    const goal = em.create(Goal, { appuserKey: household.appuser, currencyKey: household.currency, name: 'Holiday', targetAmount: 2000, tenantKey: household.tenant }, { partial: true });
    em.create(GoalAccountLink, { accountKey: account, goalKey: goal, tenantKey: household.tenant }, { partial: true });
    const portfolio = em.create(Portfolio, { accountBalanceMode: PortfolioAccountBalanceMode.INCLUDES_HOLDINGS, currencyKey: household.currency, linkedAccountKey: account, name: 'Shares', portfolioOwnerAppuserKey: household.appuser, tenantKey: household.tenant }, { partial: true });
    const template = em.create(TransactionTemplate, { accountKey: account, direction: TransactionTemplateDirection.OUT, name: 'Rent', ownerAppuserKey: member, position: 0, tenantKey: household.tenant }, { partial: true });
    em.create(CreditCardDetail, { accountKey: account, paymentDueDay: 20, statementCloseDay: 1, tenantKey: household.tenant }, { partial: true });
    em.create(AccountOwnership, { accountKey: account, appuserKey: household.appuser, basisPoints: 5000, tenantKey: household.tenant }, { partial: true });
    em.create(AccountOwnership, { accountKey: account, appuserKey: member, basisPoints: 5000, tenantKey: household.tenant }, { partial: true });
    em.create(AppuserAccountPosition, { accountKey: account, appuserKey: member, position: 0 }, { partial: true });
    const scan = em.create(TransactionOCRImport, { appuserKey: member, fileUrl: '', tenantKey: household.tenant, tokensSpent: 0 }, { partial: true });
    await em.flush();
    // The member's own budget, counting the account's spending in its one line.
    const { budget } = await addBudget(em, { ...household, appuser: member }, { lines: [{ accounts: [account], amount: 300, name: 'Bills', year: new Date().getFullYear() }], name: 'Mine' });
    budget.ownerAppuserKey = member;
    await em.flush();
    // The member's payment from the household's shared account into the account, marked as a transfer to it.
    const transfer = await addTransaction(em, household, { amount: -150, appuser: member, date: new Date('2026-07-10T12:00:00Z'), status: 'BOOKED', type: transferOut });
    transfer.transferDestinationAccountKey = account;
    await em.flush();
    return { account, budget, goal, household, member, portfolio, scan, share, template, transfer };
  }

  type Seeded = Awaited<ReturnType<typeof seed>>;

  /** Take the account out of the member's sight. */
  async function withdraw(way: Way, { account, share }: Seeded) {
    const connection = db.em().getConnection();
    if (way === 'never shared') return;
    if (way === 'share removed') {
      if (share) await db.em().nativeDelete(AccountShare, { accountShareKey: share.accountShareKey }, { filters: false });
      return;
    }
    // Another household's private account, held by its owner, whose name carries the marker.
    const elsewhere = await seedHousehold(db.em());
    await connection.execute('update "appuser" set "first_name" = ? where "appuser_key" = ?', [`${MARKER} neighbour`, elsewhere.appuser.appuserKey]);
    await connection.execute('delete from "account_share" where "account_key" = ?', [account.accountKey]);
    await connection.execute('update "account" set "tenant_key" = ?, "account_owner_appuser_key" = ? where "account_key" = ?', [elsewhere.tenant.tenantKey, elsewhere.appuser.appuserKey, account.accountKey]);
  }

  const names = (body: unknown) => JSON.stringify(body ?? null).includes(MARKER);

  it('names the account while it is shared with the member', async () => {
    const seeded = await seed();
    const member = as(await app(), seeded.member);

    expect(names((await member.get('/v1/transaction-template')).body)).toBe(true);
    expect(names((await member.get(`/v1/portfolio/${seeded.portfolio.portfolioKey}`)).body)).toBe(true);
    expect(names((await member.get(`/v1/goals/${seeded.goal.goalKey}`)).body)).toBe(true);
    expect(names((await member.get('/v1/account/transaction')).body)).toBe(true);
    expect(names((await member.get(`/v1/budget/${seeded.budget.budgetKey}/accounts`)).body)).toBe(true);
    expect((await member.get(`/v1/account/${seeded.account.accountKey}/ownership`)).status).toBe(200);
  });

  it('leaves the transfer as it was when the re-type fails part way', async () => {
    const seeded = await seed();
    await withdraw('share removed', seeded);
    const member = as(await app(), seeded.member);
    // The audit entry is written after the hidden destination is cleared; make it fail there.
    const log = vi.spyOn(TransactionAuditService, 'log').mockRejectedValueOnce(new Error('audit store unavailable'));

    const response = await member.patch(`/v1/account/transaction/${seeded.transfer.transactionKey}`).send({ transactionType: 'PAYMENT' });
    log.mockRestore();

    expect(response.status).toBe(500);
    const stored = await db.em().findOneOrFail(Transaction, { transactionKey: seeded.transfer.transactionKey }, { filters: false, populate: ['transactionTypeKey'] });
    expect({ destination: stored.transferDestinationAccountKey?.accountKey ?? null, type: stored.transactionTypeKey?.name }).toEqual({ destination: seeded.account.accountKey, type: 'TRANSFER_OUT' });
  });

  describe.each(WAYS)('when the account is %s', (way) => {
    async function setup() {
      const seeded = await seed({ shared: way !== 'never shared' });
      await withdraw(way, seeded);
      return { ...seeded, member: as(await app(), seeded.member) };
    }

    it('leaves it out of every read', async () => {
      const { account, budget, goal, member, portfolio } = await setup();

      const templates = await member.get('/v1/transaction-template');
      expect(templates.status).toBe(200);
      expect(templates.body.templates).toEqual([expect.objectContaining({ account: null, name: 'Rent' })]);

      const linked = await member.get(`/v1/portfolio/${portfolio.portfolioKey}`);
      expect(linked.status).toBe(200);
      expect(linked.body.portfolio.accountLink ?? null).toBeNull();

      const goalDetail = await member.get(`/v1/goals/${goal.goalKey}`);
      expect(goalDetail.status).toBe(200);
      expect(goalDetail.body.goal.accountLinks).toEqual([]);

      const budgetAccounts = await member.get(`/v1/budget/${budget.budgetKey}/accounts`);
      expect(budgetAccounts.status).toBe(200);
      expect(budgetAccounts.body.accounts).toEqual([]);

      for (const path of [`/v1/account/${account.accountKey}`, `/v1/account/${account.accountKey}/ownership`, `/v1/account/${account.accountKey}/statements`]) {
        expect({ path, status: (await member.get(path)).status }).toEqual({ path, status: 404 });
      }
      for (const path of ['/v1/transaction-template', '/v1/portfolio', `/v1/portfolio/${portfolio.portfolioKey}`, '/v1/goals', `/v1/goals/${goal.goalKey}`, '/v1/account', '/v1/account/transaction', '/v1/net-worth', '/v1/budget', `/v1/budget/${budget.budgetKey}`]) {
        const response = await member.get(path);
        expect({ names: names(response.body), path }).toEqual({ names: false, path });
      }
    });

    it('refuses every write that would name it or change its data', async () => {
      const { account, budget, goal, household, member, portfolio, scan, template, transfer } = await setup();
      const key = account.accountKey;
      const [line] = await budgetRows(db.em(), budget.budgetKey);

      expect((await member.post('/v1/transaction-template').send({ accountKey: key, direction: 'out', name: 'Again' })).status).toBe(404);
      expect((await member.patch(`/v1/transaction-template/${template.transactionTemplateKey}`).send({ accountKey: key })).status).toBe(404);
      expect((await member.put(`/v1/portfolio/${portfolio.portfolioKey}`).send({ accountLink: { accountId: key, mode: 'cash_only' } })).status).toBe(404);
      expect((await member.post(`/v1/goals/${goal.goalKey}/accounts`).send({ accountKey: key })).status).toBe(404);
      expect((await member.delete(`/v1/goals/${goal.goalKey}/accounts/${key}`)).status).toBe(404);
      expect((await member.put(`/v1/account/${key}/credit-card`).send({ paymentDueDay: 25, statementCloseDay: 5 })).status).toBe(404);
      expect((await member.put(`/v1/account/${key}/ownership`).send([])).status).toBe(404);
      expect((await member.put('/v1/account/order').send({ accountIds: [key, household.account.accountKey] })).status).toBe(400);
      expect((await member.patch(`/v1/budget/${budget.budgetKey}/accounts`).send({ accountKeys: [key] })).status).toBe(400);
      expect((await member.patch(`/v1/budget/${budget.budgetKey}/${line?.budgetTemplateCategoryKey}`).send({ accountKeys: [key] })).status).toBe(400);
      expect((await member.patch(`/v1/account/transaction/${transfer.transactionKey}`).send({ transactionType: 'TRANSFER_OUT', transferDestination: { key, type: 'account' } })).status).toBe(404);
      const confirm = await member.put(`/v1/account/transaction/ocr/${scan.transactionOCRImportKey}/confirm`).send({
        accountId: key,
        settlementAmount: '-12.5',
        settlementCurrencyId: household.currency.currencyKey,
        transactionDate: '2026-07-10',
        transactionTypeId: (await type('PAYMENT')).transactionTypeKey,
      });
      expect(confirm.status).toBe(404);

      const em = db.em();
      await expect(em.count(CreditCardDetail, { accountKey: { accountKey: key } }, { filters: false })).resolves.toBe(1);
      const stored = await em.findOneOrFail(CreditCardDetail, { accountKey: { accountKey: key } }, { filters: false });
      expect({ close: stored.statementCloseDay, due: stored.paymentDueDay }).toEqual({ close: 1, due: 20 });
      await expect(em.count(AccountOwnership, { accountKey: { accountKey: key } }, { filters: false })).resolves.toBe(2);
      await expect(em.count(GoalAccountLink, { accountKey: { accountKey: key }, deletedAt: null }, { filters: false })).resolves.toBe(1);
      await expect(em.count(Transaction, { accountKey: { accountKey: key } }, { filters: false })).resolves.toBe(0);
      expect((await em.findOneOrFail(TransactionOCRImport, { transactionOCRImportKey: scan.transactionOCRImportKey }, { filters: false })).status).toBe('Started');
    });

    it('lets the member keep working on their own records without touching the account', async () => {
      const { account, budget, household, member, portfolio, template, transfer } = await setup();

      expect((await member.patch(`/v1/transaction-template/${template.transactionTemplateKey}`).send({ name: 'Rent, monthly' })).status).toBe(200);
      expect((await member.put(`/v1/portfolio/${portfolio.portfolioKey}`).send({ name: 'Shares, renamed' })).status).toBe(200);
      expect((await member.put('/v1/account/order').send({ accountIds: [household.account.accountKey] })).status).toBe(200);
      expect((await member.patch(`/v1/budget/${budget.budgetKey}/accounts`).send({ accountKeys: [household.account.accountKey] })).status).toBe(200);

      const em = db.em();
      expect((await em.findOneOrFail(TransactionTemplate, { transactionTemplateKey: template.transactionTemplateKey }, { filters: false })).accountKey?.accountKey).toBe(account.accountKey);
      expect((await em.findOneOrFail(Portfolio, { portfolioKey: portfolio.portfolioKey }, { filters: false })).linkedAccountKey?.accountKey).toBe(account.accountKey);
      // The budget keeps counting the account for whoever sees it; the member added theirs beside it
      // from the current month on, and the months before keep what they counted.
      const lines = await budgetRows(em, budget.budgetKey);
      const current = budgetMonthOf(budget, new Date());
      expect(lines.map((row) => row.accounts.getItems().map((linked) => linked.accountKey).sort((a, b) => a - b))).toEqual(
        lines.map((row) => (row.month >= current.month ? [household.account.accountKey, account.accountKey].sort((a, b) => a - b) : [account.accountKey])),
      );

      // The payment stops being a transfer: its destination goes with it, as it does for one in sight.
      expect((await member.patch(`/v1/account/transaction/${transfer.transactionKey}`).send({ transactionType: 'PAYMENT' })).status).toBe(200);
      const retyped = await db.em().findOneOrFail(Transaction, { transactionKey: transfer.transactionKey }, { filters: false, populate: ['transactionTypeKey'] });
      expect({ destination: retyped.transferDestinationAccountKey?.accountKey ?? null, type: retyped.transactionTypeKey?.name }).toEqual({ destination: null, type: 'PAYMENT' });
    });

    it('points a transfer elsewhere without keeping the account as a second destination', async () => {
      const { household, member, transfer } = await setup();
      const other = db.em();
      const elsewhere = other.create(Portfolio, { currencyKey: household.currency, name: 'Broker', portfolioOwnerAppuserKey: household.appuser, tenantKey: household.tenant }, { partial: true });
      await other.flush();

      expect((await member.patch(`/v1/account/transaction/${transfer.transactionKey}`).send({ transferDestination: { key: elsewhere.portfolioKey, type: 'portfolio' } })).status).toBe(200);
      const stored = await db.em().findOneOrFail(Transaction, { transactionKey: transfer.transactionKey }, { filters: false });
      expect({ account: stored.transferDestinationAccountKey?.accountKey ?? null, portfolio: stored.transferDestinationPortfolioKey?.portfolioKey ?? null }).toEqual({ account: null, portfolio: elsewhere.portfolioKey });
    });

    it('keeps a portfolio link another member holds, and drops one to another household without naming anyone there', async () => {
      const { member, portfolio } = await setup();

      const unlink = await member.put(`/v1/portfolio/${portfolio.portfolioKey}`).send({ accountLink: null });

      expect(names(unlink.body)).toBe(false);
      expect(unlink.status).toBe(way === 'another household' ? 200 : 403);
    });
  });
});
