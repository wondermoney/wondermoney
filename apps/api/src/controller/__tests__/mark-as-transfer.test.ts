import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import type { EntityManager } from '@mikro-orm/postgresql';

import { addAccount, addCategory, addPartner, addShare, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import type { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { Category } from '@entity/Category';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Goal } from '@entity/Goal';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { Portfolio } from '@entity/Portfolio';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import { getCashflowReport } from '@service/reports/cashflow.service';
import { getSpendingByCategoryReport } from '@service/reports/spendingByCategory.service';
import { lockTransferMatching, reconcileTransfers } from '@service/transaction/transfer-matching.service';
import { getRef } from '@utils/em-helpers';
import { reportFiltersSchema } from '@validators/reports';

/*
 * A payment to a broker, or to an account outside WonderMoney, has no counterpart row, so transfer
 * matching cannot see it is a transfer. The user can say so: they re-type it as a transfer, and
 * optionally say where the money went (another account, a portfolio or a goal). The row then leaves
 * spending, and transfer matching never types it back.
 */
describe('marking a transaction as a transfer', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  const JULY_10 = new Date('2026-07-10T12:00:00Z');
  let sequence = 0;

  async function type(em: EntityManager, name: string): Promise<TransactionType> {
    return (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
  }

  async function households() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const types = { DEPOSIT: await type(em, 'DEPOSIT'), PAYMENT: await type(em, 'PAYMENT'), TRANSFER_IN: await type(em, 'TRANSFER_IN'), TRANSFER_OUT: await type(em, 'TRANSFER_OUT') };
    await em.flush();
    const partner = await addPartner(em, owner);
    const savings = await addAccount(em, owner, { name: 'Savings' });
    const partnerPrivate = await addAccount(em, owner, { isPrivate: true, name: 'Partner private', owner: partner });
    const portfolio = em.create(Portfolio, { currencyKey: owner.currency, name: 'Broker', portfolioOwnerAppuserKey: owner.appuser, tenantKey: owner.tenant }, { partial: true });
    const goal = em.create(Goal, { appuserKey: owner.appuser, currencyKey: owner.currency, name: 'House deposit', targetAmount: 20000, tenantKey: owner.tenant }, { partial: true });
    const neighbour = await seedHousehold(em);
    const theirPortfolio = em.create(Portfolio, { currencyKey: neighbour.currency, name: 'Theirs', portfolioOwnerAppuserKey: neighbour.appuser, tenantKey: neighbour.tenant }, { partial: true });
    await em.flush();
    const groceries = await addCategory(em, owner, 'Groceries');
    return { goal, groceries, neighbour, owner, partner, partnerPrivate, portfolio, savings, theirPortfolio, types };
  }

  /** A row as bank sync stores it: PAYMENT for money out, DEPOSIT for money in. */
  async function synced(household: Household, input: { account?: Account; amount: number; date?: Date }, types: Awaited<ReturnType<typeof households>>['types']) {
    return addTransaction(db.em(), household, { account: input.account, amount: input.amount, date: input.date ?? JULY_10, enableBankingTransactionId: `eb-${++sequence}`, status: 'BOOKED', type: input.amount < 0 ? types.PAYMENT : types.DEPOSIT });
  }

  const patch = (user: Appuser, transactionKey: number, body: Record<string, unknown>) => http.as(user).patch(`/v1/account/transaction/${transactionKey}`).send(body);
  const stored = (transactionKey: number) => db.em().findOneOrFail(Transaction, { transactionKey }, { filters: false, populate: ['transactionTypeKey', 'transferCounterpartKey'] });
  const reconcile = (tenantKey: number) => reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'transfer-matching', tenantKey });

  describe('adding the other half to a manual account', () => {
    const pair = (key: number, amount?: number) => ({
      transactionType: 'TRANSFER_OUT',
      transferDestination: { key, type: 'account' },
      transferIncoming: amount === undefined ? {} : { amount },
    });
    const incoming = (account: Account) => db.em().find(Transaction, { accountKey: account, deletedAt: null }, { filters: false, populate: ['transactionTypeKey', 'settlementCurrencyKey'] });
    const balance = async (account: Account) => Number((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance);
    const manual = (owner: Household, type: TransactionType) => addTransaction(db.em(), owner, { amount: -42, date: JULY_10, status: 'BOOKED', type });

    it('adds a booked incoming transfer once, even on a retry, and keeps both sides out of spending', async () => {
      const { owner, savings, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      const send = () => patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      await send();
      await send();
      await reconcile(owner.tenant.tenantKey);

      const rows = await incoming(savings);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        settlementAmount: 42, transactionDate: JULY_10, transactionTypeKey: { name: 'TRANSFER_IN' }, transferCounterpartKey: { transactionKey: payment.transactionKey },
      });
      expect(await stored(payment.transactionKey)).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_OUT' }, transferCounterpartKey: { transactionKey: rows[0]?.transactionKey } });
      expect(await balance(savings)).toBe(42);
      const report = await getSpendingByCategoryReport({ filters: reportFiltersSchema.parse({ fromDate: '2026-07-01T00:00:00Z', toDate: '2026-07-31T23:59:59Z' }), tenant: owner.tenant, user: owner.appuser });
      expect(report.data).toHaveLength(0);
    });

    it('reuses an existing deposit and never offers to delete it as a generated entry', async () => {
      const { owner, savings, types } = await households();
      const payment = await synced(owner, { amount: -42 }, types);
      const deposit = await addTransaction(db.em(), owner, { account: savings, amount: 42, date: JULY_10, status: 'BOOKED', type: types.DEPOSIT });
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      expect(await incoming(savings)).toHaveLength(1);
      expect((await stored(deposit.transactionKey)).transferCounterpartKey?.transactionKey).toBe(payment.transactionKey);
      expect((await stored(deposit.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_IN');
      await patch(owner.appuser, payment.transactionKey, { transactionType: 'PAYMENT' }).expect(200);
      expect((await stored(deposit.transactionKey)).transactionTypeKey?.name).toBe('DEPOSIT');
    });

    const preview = (user: Appuser, payment: Transaction, account: Account) =>
      http.as(user).get(`/v1/account/transaction/${payment.transactionKey}/transfer-preview`).query({ accountKey: account.accountKey });

    it.skipIf(!process.env['TEST_POSTGRES_URL'])('serializes simultaneous retries and suppresses further offers', async () => {
      const { owner, savings, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      const send = () => patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      await Promise.all([send(), send()]);
      expect(await incoming(savings)).toHaveLength(1);
      expect(await balance(savings)).toBe(42);
      await preview(owner.appuser, payment, savings).expect(200, { kind: 'unavailable' });
    });

    it('preserves a previously marked incoming transfer when undoing the outgoing one', async () => {
      const { owner, savings, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      const entry = await addTransaction(db.em(), owner, { account: savings, amount: 42, date: JULY_10, status: 'BOOKED', type: types.TRANSFER_IN });
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      expect((await stored(entry.transactionKey)).transferCounterpartKey?.transactionKey).toBe(payment.transactionKey);
      await patch(owner.appuser, payment.transactionKey, { transactionType: 'PAYMENT' }).expect(200);
      expect((await stored(entry.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_IN');
    });

    it('previews the rate on the payment date, allowing the actual amount to override it', async () => {
      const { owner, types } = await households();
      const em = db.em();
      const usd = await currencyFor(em, 'USD');
      const destination = await addAccount(em, owner, { currency: usd });
      const payment = await manual(owner, types.PAYMENT);
      em.create(ExchangeRate, { date: new Date('2026-07-10'), fromCurrency: owner.currency, rate: 1.25, toCurrency: usd }, { partial: true });
      await em.flush();
      await preview(owner.appuser, payment, destination).expect(200, { amount: 52.5, currency: 'USD', differentCurrency: true, kind: 'manual' });
      await patch(owner.appuser, payment.transactionKey, pair(destination.accountKey, 52)).expect(200);
      expect(await balance(destination)).toBe(52);
    });

    it('never adds a row to a bank-connected account', async () => {
      const { owner, types } = await households();
      const em = db.em();
      const bank = await addAccount(em, owner);
      bank.nordigenRequisitionKey = em.create(NordigenRequisition, {
        appuserKey: owner.appuser, expiresAt: JULY_10, internalReference: 'bank', requisitionId: 'bank', status: NordigenRequisitionStatus.LN, tenantKey: owner.tenant,
      }, { partial: true });
      await em.flush();
      const payment = await manual(owner, types.PAYMENT);
      await preview(owner.appuser, payment, bank).expect(200, { kind: 'bank' });
      await patch(owner.appuser, payment.transactionKey, pair(bank.accountKey)).expect(400);
      expect(await incoming(bank)).toHaveLength(0);
      expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
    });

    it('requires a decision before redirecting the payment to another destination', async () => {
      const { goal, owner, savings, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      const redirect = { transferDestination: { key: goal.goalKey, type: 'goal' } };
      await patch(owner.appuser, payment.transactionKey, redirect).expect(409);
      await patch(owner.appuser, payment.transactionKey, { ...redirect, pairedEntry: 'delete' }).expect(200);
      expect(await balance(savings)).toBe(0);
      expect((await stored(payment.transactionKey)).transferDestinationGoalKey?.goalKey).toBe(goal.goalKey);
    });

    it('says so before saving, and never duplicates or silently retypes a hidden deposit', async () => {
      const { owner, savings, types } = await households();
      const em = db.em();
      const payment = await addTransaction(em, owner, { amount: -42, date: JULY_10, status: 'BOOKED', type: types.PAYMENT });
      const deposit = await addTransaction(em, owner, { account: savings, amount: 42, date: JULY_10, status: 'BOOKED', type: types.DEPOSIT });
      payment.hidden = true;
      deposit.hidden = true;
      await em.flush();
      await preview(owner.appuser, payment, savings).expect(200, { kind: 'review' });
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(409);
      expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
      expect(await incoming(savings)).toHaveLength(1);
      expect(await stored(deposit.transactionKey)).toMatchObject({ hidden: true, transactionTypeKey: { name: 'DEPOSIT' } });
    });

    it('refuses ambiguous deposits without changing the source', async () => {
      const { owner, savings, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      for (let i = 0; i < 2; i += 1) await addTransaction(db.em(), owner, { account: savings, amount: 42, date: JULY_10, status: 'BOOKED', type: types.DEPOSIT });
      await preview(owner.appuser, payment, savings).expect(200, { kind: 'review' });
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(409);
      expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
      expect(await incoming(savings)).toHaveLength(2);
    });

    it('requires an amount without an exchange rate and keeps a person-entered cross-currency pair', async () => {
      const { owner, types } = await households();
      const usd = await currencyFor(db.em(), 'USD');
      const destination = await addAccount(db.em(), owner, { currency: usd });
      const payment = await manual(owner, types.PAYMENT);
      await patch(owner.appuser, payment.transactionKey, pair(destination.accountKey)).expect(400);
      expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
      expect(await incoming(destination)).toHaveLength(0);
      await patch(owner.appuser, payment.transactionKey, pair(destination.accountKey, 52.50)).expect(200);
      await reconcile(owner.tenant.tenantKey);
      expect(await balance(destination)).toBe(52.50);
      expect((await stored(payment.transactionKey)).transferExchangeRate).toBe(1.25);
      expect((await incoming(destination))[0]).toMatchObject({ settlementCurrencyKey: { code: 'USD' }, transferCounterpartKey: { transactionKey: payment.transactionKey } });
    });

    it('refuses a read-only, invisible or foreign account and rolls back the payment', async () => {
      const { neighbour, owner, partnerPrivate, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      for (const account of [partnerPrivate, neighbour.account]) await patch(owner.appuser, payment.transactionKey, pair(account.accountKey)).expect(404);
      await addShare(db.em(), owner, partnerPrivate, owner.appuser);
      await patch(owner.appuser, payment.transactionKey, pair(partnerPrivate.accountKey)).expect(403);
      expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
      expect(await incoming(partnerPrivate)).toHaveLength(0);
    });

    describe('says with a code why a destination was refused', () => {
      const MISSING = 2_000_000_000;
      const answer = ({ body, status }: { body: unknown; status: number }) => ({ body, status });

      it('when matching already linked the transfer', async () => {
        const { owner, savings, types } = await households();
        const elsewhere = await addAccount(db.em(), owner, { name: 'Emergency fund' });
        const payment = await synced(owner, { amount: -42 }, types);
        await synced(owner, { account: savings, amount: 42 }, types);
        await reconcile(owner.tenant.tenantKey);

        for (const account of [savings, elsewhere]) {
          expect(answer(await patch(owner.appuser, payment.transactionKey, pair(account.accountKey)))).toEqual({ body: { code: 'transfer_already_linked', message: 'This transfer is already linked' }, status: 409 });
        }
        expect(await incoming(elsewhere)).toHaveLength(0);
        // Without the incoming side, the destination is saved.
        await patch(owner.appuser, payment.transactionKey, { transferDestination: { key: elsewhere.accountKey, type: 'account' } }).expect(200);
      });

      it('when the account was closed or connected to a bank', async () => {
        const { owner, savings, types } = await households();
        const em = db.em();
        const bank = await addAccount(em, owner, { name: 'Bank account' });
        bank.nordigenRequisitionKey = em.create(NordigenRequisition, {
          appuserKey: owner.appuser, expiresAt: JULY_10, internalReference: 'bank', requisitionId: 'bank', status: NordigenRequisitionStatus.LN, tenantKey: owner.tenant,
        }, { partial: true });
        await em.flush();
        await db.em().nativeUpdate(Account, { accountKey: savings.accountKey }, { closed: true }, { filters: false });
        const payment = await manual(owner, types.PAYMENT);

        for (const account of [savings, bank]) {
          expect(answer(await patch(owner.appuser, payment.transactionKey, pair(account.accountKey)))).toEqual({ body: { code: 'transfer_destination_not_manual', message: 'Choose an open manual account' }, status: 400 });
        }
        expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
      });

      it('the same for an account that does not exist as for one that is private to somebody else', async () => {
        const { neighbour, owner, partner, types } = await households();
        const hidden = await addAccount(db.em(), owner, { isPrivate: true, name: 'Private to the owner' });
        const deleted = await addAccount(db.em(), owner, { name: 'Deleted' });
        await db.em().nativeUpdate(Account, { accountKey: deleted.accountKey }, { deletedAt: new Date() }, { filters: false });
        const payment = await manual(owner, types.PAYMENT);
        // One that already went to the private account, which must not show either.
        const linked = await manual(owner, types.PAYMENT);
        await patch(owner.appuser, linked.transactionKey, pair(hidden.accountKey)).expect(200);

        const notFound = { body: { code: 'transfer_destination_not_found', message: 'Transfer destination not found' }, status: 404 };
        for (const key of [MISSING, hidden.accountKey, neighbour.account.accountKey, deleted.accountKey]) {
          const { transactionType, transferDestination } = pair(key);
          for (const { transactionKey } of [payment, linked]) {
            expect(answer(await http.as(partner).get(`/v1/account/transaction/${transactionKey}/transfer-preview`).query({ accountKey: key }))).toEqual(notFound);
            expect(answer(await patch(partner, transactionKey, pair(key)))).toEqual(notFound);
            expect(answer(await patch(partner, transactionKey, { transactionType, transferDestination }))).toEqual(notFound);
          }
        }
        // The one who can see it is not refused.
        await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: hidden.accountKey, type: 'account' } }).expect(200);
      });

      it.each(['goal', 'portfolio'] as const)('the same for a %s that does not exist as for another household\'s', async (type) => {
        const { neighbour, owner, theirPortfolio, types } = await households();
        const theirGoal = db.em().create(Goal, { appuserKey: neighbour.appuser, currencyKey: neighbour.currency, name: 'Theirs', targetAmount: 100, tenantKey: neighbour.tenant }, { partial: true });
        await db.em().persist(theirGoal).flush();
        const payment = await manual(owner, types.PAYMENT);

        for (const key of [MISSING, type === 'goal' ? theirGoal.goalKey : theirPortfolio.portfolioKey]) {
          expect(answer(await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key, type } }))).toEqual({
            body: { code: 'transfer_destination_not_found', message: 'Transfer destination not found' }, status: 404,
          });
        }
      });
    });

    it('links private and shared sides without exposing the private account to another member', async () => {
      const { owner, partner, types } = await households();
      const privateAccount = await addAccount(db.em(), owner, { isPrivate: true, name: 'Private destination' });
      const payment = await manual(owner, types.PAYMENT);
      await patch(owner.appuser, payment.transactionKey, pair(privateAccount.accountKey)).expect(200);
      await reconcile(owner.tenant.tenantKey);
      expect((await stored(payment.transactionKey)).transferCounterpartKey).toBeDefined();
      const listed = await http.as(partner).get('/v1/account/transaction').expect(200);
      expect(listed.body.transactions).toContainEqual(expect.objectContaining({ transactionKey: payment.transactionKey, transferDestination: null }));
      expect(JSON.stringify(listed.body)).not.toContain('Private destination');
      await patch(partner, payment.transactionKey, { pairedEntry: 'delete', transactionType: 'PAYMENT' }).expect(200);
      expect(await balance(privateAccount)).toBe(42);
      expect(await incoming(privateAccount)).toHaveLength(1);
    });

    it('stores no text on the added entry, and never says where it came from to a member who cannot see that account', async () => {
      const { owner, partner, savings, types } = await households();
      const privateAccount = await addAccount(db.em(), owner, { isPrivate: true, name: 'Private source' });
      const payment = await addTransaction(db.em(), owner, { account: privateAccount, amount: -42, date: JULY_10, status: 'BOOKED', type: types.PAYMENT });
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      const [entry] = await incoming(savings);
      expect(entry?.description ?? null).toBeNull();

      const list = await http.as(partner).get('/v1/account/transaction').expect(200);
      const rows = list.body.transactions as { transactionKey: number }[];
      expect(rows.map((row) => row.transactionKey)).not.toContain(payment.transactionKey);
      // The type is all a client gets, so it can only call the row an incoming transfer.
      expect(rows.find((row) => row.transactionKey === entry?.transactionKey)).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_IN' }, transferDestination: null });
      const recent = await http.as(partner).get(`/v1/account/${savings.accountKey}/recent-transactions`).expect(200);
      expect(recent.body.transactions).toEqual([expect.objectContaining({ amount: 42, displayName: null, transfer: true })]);
      const history = await http.as(partner).get(`/v1/account/transaction/${entry?.transactionKey}/history`).expect(200);
      for (const body of [list.body, recent.body, history.body]) expect(JSON.stringify(body)).not.toContain('Private source');
    });

    it.each(['keep', 'delete'])('asks on undo before acting on the incoming entry (%s)', async (pairedEntry) => {
      const { owner, savings, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      await patch(owner.appuser, payment.transactionKey, { transactionType: 'PAYMENT' }).expect(409);
      expect(await balance(savings)).toBe(42);
      await patch(owner.appuser, payment.transactionKey, { pairedEntry, transactionType: 'PAYMENT' }).expect(200);
      expect(await balance(savings)).toBe(pairedEntry === 'keep' ? 42 : 0);
      expect(await incoming(savings)).toHaveLength(pairedEntry === 'keep' ? 1 : 0);
    });

    it('requires an explicit answer before deleting either side along with the other', async () => {
      const { owner, savings, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      const remove = () => http.as(owner.appuser).delete(`/v1/account/transaction/${payment.transactionKey}`);
      // Not a 409, which released phone apps take for a transaction the bank sent.
      expect((await remove().expect(400)).body).toMatchObject({ code: 'transfer_decision_required' });
      expect(await incoming(savings)).toHaveLength(1);
      await remove().query({ pairedEntry: 'delete' }).expect(204);
      expect(await incoming(savings)).toHaveLength(0);
      expect(await balance(savings)).toBe(0);
    });

    /** The link as stored: an entity read under a member's view shows none to an account they cannot see. */
    const link = async (row: Transaction | undefined) => {
      const [found] = await db.em().getConnection().execute<{ rate: null | string; role: null | string; to: null | number }[]>(
        'select transfer_counterpart_key as "to", manual_transfer_role as role, transfer_exchange_rate as rate from "transaction" where transaction_key = ?', [row?.transactionKey ?? 0],
      );
      return { ...found, rate: found?.rate == null ? null : Number(found.rate) };
    };
    const UNLINKED = { rate: null, role: null, to: null };
    const remove = (user: Appuser, transactionKey: number, pairedEntry?: string) =>
      http.as(user).delete(`/v1/account/transaction/${transactionKey}`).query(pairedEntry ? { pairedEntry } : {});
    const removeMany = (user: Appuser, transactionIds: number[], pairedEntry?: string) =>
      http.as(user).delete('/v1/account/transaction').send({ transactionIds, ...(pairedEntry && { pairedEntry }) });
    const deposit = (owner: Household, account: Account, type: TransactionType, day: string, amount = 42) =>
      addTransaction(db.em(), owner, { account, amount, currency: account.currencyKey, date: new Date(`${day}T09:00:00Z`), status: 'BOOKED', type });

    describe('with one side on an account the other member cannot see', () => {
      it('lets the owner add the incoming side again after another member deleted it', async () => {
        const { owner, partner, savings, types } = await households();
        const hidden = await addAccount(db.em(), owner, { isPrivate: true, name: 'Private source' });
        const payment = await addTransaction(db.em(), owner, { account: hidden, amount: -42, date: JULY_10, status: 'BOOKED', type: types.PAYMENT });
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        const [added] = await incoming(savings);

        await remove(partner, added?.transactionKey ?? 0).expect(204);

        expect(await link(added)).toEqual(UNLINKED);
        expect(await link(payment)).toEqual(UNLINKED);
        // Turned off and on again, as the form sends it.
        await patch(owner.appuser, payment.transactionKey, { transactionType: 'PAYMENT' }).expect(200);
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        const rows = await incoming(savings);
        expect(rows).toHaveLength(1);
        expect(await link(payment)).toMatchObject({ role: 'outgoing', to: rows[0]?.transactionKey });
        expect(await balance(savings)).toBe(42);
      });

      async function pairedWithPrivate() {
        const world = await households();
        const { owner, types } = world;
        const em = db.em();
        const usd = await currencyFor(em, 'USD');
        const hidden = await addAccount(em, owner, { currency: usd, isPrivate: true, name: 'Private destination' });
        const payment = await manual(owner, types.PAYMENT);
        await patch(owner.appuser, payment.transactionKey, pair(hidden.accountKey, 52.5)).expect(200);
        const [added] = await incoming(hidden);
        return { ...world, added, hidden, payment };
      }

      it('clears both sides when that member undoes the transfer, and leaves the private entry alone', async () => {
        const { added, hidden, partner, payment } = await pairedWithPrivate();
        await patch(partner, payment.transactionKey, { transactionType: 'PAYMENT' }).expect(200);
        expect(await link(payment)).toEqual(UNLINKED);
        expect(await link(added)).toEqual(UNLINKED);
        expect((await stored(added!.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_IN');
        expect(await balance(hidden)).toBe(52.5);
      });

      it('answers that member as for a payment with no link, and frees the private entry', async () => {
        const { added, hidden, owner, partner, payment, savings, types } = await pairedWithPrivate();
        const plain = await addTransaction(db.em(), owner, { amount: -42, date: JULY_10, status: 'BOOKED', type: types.TRANSFER_OUT });
        const next = await addAccount(db.em(), owner, { name: 'Next' });
        const answers = async (row: Transaction, account: Account) => {
          const shown = await preview(partner, row, account).expect(200);
          const saved = await patch(partner, row.transactionKey, pair(account.accountKey));
          const { settlementAmount, transferDestination, transferDirection, type } = saved.body;
          return { saved: { settlementAmount, status: saved.status, transferDestination: transferDestination?.type, transferDirection, type }, shown: shown.body };
        };

        const linked = await answers(payment, savings);

        expect(linked).toEqual(await answers(plain, next));
        expect(linked).toMatchObject({ saved: { status: 200 }, shown: { amount: 42, currency: 'EUR', kind: 'manual' } });
        const [second] = await incoming(savings);
        expect(await link(payment)).toEqual({ rate: null, role: 'outgoing', to: second?.transactionKey });
        expect(await link(added)).toEqual(UNLINKED);
        expect(await balance(hidden)).toBe(52.5);
      });

      describe('that was a deposit before', () => {
        async function matchedPrivate() {
          const world = await households();
          const { owner, types } = world;
          const hidden = await addAccount(db.em(), owner, { isPrivate: true, name: 'Private destination' });
          const own = await deposit(owner, hidden, types.DEPOSIT, '2026-07-10');
          const payment = await manual(owner, types.PAYMENT);
          await patch(owner.appuser, payment.transactionKey, pair(hidden.accountKey)).expect(200);
          expect((await stored(own.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_IN');
          return { ...world, hidden, own, payment };
        }

        it.each(['redirects', 'undoes', 'deletes'] as const)('gives the deposit back when that member %s the transfer, and says nothing of it', async (action) => {
          const { hidden, own, owner, partner, payment, savings, types } = await matchedPrivate();
          const plain = await addTransaction(db.em(), owner, { amount: -42, date: JULY_10, status: 'BOOKED', type: types.TRANSFER_OUT });
          const next = await addAccount(db.em(), owner, { name: 'Savings' });
          const act = async (row: Transaction, account: Account) => {
            const answer = action === 'deletes'
              ? await http.as(partner).delete(`/v1/account/transaction/${row.transactionKey}`)
              : await patch(partner, row.transactionKey, action === 'undoes' ? { transactionType: 'PAYMENT' } : pair(account.accountKey));
            // Everything but what tells the two payments apart.
            const body = JSON.stringify(answer.body).replaceAll(/"(transactionKey|key)":\d+/g, '"$1":0').replaceAll(/Transaction \d+/g, 'Transaction').replaceAll(/"balance":[^,}]+/g, '"balance":0');
            return { body, status: answer.status };
          };

          expect(await act(payment, savings)).toEqual(await act(plain, next));

          expect((await stored(own.transactionKey)).transactionTypeKey?.name).toBe('DEPOSIT');
          expect(await link(own)).toEqual(UNLINKED);
          expect(await incoming(hidden)).toHaveLength(1);
        });
      });

      it('answers a member who may only read the other side the same way', async () => {
        const { added, hidden, owner, partner, payment, savings } = await pairedWithPrivate();
        await addShare(db.em(), owner, hidden, partner);
        await preview(partner, payment, savings).expect(200, { amount: 42, currency: 'EUR', differentCurrency: false, kind: 'manual' });
        await patch(partner, payment.transactionKey, pair(savings.accountKey)).expect(200);
        expect(await link(added)).toEqual(UNLINKED);
        expect(await incoming(hidden)).toHaveLength(1);
      });

      it('redirects a pair matching found, when they may only read its other side, and frees that side', async () => {
        const { owner, partner, savings, types } = await households();
        const em = db.em();
        const from = await addAccount(em, owner, { isPrivate: true, name: 'Shared to change' });
        const to = await addAccount(em, owner, { isPrivate: true, name: 'Shared to read' });
        await addShare(em, owner, from, partner, 'write');
        await addShare(em, owner, to, partner);
        const [sent, received] = [await synced(owner, { account: from, amount: -42 }, types), await synced(owner, { account: to, amount: 42 }, types)];
        await reconcile(owner.tenant.tenantKey);
        expect((await link(sent)).to).toBe(received.transactionKey);

        await preview(partner, sent, savings).expect(200, { amount: 42, currency: 'EUR', differentCurrency: false, kind: 'manual' });
        await patch(partner, sent.transactionKey, pair(savings.accountKey)).expect(200);

        expect((await link(sent)).to).toBe((await incoming(savings))[0]?.transactionKey);
        expect(await link(received)).toEqual(UNLINKED);
        expect((await stored(received.transactionKey)).transactionTypeKey?.name).toBe('DEPOSIT');
      });

      it('gives that side its type back also when it is dated further away than matching looks', async () => {
        const { owner, partner, savings, types } = await households();
        const em = db.em();
        const from = await addAccount(em, owner, { isPrivate: true, name: 'Shared to change' });
        const to = await addAccount(em, owner, { isPrivate: true, name: 'Shared to read' });
        await addShare(em, owner, from, partner, 'write');
        await addShare(em, owner, to, partner);
        const [sent, received] = [await synced(owner, { account: from, amount: -42 }, types), await synced(owner, { account: to, amount: 42, date: new Date('2026-07-20T12:00:00Z') }, types)];
        for (const [row, other, side] of [[sent, received, types.TRANSFER_OUT], [received, sent, types.TRANSFER_IN]] as const) {
          await em.nativeUpdate(Transaction, { transactionKey: row.transactionKey }, { transactionTypeKey: side, transferCounterpartKey: getRef(em, Transaction, other.transactionKey) }, { filters: false });
        }
        expect((await link(sent)).to).toBe(received.transactionKey);

        await patch(partner, sent.transactionKey, pair(savings.accountKey)).expect(200);

        expect(await link(received)).toEqual(UNLINKED);
        expect((await stored(received.transactionKey)).transactionTypeKey?.name).toBe('DEPOSIT');
      });

      it('never takes a deposit that is already the other side of a transfer they cannot see', async () => {
        const { owner, partner, savings, types } = await households();
        const hidden = await addAccount(db.em(), owner, { isPrivate: true, name: 'Private source' });
        const theirs = await addTransaction(db.em(), owner, { account: hidden, amount: -42, date: JULY_10, status: 'BOOKED', type: types.PAYMENT });
        await patch(owner.appuser, theirs.transactionKey, pair(savings.accountKey)).expect(200);
        const [first] = await incoming(savings);
        const payment = await manual(owner, types.PAYMENT);

        await patch(partner, payment.transactionKey, pair(savings.accountKey)).expect(200);

        expect((await link(first)).to).toBe(theirs.transactionKey);
        expect(await incoming(savings)).toHaveLength(2);
      });

      it.each([false, true])('survives that member\'s edits, which match again (another match around: %s)', async (another) => {
        const { added, groceries, owner, partner, payment, savings, types } = await pairedWithPrivate();
        const before = [await link(payment), await link(added)];
        // Would pair with the payment if it looked unlinked.
        const others = another ? [await deposit(owner, savings, types.TRANSFER_IN, '2026-07-10')] : [];
        const [sent, received] = [await synced(owner, { amount: -7 }, types), await synced(owner, { account: savings, amount: 7 }, types)];

        await patch(partner, payment.transactionKey, { categoryKey: String(groceries.categoryKey) }).expect(200);

        expect([await link(payment), await link(added)]).toEqual(before);
        expect(before[0]).toEqual({ rate: 1.25, role: 'outgoing', to: added?.transactionKey });
        expect(await Promise.all(others.map((other) => link(other)))).toEqual(others.map(() => UNLINKED));
        // The rest of the household's rows still match.
        expect((await link(sent)).to).toBe(received.transactionKey);
      });
    });

    it('pairs again in one step once the account it went to is deleted', async () => {
      const { owner, savings, types } = await households();
      const next = await addAccount(db.em(), owner, { name: 'Next' });
      const payment = await manual(owner, types.PAYMENT);
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      const [old] = await incoming(savings);
      const shop = await synced(owner, { amount: -42, date: new Date('2026-07-11T12:00:00Z') }, types);
      await http.as(owner.appuser).delete(`/v1/account/${savings.accountKey}`).expect(200);

      await preview(owner.appuser, payment, next).expect(200, { amount: 42, currency: 'EUR', differentCurrency: false, kind: 'manual' });
      await patch(owner.appuser, payment.transactionKey, pair(next.accountKey)).expect(200);

      expect(await link(payment)).toMatchObject({ role: 'outgoing', to: (await incoming(next))[0]?.transactionKey });
      // The entry left on the deleted account is nobody's other side, now or in a later run.
      await reconcile(owner.tenant.tenantKey);
      expect(await link(old)).toEqual(UNLINKED);
      expect(await link(shop)).toEqual(UNLINKED);
      expect((await stored(shop.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
    });

    it.each(['PENDING', 'EXPIRED'] as const)('offers nothing for a payment that is %s, and still marks it', async (status) => {
      const { owner, savings, types } = await households();
      const payment = await addTransaction(db.em(), owner, { amount: -42, date: JULY_10, enableBankingTransactionId: 'pending-1', status, type: types.PAYMENT });
      await preview(owner.appuser, payment, savings).expect(200, { kind: 'unavailable' });
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(400);
      expect(await incoming(savings)).toHaveLength(0);
      expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');

      const { transferIncoming: _none, ...mark } = pair(savings.accountKey);
      await patch(owner.appuser, payment.transactionKey, mark).expect(200);
      expect(await stored(payment.transactionKey)).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestinationAccountKey: { accountKey: savings.accountKey } });
    });

    describe('with a deposit there that is something else', () => {
      /** The built-in Income category, or a household's own under it: `reason` says who put the deposit there. */
      async function income(owner: Household, row: Transaction, reason: null | string, source = Source.USER) {
        const em = db.em();
        const root = (await em.findOne(Category, { isSystemCategory: true, name: 'INCOME' }, { filters: false }))
          ?? em.create(Category, { bgColor: '#000', isSystemCategory: true, name: 'INCOME', textColor: '#fff' }, { partial: true });
        const salary = await addCategory(em, owner, 'Salary', root);
        em.create(AppuserTransactionCategory, { appuserKey: owner.appuser, categoryKey: salary, source, transactionKey: row }, { partial: true });
        await em.flush();
        await em.nativeUpdate(Transaction, { transactionKey: row.transactionKey }, { categorizationReason: reason }, { filters: false });
        return salary;
      }

      const untouched = async (payment: Transaction, row: Transaction, savings: Account) => {
        expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
        expect(await stored(row.transactionKey)).toMatchObject({ transactionTypeKey: { name: 'DEPOSIT' } });
        expect([await link(payment), await link(row)]).toEqual([UNLINKED, UNLINKED]);
        expect(await incoming(savings)).toHaveLength(1);
      };

      it.each(['user_edit', 'rule:7'])('leaves income alone when it was chosen (%s), and says so before saving', async (reason) => {
        const { groceries, owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        const salary = await deposit(owner, savings, types.DEPOSIT, '2026-07-08');
        await income(owner, salary, reason);

        await preview(owner.appuser, payment, savings).expect(200, { kind: 'review' });
        expect((await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(409)).body).toMatchObject({ code: 'transfer_match_review' });
        await untouched(payment, salary, savings);

        // Out of Income it is an ordinary deposit, and becomes the other side.
        await patch(owner.appuser, salary.transactionKey, { categoryKey: String(groceries.categoryKey) }).expect(200);
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        expect((await link(salary)).to).toBe(payment.transactionKey);
      });

      it('leaves a deposit with an Income line in its split alone', async () => {
        const { groceries, owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        const row = await deposit(owner, savings, types.DEPOSIT, '2026-07-10');
        const salary = await income(owner, row, 'user_edit');
        await http.as(owner.appuser).put(`/v1/account/transaction/${row.transactionKey}/splits`)
          .send([{ amount: 30, categoryId: salary.categoryKey }, { amount: 12, categoryId: groceries.categoryKey }]).expect(200);

        await preview(owner.appuser, payment, savings).expect(200, { kind: 'review' });
        expect((await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(409)).body).toMatchObject({ code: 'transfer_match_review' });
        await untouched(payment, row, savings);
      });

      // A restore keeps the category and its source, not the reason.
      it.each([
        { chosen: true, source: Source.USER },
        { chosen: true, source: Source.MANUAL },
        { chosen: true, source: Source.RULE },
        { chosen: false, source: Source.DETERMINISTIC },
        { chosen: false, source: Source.OPENAI },
      ])('tells restored income a person or rule chose from a guess by its source ($source)', async ({ chosen, source }) => {
        const { owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        const row = await deposit(owner, savings, types.DEPOSIT, '2026-07-10');
        await income(owner, row, null, source);

        expect((await preview(owner.appuser, payment, savings).expect(200)).body).toMatchObject({ kind: chosen ? 'review' : 'manual' });
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(chosen ? 409 : 200);
        expect((await stored(row.transactionKey)).transactionTypeKey?.name).toBe(chosen ? 'DEPOSIT' : 'TRANSFER_IN');
      });

      it('leaves a restored deposit with an Income line in its split alone', async () => {
        const { groceries, owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        const row = await deposit(owner, savings, types.DEPOSIT, '2026-07-10');
        const salary = await income(owner, row, 'user_edit');
        // The largest line gives the row its category, so only the split says it is income.
        await http.as(owner.appuser).put(`/v1/account/transaction/${row.transactionKey}/splits`)
          .send([{ amount: 12, categoryId: salary.categoryKey }, { amount: 30, categoryId: groceries.categoryKey }]).expect(200);
        await db.em().nativeUpdate(Transaction, { transactionKey: row.transactionKey }, { categorizationReason: null }, { filters: false });

        await preview(owner.appuser, payment, savings).expect(200, { kind: 'review' });
        expect((await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(409)).body).toMatchObject({ code: 'transfer_match_review' });
        await untouched(payment, row, savings);
      });

      it('takes a deposit only guessed to be income, as matching does', async () => {
        const { owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        const row = await deposit(owner, savings, types.DEPOSIT, '2026-07-10');
        await income(owner, row, 'ai_suggested', Source.OPENAI);
        await preview(owner.appuser, payment, savings).expect(200, { amount: 42, currency: 'EUR', differentCurrency: false, kind: 'manual' });
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        expect((await link(row)).to).toBe(payment.transactionKey);
      });

      it('leaves a deposit linked as a refund alone', async () => {
        const { owner, savings, types } = await households();
        const expense = await manual(owner, types.PAYMENT);
        const payment = await manual(owner, types.PAYMENT);
        const refund = await deposit(owner, savings, types.DEPOSIT, '2026-07-10');
        await http.as(owner.appuser).post(`/v1/account/transaction/${refund.transactionKey}/reimbursements`).send({ amount: 42, expenseTransactionId: expense.transactionKey }).expect(201);

        await preview(owner.appuser, payment, savings).expect(200, { kind: 'review' });
        expect((await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(409)).body).toMatchObject({ code: 'transfer_match_review' });
        await untouched(payment, refund, savings);
      });

      it('does not let a refund link that no longer counts show there is an expense they cannot see', async () => {
        const { owner, partner, savings, types } = await households();
        const spent = await addAccount(db.em(), owner, { name: 'Private later' });
        const expense = await addTransaction(db.em(), owner, { account: spent, amount: -42, date: JULY_10, status: 'BOOKED', type: types.PAYMENT });
        const payment = await manual(owner, types.PAYMENT);
        const refund = await deposit(owner, savings, types.DEPOSIT, '2026-07-10');
        await http.as(owner.appuser).post(`/v1/account/transaction/${refund.transactionKey}/reimbursements`).send({ amount: 42, expenseTransactionId: expense.transactionKey }).expect(201);
        await preview(partner, payment, savings).expect(200, { kind: 'review' });
        await db.em().nativeUpdate(Account, { accountKey: spent.accountKey }, { isPrivate: true }, { filters: false });

        await preview(partner, payment, savings).expect(200, { amount: 42, currency: 'EUR', differentCurrency: false, kind: 'manual' });
        await patch(partner, payment.transactionKey, pair(savings.accountKey)).expect(200);
        expect((await link(refund)).to).toBe(payment.transactionKey);
      });

      it('still pairs with an entry the person adds themselves', async () => {
        const { owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        const salary = await deposit(owner, savings, types.DEPOSIT, '2026-07-10');
        await income(owner, salary, 'user_edit');
        const { transferIncoming: _none, ...mark } = pair(savings.accountKey);
        await patch(owner.appuser, payment.transactionKey, mark).expect(200);
        const added = await deposit(owner, savings, types.TRANSFER_IN, '2026-07-10');
        await reconcile(owner.tenant.tenantKey);
        expect((await link(payment)).to).toBe(added.transactionKey);
        expect(await link(salary)).toEqual(UNLINKED);
      });
    });

    describe('finding the other side already there', () => {
      it.each([
        { day: '2026-07-11', linked: true },
        { day: '2026-07-07', linked: true },
        { day: '2026-07-13', linked: true },
        { day: '2026-07-14', linked: false },
        { day: '2026-07-06', linked: false },
      ])('an incoming transfer on $day is the other side: $linked', async ({ day, linked }) => {
        const { owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        const there = await deposit(owner, savings, types.TRANSFER_IN, day);
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        expect(await incoming(savings)).toHaveLength(linked ? 1 : 2);
        expect((await link(there)).to).toBe(linked ? payment.transactionKey : null);
        await reconcile(owner.tenant.tenantKey);
        expect((await link(there)).to).toBe(linked ? payment.transactionKey : null);
      });

      it('links the closest of several, and asks when two are as close', async () => {
        const { owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        await deposit(owner, savings, types.DEPOSIT, '2026-07-08');
        const closest = await deposit(owner, savings, types.DEPOSIT, '2026-07-11');
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        expect((await link(payment)).to).toBe(closest.transactionKey);

        const second = await manual(owner, types.PAYMENT);
        await deposit(owner, savings, types.DEPOSIT, '2026-07-12');
        const refused = await patch(owner.appuser, second.transactionKey, pair(savings.accountKey)).expect(409);
        expect(refused.body).toMatchObject({ code: 'transfer_match_review' });
        expect(await link(second)).toEqual(UNLINKED);
        expect(await incoming(savings)).toHaveLength(3);
      });

      it.each([
        { amount: 52, linked: true, received: undefined },
        { amount: 51.4, linked: false, received: undefined },
        { amount: 60, linked: true, received: 60.5 },
        { amount: 52, linked: false, received: 60.5 },
      ])('across currencies, $amount against 52.50 estimated or $received typed: $linked', async ({ amount, linked, received }) => {
        const { owner, types } = await households();
        const em = db.em();
        const usd = await currencyFor(em, 'USD');
        const destination = await addAccount(em, owner, { currency: usd });
        em.create(ExchangeRate, { date: new Date('2026-07-10'), fromCurrency: owner.currency, rate: 1.25, toCurrency: usd }, { partial: true });
        await em.flush();
        const payment = await manual(owner, types.PAYMENT);
        const there = await deposit(owner, destination, types.DEPOSIT, '2026-07-12', amount);
        await patch(owner.appuser, payment.transactionKey, pair(destination.accountKey, received)).expect(200);
        expect(await incoming(destination)).toHaveLength(linked ? 1 : 2);
        const rate = Math.round((amount / 42) * 1e8) / 1e8;
        expect(await link(there)).toEqual(linked ? { rate, role: 'matched', to: payment.transactionKey } : UNLINKED);
        expect((await link(payment)).rate).toBe(linked ? rate : Math.round(((received ?? 52.5) / 42) * 1e8) / 1e8);
      });
    });

    describe('changing the destination from one manual account to another', () => {
      it.each([
        { first: { income: 42, rows: 1 }, pairedEntry: 'keep' },
        { first: { income: 0, rows: 0 }, pairedEntry: 'delete' },
      ])('offers the new account its side, once the added entry is answered for ($pairedEntry)', async ({ first, pairedEntry }) => {
        const { owner, savings, types } = await households();
        const [next, elsewhere] = [await addAccount(db.em(), owner, { name: 'Holidays' }), await addAccount(db.em(), owner, { name: 'Elsewhere' })];
        const payment = await manual(owner, types.PAYMENT);
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        // Unlinked and matching: a matching run between the two steps would take the payment.
        const other = await deposit(owner, elsewhere, types.TRANSFER_IN, '2026-07-10');

        await preview(owner.appuser, payment, savings).expect(200, { kind: 'unavailable' });
        await preview(owner.appuser, payment, next).expect(200, { amount: 42, currency: 'EUR', differentCurrency: false, kind: 'manual' });
        const asked = await patch(owner.appuser, payment.transactionKey, pair(next.accountKey)).expect(409);
        expect(asked.body).toMatchObject({ code: 'transfer_decision_required' });
        expect(await incoming(next)).toHaveLength(0);

        await patch(owner.appuser, payment.transactionKey, { ...pair(next.accountKey), pairedEntry }).expect(200);

        const [added] = await incoming(next);
        expect(await link(payment)).toEqual({ rate: null, role: 'outgoing', to: added?.transactionKey });
        expect(await link(added)).toEqual({ rate: null, role: 'created', to: payment.transactionKey });
        expect(await link(other)).toEqual(UNLINKED);
        expect(await incoming(savings)).toHaveLength(first.rows);
        expect(await balance(savings)).toBe(first.income);
        expect(await balance(next)).toBe(42);
        const report = await getCashflowReport({ filters: reportFiltersSchema.parse({ fromDate: '2026-07-01T00:00:00Z', toDate: '2026-07-31T23:59:59Z' }), tenant: owner.tenant, user: owner.appuser });
        expect(report.data[0]?.income ?? 0).toBe(first.income);
      });
    });

    it('saves a category in the same request without matching the payment to another account first', async () => {
      const { groceries, owner, savings, types } = await households();
      const elsewhere = await addAccount(db.em(), owner, { name: 'Elsewhere' });
      await deposit(owner, elsewhere, types.TRANSFER_IN, '2026-07-10');
      const payment = await manual(owner, types.PAYMENT);
      await patch(owner.appuser, payment.transactionKey, { ...pair(savings.accountKey), categoryKey: String(groceries.categoryKey) }).expect(200);
      expect((await link(payment)).to).toBe((await incoming(savings))[0]?.transactionKey);
    });

    it('offers nothing for a payment with no date, and still saves where it went', async () => {
      const { owner, savings, types } = await households();
      const payment = await manual(owner, types.PAYMENT);
      await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { transactionDate: null }, { filters: false });
      await preview(owner.appuser, payment, savings).expect(200, { kind: 'unavailable' });
      await preview(owner.appuser, payment, savings).query({ transactionDate: '2026-07-10' }).expect(200, { amount: 42, currency: 'EUR', differentCurrency: false, kind: 'manual' });
      await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: savings.accountKey, type: 'account' } }).expect(200);
      expect((await stored(payment.transactionKey)).transferDestinationAccountKey?.accountKey).toBe(savings.accountKey);
    });

    describe('deleting', () => {
      it('the added side asks nothing, and the payment stays a transfer', async () => {
        const { owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        const [added] = await incoming(savings);
        await remove(owner.appuser, added?.transactionKey ?? 0).expect(204);
        expect(await balance(savings)).toBe(0);
        expect(await link(added)).toEqual(UNLINKED);
        expect(await link(payment)).toEqual(UNLINKED);
        expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_OUT');
      });

      it('the payment can keep the added side, which is then a deposit', async () => {
        const { owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        await remove(owner.appuser, payment.transactionKey, 'keep').expect(204);
        const [kept] = await incoming(savings);
        expect(kept?.transactionTypeKey?.name).toBe('DEPOSIT');
        expect(await link(kept)).toEqual(UNLINKED);
        expect(await link(payment)).toEqual(UNLINKED);
        expect(await balance(savings)).toBe(42);
      });

      it('several payments asks once for all, and changes nothing until answered', async () => {
        const { owner, savings, types } = await households();
        const payments = [await manual(owner, types.PAYMENT), await manual(owner, types.PAYMENT)];
        const keys = payments.map((row) => row.transactionKey);
        for (const key of keys) await patch(owner.appuser, key, pair(savings.accountKey)).expect(200);
        const added = await incoming(savings);
        expect(added).toHaveLength(2);

        expect((await removeMany(owner.appuser, keys).expect(409)).body).toMatchObject({ code: 'transfer_decision_required' });
        expect(await balance(savings)).toBe(84);
        expect(await db.em().count(Transaction, { deletedAt: null, transactionKey: { $in: keys } }, { filters: false })).toBe(2);

        const result = await removeMany(owner.appuser, keys, 'delete').expect(200);
        expect(result.body.deletedTransactionIds).toEqual([...keys, ...added.map((row) => row.transactionKey)].sort((a, b) => a - b));
        expect(await balance(savings)).toBe(0);
      });

      it('both sides together asks nothing', async () => {
        const { owner, savings, types } = await households();
        const payment = await manual(owner, types.PAYMENT);
        await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
        const [added] = await incoming(savings);
        await removeMany(owner.appuser, [payment.transactionKey, added?.transactionKey ?? 0]).expect(200);
        expect(await incoming(savings)).toHaveLength(0);
        expect(await balance(savings)).toBe(0);
      });
    });

    it.skipIf(!process.env['TEST_POSTGRES_URL'])('never waits long for a matching run, and says when to try again', async () => {
      const { owner, savings, types } = await households();
      const [payment, ordinary, unpaired] = [await manual(owner, types.PAYMENT), await manual(owner, types.PAYMENT), await manual(owner, types.PAYMENT)];
      await patch(owner.appuser, payment.transactionKey, pair(savings.accountKey)).expect(200);
      const blocker = db.em();
      await blocker.begin();
      try {
        await lockTransferMatching(blocker, owner.tenant.tenantKey);
        const settled = <T,>(request: Promise<T>) => Promise.race([request, new Promise<null>((resolve) => { setTimeout(() => { resolve(null); }, 3500); })]);
        // Matching is put off for a row in no explicit pair, as for any other edit.
        expect((await settled(remove(owner.appuser, ordinary.transactionKey).then((response) => response)))?.status).toBe(204);
        for (const [status, request] of [[400, remove(owner.appuser, payment.transactionKey, 'delete')], [409, patch(owner.appuser, unpaired.transactionKey, pair(savings.accountKey))]] as const) {
          const refused = await settled(request.then((response) => response));
          expect(refused?.status).toBe(status);
          expect(refused?.body).toMatchObject({ code: 'transfer_matching_busy' });
        }
      } finally {
        await blocker.rollback();
      }
      expect(await incoming(savings)).toHaveLength(1);
      expect(await stored(unpaired.transactionKey)).toMatchObject({ transactionTypeKey: { name: 'PAYMENT' } });
      await remove(owner.appuser, payment.transactionKey, 'delete').expect(204);
      expect(await incoming(savings)).toHaveLength(0);
    }, 20_000);
  });

  it('takes a payment to a portfolio out of spending', async () => {
    const { groceries, owner, portfolio, types } = await households();
    const payment = await synced(owner, { amount: -300 }, types);
    await addTransaction(db.em(), owner, { amount: -40, category: groceries, date: JULY_10, status: 'BOOKED' });
    const spending = async () => (await getSpendingByCategoryReport({ filters: reportFiltersSchema.parse({ fromDate: '2026-07-01T00:00:00Z', toDate: '2026-07-31T23:59:59Z' }), tenant: owner.tenant, user: owner.appuser })).data.map((row) => [row.name, row.totalAmount]);
    expect(await spending()).toEqual([['Uncategorized', 300], ['Groceries', 40]]);

    const response = await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: portfolio.portfolioKey, type: 'portfolio' } });

    expect(response.status).toBe(200);
    expect(response.body.transaction).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestination: { key: portfolio.portfolioKey, name: 'Broker', type: 'portfolio' } });
    expect(await spending()).toEqual([['Groceries', 40]]);
    const listed = await http.as(owner.appuser).get('/v1/account/transaction');
    expect((listed.body.transactions as { transactionKey: number; transferDestination: unknown }[]).find((row) => row.transactionKey === payment.transactionKey)?.transferDestination).toEqual({ key: portfolio.portfolioKey, name: 'Broker', type: 'portfolio' });
  });

  it('marks a payment that is on no account', async () => {
    const { owner, types } = await households();
    const payment = await synced(owner, { amount: -300 }, types);
    await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { accountKey: null }, { filters: false });
    await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT' }).expect(200);
    expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_OUT');
  });

  it('is never typed back by transfer matching', async () => {
    const { owner, types } = await households();
    const payment = await synced(owner, { amount: -300 }, types);
    await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT' });

    await reconcile(owner.tenant.tenantKey);

    expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_OUT');
  });

  it('keeps a payment a user marked as not a transfer out of a pair, and frees its partner', async () => {
    const { owner, savings, types } = await households();
    const out = await synced(owner, { amount: -150 }, types);
    const into = await synced(owner, { account: savings, amount: 150 }, types);
    await reconcile(owner.tenant.tenantKey);
    expect((await stored(out.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_OUT');

    const response = await patch(owner.appuser, out.transactionKey, { transactionType: 'PAYMENT' });
    await reconcile(owner.tenant.tenantKey);

    expect(response.status).toBe(200);
    const [outAfter, intoAfter] = [await stored(out.transactionKey), await stored(into.transactionKey)];
    expect([outAfter.transactionTypeKey?.name, outAfter.transferCounterpartKey ?? null]).toEqual(['PAYMENT', null]);
    expect([intoAfter.transactionTypeKey?.name, intoAfter.transferCounterpartKey ?? null]).toEqual(['DEPOSIT', null]);
  });

  it('pairs a marked transfer with its other half on another household account', async () => {
    const { owner, savings, types } = await households();
    const out = await synced(owner, { amount: -150 }, types);
    // An incoming row two days later: matching would pair them on its own, but here the user marks
    // the outgoing one first; the pair still forms, with the user's type kept.
    await patch(owner.appuser, out.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: savings.accountKey, type: 'account' } });
    const into = await synced(owner, { account: savings, amount: 150, date: new Date('2026-07-12T12:00:00Z') }, types);

    await reconcile(owner.tenant.tenantKey);

    expect((await stored(out.transactionKey)).transferCounterpartKey?.transactionKey).toBe(into.transactionKey);
    expect((await stored(into.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_IN');
  });

  it('marks money in as an incoming transfer, and refuses a type against the amount\'s direction', async () => {
    const { owner, types } = await households();
    const deposit = await synced(owner, { amount: 500 }, types);

    expect((await patch(owner.appuser, deposit.transactionKey, { transactionType: 'TRANSFER_OUT' })).status).toBe(400);
    expect((await patch(owner.appuser, deposit.transactionKey, { transactionType: 'PAYMENT' })).status).toBe(400);
    expect((await patch(owner.appuser, deposit.transactionKey, { transactionType: 'TRANSFER_IN' })).status).toBe(200);
    expect((await stored(deposit.transactionKey)).transactionTypeKey?.name).toBe('TRANSFER_IN');
  });

  it.each([
    { expenses: 50, income: 0, retyped: 'refund' },
    { expenses: 0, income: 20, retyped: 'expense' },
  ] as const)('suspends both offsets when the $retyped is marked as a transfer', async ({ expenses, income, retyped }) => {
    const { owner, types } = await households();
    const expense = await synced(owner, { amount: -50 }, types);
    const refund = await synced(owner, { amount: 20 }, types);
    const as = http.as(owner.appuser);
    const expenseLinks = `/v1/account/transaction/${expense.transactionKey}/reimbursements`;
    await as.post(`/v1/account/transaction/${refund.transactionKey}/reimbursements`)
      .send({ amount: 20, expenseTransactionId: expense.transactionKey }).expect(201);

    const report = async () => (await getCashflowReport({
      filters: reportFiltersSchema.parse({ fromDate: '2026-07-01T00:00:00Z', toDate: '2026-07-31T23:59:59Z' }),
      tenant: owner.tenant,
      user: owner.appuser,
    })).data[0];
    expect(await report()).toMatchObject({ expenses: 30, income: 0 });

    const changed = retyped === 'expense' ? expense : refund;
    const result = await patch(owner.appuser, changed.transactionKey, { transactionType: retyped === 'expense' ? 'TRANSFER_OUT' : 'TRANSFER_IN' });
    expect(result.status).toBe(200);
    expect(await report()).toMatchObject({ expenses, income });
    const links = await as.get(expenseLinks).expect(200);
    expect(links.body.links).toEqual([expect.objectContaining({ amount: 20, appliedAmount: 0 })]);
    const changedLinks = await as.get(`/v1/account/transaction/${changed.transactionKey}/reimbursements`).expect(200);
    expect(changedLinks.body).toMatchObject({ remainingAmount: 0, role: null });

    const restored = await patch(owner.appuser, changed.transactionKey, { transactionType: retyped === 'expense' ? 'PAYMENT' : 'DEPOSIT' });
    expect(restored.status).toBe(200);
    expect(await report()).toMatchObject({ expenses: 30, income: 0 });
  });

  it('records a destination only on an outgoing transfer, and clears it when the row is no longer one', async () => {
    const { goal, owner, types } = await households();
    const payment = await synced(owner, { amount: -300 }, types);

    expect((await patch(owner.appuser, payment.transactionKey, { transferDestination: { key: goal.goalKey, type: 'goal' } })).status).toBe(400);
    expect((await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: goal.goalKey, type: 'goal' } })).status).toBe(200);
    expect((await stored(payment.transactionKey)).transferDestinationGoalKey?.goalKey).toBe(goal.goalKey);

    await patch(owner.appuser, payment.transactionKey, { transactionType: 'PAYMENT' });

    expect((await stored(payment.transactionKey)).transferDestinationGoalKey ?? null).toBeNull();
  });

  it('never points at another household\'s portfolio, a partner\'s private account, or the row\'s own account', async () => {
    const { owner, partnerPrivate, theirPortfolio, types } = await households();
    const payment = await synced(owner, { amount: -300 }, types);

    expect((await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: theirPortfolio.portfolioKey, type: 'portfolio' } })).status).toBe(404);
    expect((await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: partnerPrivate.accountKey, type: 'account' } })).status).toBe(404);
    expect((await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: owner.account.accountKey, type: 'account' } })).status).toBe(400);
    // A refused request changes nothing.
    expect((await stored(payment.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
  });

  it('names a transfer to an account stored with a blank name after its bank, on the edit and in the list', async () => {
    const { owner, types } = await households();
    const em = db.em();
    const bank = em.create(AccountFinancialInstitution, { displayName: 'Example Bank', id: 'example-bank', name: 'Example Bank' }, { partial: true });
    const unnamed = await addAccount(em, owner, { name: '  ' });
    unnamed.accountFinancialInstitutionKey = bank;
    await em.flush();
    const payment = await synced(owner, { amount: -300 }, types);
    const expected = { key: unnamed.accountKey, name: 'Example Bank', type: 'account' };

    const marked = await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: unnamed.accountKey, type: 'account' } });
    expect(marked.status).toBe(200);
    expect(marked.body.transaction.transferDestination).toEqual(expected);
    // An edit that leaves the destination alone reads it back from the row.
    expect((await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT' })).body.transaction.transferDestination).toEqual(expected);
    const listed = await http.as(owner.appuser).get('/v1/account/transaction');
    expect((listed.body.transactions as { transactionKey: number; transferDestination: unknown }[]).find((row) => row.transactionKey === payment.transactionKey)?.transferDestination).toEqual(expected);
  });

  it('sends a transfer to an account with a blank name and no bank with an empty name, for the clients to label', async () => {
    const { owner, types } = await households();
    const unnamed = await addAccount(db.em(), owner, { name: '' });
    const payment = await synced(owner, { amount: -300 }, types);

    const marked = await patch(owner.appuser, payment.transactionKey, { transactionType: 'TRANSFER_OUT', transferDestination: { key: unnamed.accountKey, type: 'account' } });

    expect(marked.body.transaction.transferDestination).toEqual({ key: unnamed.accountKey, name: '', type: 'account' });
  });

  it('ends the pair of a guessed salary at once when a person names a goal as where their transfer went', async () => {
    const { goal, owner, savings, types } = await households();
    const em = db.em();
    const income = (await em.findOne(Category, { isSystemCategory: true, name: 'INCOME', tenantKey: null }, { filters: false }))
      ?? em.create(Category, { bgColor: '#bfdbfe', isSystemCategory: true, name: 'INCOME', textColor: '#111827' }, { partial: true });
    await em.flush();
    const salaryCategory = await addCategory(em, owner, 'Salary', income);
    const sent = await addTransaction(em, owner, { amount: -500, date: JULY_10, status: 'BOOKED', type: types.TRANSFER_OUT });
    const salary = await synced(owner, { account: savings, amount: 500 }, types);
    // The categorizer guessed Salary, so the deposit gave way to the transfer the person typed.
    em.create(AppuserTransactionCategory, { appuserKey: owner.appuser, categoryKey: salaryCategory, source: Source.DETERMINISTIC, transactionKey: salary }, { partial: true });
    salary.categorizationReason = 'bayes_suggested';
    await em.flush();
    await reconcile(owner.tenant.tenantKey);
    expect((await stored(salary.transactionKey)).transferCounterpartKey?.transactionKey).toBe(sent.transactionKey);

    const response = await patch(owner.appuser, sent.transactionKey, { transferDestination: { key: goal.goalKey, type: 'goal' } });

    expect(response.status).toBe(200);
    const typeAndPair = async (transactionKey: number) => { const row = await stored(transactionKey); return [row.transactionTypeKey?.name, row.transferCounterpartKey ?? null]; };
    expect(await typeAndPair(sent.transactionKey)).toEqual(['TRANSFER_OUT', null]);
    expect(await typeAndPair(salary.transactionKey)).toEqual(['DEPOSIT', null]);
  });

  it('cannot re-type another household\'s transaction', async () => {
    const { neighbour, owner, types } = await households();
    const theirs = await synced(neighbour, { amount: -300 }, types);

    expect((await patch(owner.appuser, theirs.transactionKey, { transactionType: 'TRANSFER_OUT' })).status).toBe(404);
    expect((await stored(theirs.transactionKey)).transactionTypeKey?.name).toBe('PAYMENT');
  });
});
