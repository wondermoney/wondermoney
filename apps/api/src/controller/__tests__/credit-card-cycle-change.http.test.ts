import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import type { EntityManager } from '@mikro-orm/postgresql';

import { addAccount, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { Installment } from '@entity/Installment';
import { InstallmentPlan } from '@entity/InstallmentPlan';
import { Transaction } from '@entity/Transaction';
import accountRoutes from '@route/account';
import installmentPlanRoutes from '@route/installment-plan';
import { saveCreditCardSettings } from '@service/account/credit-card-settings.service';
import { createInstallmentPlan, linkPostedInstallments, updateInstallmentPlan } from '@service/installment/installment-plan.service';
import { linkReimbursement } from '@service/transaction/transaction-reimbursement.service';
import { setTransactionSplits } from '@service/transaction/transaction-split.service';

type Dates = [scheduled: string, statement: null | string, due: null | string];
interface Row { amount: number; dueDate: null | string; installmentNumber: number; scheduledDate: string; statementDate: null | string; status: string }
const datesOf = (rows: Row[]): Dates[] => rows.map((row) => [row.scheduledDate, row.statementDate, row.dueDate]);

/*
 * A card's closing and due days decide the statement of every installment still to come, so saving
 * a different cycle dates them again. What a closed statement or a payment settled stays.
 */
describe('changing a card’s statement cycle', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes);
  const plans = tenantHttp('/v1/installment-plans', installmentPlanRoutes);

  const setToday = (day: string) => vi.useFakeTimers({ now: new Date(`${day}T10:00:00.000Z`), toFake: ['Date'] });
  afterEach(() => { vi.useRealTimers(); });

  async function saveCycle(household: Household, statementCloseDay: number, paymentDueDay: number, extra: Record<string, unknown> = {}, card: Account = household.account) {
    const response = await accounts.as(household.appuser).put(`/v1/account/${card.accountKey}/credit-card`).send({ paymentDueDay, statementCloseDay, ...extra });
    expect(response.status).toBe(200);
  }

  async function createPlan(household: Household, purchaseDate: string, installmentCount = 3, card: Account = household.account): Promise<{ installments: Row[]; key: number }> {
    const response = await plans.as(household.appuser).post('/v1/installment-plans').send({ accountKey: card.accountKey, description: 'Laptop', installmentCount, purchaseDate, totalAmount: 100 });
    expect(response.status).toBe(201);
    return { installments: response.body.installmentPlan.installments, key: response.body.installmentPlan.installmentPlanKey };
  }

  async function readPlan(household: Household, key: number): Promise<Row[]> {
    const response = await plans.as(household.appuser).get(`/v1/installment-plans/${key}`);
    expect(response.status).toBe(200);
    return response.body.installmentPlan.installments as Row[];
  }

  async function pay(household: Household, key: number, installmentNumber: number, day: string) {
    const row = await addTransaction(db.em(), household, { amount: -33.33, date: new Date(`${day}T12:00:00.000Z`), status: 'BOOKED' });
    const response = await plans.as(household.appuser).post(`/v1/installment-plans/${key}/installments/${installmentNumber}/link`).send({ transactionKey: row.transactionKey });
    expect(response.status).toBe(200);
  }

  it('gives the installments the dates of the same purchase entered after the change, as Home shows them', async () => {
    const household = await seedHousehold(db.em());
    setToday('2026-12-24');
    await saveCycle(household, 5, 20);
    const before = await createPlan(household, '2026-12-10');
    expect(datesOf(before.installments)[0]).toEqual(['2026-12-10', '2027-01-05', '2027-01-20']);

    await saveCycle(household, 20, 10);

    const after = await readPlan(household, before.key);
    const same = await createPlan(household, '2026-12-10');
    expect(datesOf(after)).toEqual([
      ['2026-12-10', '2026-12-20', '2027-01-10'],
      ['2027-01-10', '2027-01-20', '2027-02-10'],
      ['2027-02-10', '2027-02-20', '2027-03-10'],
    ]);
    expect(datesOf(after)).toEqual(datesOf(same.installments));
    expect(after.map((row) => row.amount)).toEqual([33.33, 33.33, 33.34]);

    const home = await accounts.as(household.appuser).get('/v1/account/credit-cards');
    expect(home.body.creditCards[0].openStatement).toMatchObject({ dueDate: after[1]?.dueDate, periodEnd: after[1]?.statementDate });
    expect(home.body.creditCards[0].installments).toEqual({ amount: 66.66, count: 2 });
  });

  it('keeps an installment on a closed statement and a paid one, and dates the rest', async () => {
    const household = await seedHousehold(db.em());
    setToday('2026-01-10');
    await saveCycle(household, 5, 20);
    const plan = await createPlan(household, '2026-01-10', 5);
    // The first statement closed on 5 February; the third installment is paid ahead of its own.
    setToday('2026-02-06');
    await pay(household, plan.key, 3, '2026-02-06');

    await saveCycle(household, 12, 25);

    const after = await readPlan(household, plan.key);
    expect(datesOf(after)).toEqual([
      ['2026-01-10', '2026-02-05', '2026-02-20'],
      ['2026-02-10', '2026-02-12', '2026-02-25'],
      ['2026-03-10', '2026-04-05', '2026-04-20'],
      ['2026-04-10', '2026-04-12', '2026-04-25'],
      ['2026-05-10', '2026-05-12', '2026-05-25'],
    ]);
    expect(after[2]?.status).toBe('paid');
  });

  it('counts a statement as closed from the day after its close, as the card’s page does', async () => {
    const household = await seedHousehold(db.em());
    setToday('2026-02-05');
    await saveCycle(household, 5, 20);
    const plan = await createPlan(household, '2026-01-10', 2);

    await saveCycle(household, 5, 25);
    expect((await readPlan(household, plan.key))[0]?.dueDate).toBe('2026-02-25');

    setToday('2026-02-06');
    await saveCycle(household, 5, 15);
    expect((await readPlan(household, plan.key)).map((row) => row.dueDate)).toEqual(['2026-02-25', '2026-03-15']);
  });

  it('changes nothing when the cycle is the same, and gives the first dates back when it is changed back', async () => {
    const household = await seedHousehold(db.em());
    setToday('2026-03-02');
    await saveCycle(household, 20, 10);
    const plan = await createPlan(household, '2026-03-01', 6);
    const stored = () => db.em().find(Installment, {}, { orderBy: { installmentNumber: 'asc' } });
    const before = await stored();

    setToday('2026-03-03');
    await saveCycle(household, 20, 10, { creditLimit: 900 });
    expect((await stored()).map((row) => row.updatedAt)).toEqual(before.map((row) => row.updatedAt));

    await saveCycle(household, 31, 15);
    expect(datesOf(await readPlan(household, plan.key))).not.toEqual(datesOf(plan.installments));
    await saveCycle(household, 20, 10);
    expect(await readPlan(household, plan.key)).toEqual(plan.installments);
    expect((await stored()).map((row) => row.installmentKey)).toEqual(before.map((row) => row.installmentKey));
  });

  it('dates the installments of a plan made before the account had a cycle', async () => {
    const household = await seedHousehold(db.em());
    setToday('2026-03-02');
    const plan = await createPlan(household, '2026-03-01', 2);
    expect(plan.installments.map((row) => row.statementDate)).toEqual([null, null]);

    await saveCycle(household, 20, 10);

    expect(datesOf(await readPlan(household, plan.key))).toEqual([['2026-03-01', '2026-03-20', '2026-04-10'], ['2026-04-01', '2026-04-20', '2026-05-10']]);
  });

  it('leaves other cards and other households alone', async () => {
    const household = await seedHousehold(db.em());
    const other = await seedHousehold(db.em());
    const secondCard = await addAccount(db.em(), household, { name: 'Second card' });
    setToday('2026-03-02');
    await saveCycle(household, 20, 10);
    await saveCycle(household, 20, 10, {}, secondCard);
    await saveCycle(other, 20, 10);
    const second = await createPlan(household, '2026-03-01', 3, secondCard);
    const theirs = await createPlan(other, '2026-03-01');

    await saveCycle(household, 5, 25);
    const refused = await accounts.as(household.appuser).put(`/v1/account/${other.account.accountKey}/credit-card`).send({ paymentDueDay: 1, statementCloseDay: 2 });

    expect(refused.status).toBe(404);
    expect(await readPlan(household, second.key)).toEqual(second.installments);
    expect(await readPlan(other, theirs.key)).toEqual(theirs.installments);
  });

  it('stores one consistent cycle and schedule when changes race', async () => {
    const household = await seedHousehold(db.em());
    setToday('2026-03-02');
    await saveCycle(household, 20, 10);
    const plan = await createPlan(household, '2026-03-01', 4);

    await Promise.all([saveCycle(household, 5, 25), saveCycle(household, 28, 3), saveCycle(household, 12, 30)]);

    const detail = await db.em().findOneOrFail(CreditCardDetail, { accountKey: household.account });
    const same = await createPlan(household, '2026-03-01', 4);
    expect([[5, 25], [28, 3], [12, 30]]).toContainEqual([detail.statementCloseDay, detail.paymentDueDay]);
    expect(datesOf(await readPlan(household, plan.key))).toEqual(datesOf(same.installments));
  });

  describe.runIf(process.env['TEST_POSTGRES_URL'])('while another change of the card is still being saved', () => {
    /** Resolves once this many sessions of the test wait for a lock. */
    const waitingSessions = (count: number) => vi.waitFor(async () => {
      const [row] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      expect(row?.waiting).toBeGreaterThanOrEqual(count);
    }, { interval: 20, timeout: 5_000 });

    /** Run `first` in a transaction, start `second` and commit only once it waits for the lock. */
    async function whileSaving(first: (tx: EntityManager) => Promise<unknown>, second: () => Promise<void>) {
      const written = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      const holding = db.em().transactional(async (tx) => {
        await first(tx);
        written.resolve(undefined);
        await release.promise;
      });
      await Promise.race([written.promise, holding]);
      // Started out here, not in the callback: a request sent from there would join its transaction.
      const waiting = second();
      try {
        await waitingSessions(1);
      } finally {
        release.resolve(undefined);
        await Promise.all([holding, waiting]);
      }
    }

    const context = (household: Household) => ({ tenant: household.tenant, tenantKey: household.tenant.tenantKey, user: household.appuser });
    const planOf = (tx: EntityManager, key: number) => tx.findOneOrFail(InstallmentPlan, { installmentPlanKey: key }, { populate: ['accountKey', 'accountKey.currencyKey'] });

    async function card() {
      const household = await seedHousehold(db.em());
      setToday('2026-03-02');
      await saveCycle(household, 20, 10);
      return household;
    }

    it('dates a plan created meanwhile by the new cycle', async () => {
      const household = await card();
      let key = 0;
      await whileSaving(
        async (tx) => {
          const plan = await createInstallmentPlan(tx, { accountKey: household.account.accountKey, description: 'Laptop', installmentCount: 3, purchaseDate: new Date('2026-03-01T00:00:00.000Z'), totalAmount: 100 }, context(household));
          key = plan.installmentPlanKey;
        },
        () => saveCycle(household, 5, 25),
      );
      expect(datesOf(await readPlan(household, key))).toEqual(datesOf((await createPlan(household, '2026-03-01')).installments));
    });

    it('dates a plan edited meanwhile by the new cycle', async () => {
      const household = await card();
      const plan = await createPlan(household, '2026-03-01');
      await whileSaving(
        async (tx) => updateInstallmentPlan(tx, await planOf(tx, plan.key), { installmentCount: 5 }, context(household)),
        () => saveCycle(household, 5, 25),
      );
      expect(datesOf(await readPlan(household, plan.key))).toEqual(datesOf((await createPlan(household, '2026-03-01', 5)).installments));
    });

    it('keeps the dates of an installment matched to its charge meanwhile', async () => {
      const household = await card();
      const plan = await createPlan(household, '2026-03-01');
      const charge = await addTransaction(db.em(), household, { amount: -33.33, date: new Date('2026-03-02T12:00:00.000Z'), status: 'BOOKED' });
      await db.em().nativeUpdate(Transaction, { transactionKey: charge.transactionKey }, { description: 'LAPTOP PARC 01/03' });
      await whileSaving(
        async (tx) => { expect(await linkPostedInstallments(tx, { accountKeys: [household.account.accountKey], tenantKey: household.tenant.tenantKey })).toBe(1); },
        () => saveCycle(household, 5, 25),
      );
      const after = await readPlan(household, plan.key);
      expect(after[0]).toMatchObject({ dueDate: '2026-04-10', statementDate: '2026-03-20', status: 'paid' });
      expect(after.slice(1).map((row) => row.statementDate)).toEqual(['2026-04-05', '2026-05-05']);
    });

    it('creates a plan on the cycle being saved', async () => {
      const household = await card();
      let created: Row[] = [];
      await whileSaving(
        (tx) => saveCreditCardSettings(tx, { accountKey: household.account.accountKey, creditLimit: null, minimumPaymentPercent: null, paymentDueDay: 25, statementCloseDay: 5, tenantKey: household.tenant.tenantKey, today: new Date() }),
        async () => { created = (await createPlan(household, '2026-03-01')).installments; },
      );
      expect(created.map((row) => row.dueDate)).toEqual(['2026-03-25', '2026-04-25', '2026-05-25']);
    });

    /*
     * A split and a reimbursement lock the transaction first and reach its account last, when their
     * audit row is stored. Each stops there until the installment write is waiting for the same row.
     */
    describe.each(['split', 'reimbursement'] as const)('and the installment’s charge gets a %s', (edit) => {
      it.each(['link', 'unlink', 'match'] as const)('finishes both it and a %s', async (write) => {
        const household = await card();
        const plan = await createPlan(household, '2026-03-01');
        const charge = await addTransaction(db.em(), household, { amount: -33.33, date: new Date('2026-03-02T12:00:00.000Z'), status: 'BOOKED' });
        const refund = await addTransaction(db.em(), household, { amount: 20, date: new Date('2026-03-02T12:00:00.000Z'), status: 'BOOKED' });
        if (write === 'match') await db.em().nativeUpdate(Transaction, { transactionKey: charge.transactionKey }, { description: 'LAPTOP PARC 01/03' });
        const link = `/v1/installment-plans/${plan.key}/installments/1/link`;
        if (write === 'unlink') await plans.as(household.appuser).post(link).send({ transactionKey: charge.transactionKey }).expect(200);
        const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
        const edits = {
          reimbursement: () => linkReimbursement(db.em(), actor, refund.transactionKey, { amount: 10, expenseTransactionKey: charge.transactionKey }),
          split: () => setTransactionSplits(db.em(), actor, charge.transactionKey, [{ amount: -30, categoryKey: null }, { amount: -3.33, categoryKey: null }]),
        };
        const writes = {
          link: async () => { await plans.as(household.appuser).post(link).send({ transactionKey: charge.transactionKey }).expect(200); },
          match: async () => { expect(await linkPostedInstallments(db.em(), { accountKeys: [household.account.accountKey], tenantKey: actor.tenantKey })).toBe(1); },
          unlink: async () => { await plans.as(household.appuser).delete(link).expect(200); },
        };

        const gate = db.em();
        await gate.begin();
        await gate.getConnection().execute('lock table transaction_audit_log in share mode', [], 'run', gate.getTransactionContext());
        const editing = edits[edit]();
        await waitingSessions(1);
        const writing = writes[write]();
        await waitingSessions(2);
        await gate.commit();
        const outcomes = await Promise.allSettled([editing, writing]);

        expect(outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [String(outcome.reason)] : []))).toEqual([]);
        expect((await readPlan(household, plan.key))[0]?.status).toBe(write === 'unlink' ? 'unmatched' : 'paid');
      });
    });
  });
});
