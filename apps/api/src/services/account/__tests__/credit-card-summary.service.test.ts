import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import type { EntityManager } from '@mikro-orm/postgresql';

import { addAccount, addOwnership, addPartner, addShare, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { Installment } from '@entity/Installment';
import { InstallmentPlan } from '@entity/InstallmentPlan';
import { getCreditCardStatementHistories } from '@service/account/credit-card-statement.service';
import { listCreditCardSummaries } from '@service/account/credit-card-summary.service';
import { singleMemberFilter } from '@service/household/member-attribution';

/*
 * Home's credit cards. Every card closes on the 25th and is due on the 10th, so on 15 March 2026
 * the open statement runs 26 February – 25 March (due 10 April) and the last closed one
 * 26 January – 25 February (due 10 March, so already past due).
 */
const TODAY = new Date('2026-03-15T09:00:00.000Z');
const at = (day: string) => new Date(`${day}T12:00:00.000Z`);

describe('credit card summaries for Home', () => {
  const db = useTestDatabase();

  async function card(em: EntityManager, household: Household, input: Parameters<typeof addAccount>[2] = {}): Promise<Account> {
    const account = await addAccount(em, household, { name: 'Card', ...input });
    em.create(CreditCardDetail, { accountKey: account, paymentDueDay: 10, statementCloseDay: 25, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return account;
  }

  async function plan(em: EntityManager, household: Household, account: Account, schedule: readonly (readonly [string, number])[]) {
    const total = schedule.reduce((sum, [, amount]) => sum + amount, 0);
    const created = em.create(InstallmentPlan, { accountKey: account, description: 'Sofa', installmentCount: schedule.length, purchaseDate: at(schedule[0]?.[0] ?? '2026-01-01'), tenantKey: household.tenant, totalAmount: total }, { partial: true });
    schedule.forEach(([day, amount], index) => {
      em.create(Installment, { amount, installmentNumber: index + 1, installmentPlanKey: created, scheduledDate: at(day), tenantKey: household.tenant }, { partial: true });
    });
    await em.flush();
    return created;
  }

  const summaries = (viewer: Appuser, household: Household, extra: Partial<Parameters<typeof listCreditCardSummaries>[1]> = {}) =>
    listCreditCardSummaries(db.em(), { appuserKey: viewer.appuserKey, tenantKey: household.tenant.tenantKey, today: TODAY, ...extra });

  it('gives the open statement, its installments and the overdue closed statement', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const visa = await card(em, owner, { name: 'Visa' });
    await addTransaction(em, owner, { account: visa, amount: -100, date: at('2026-02-10'), status: 'BOOKED' });
    await addTransaction(em, owner, { account: visa, amount: 30, date: at('2026-03-05'), status: 'BOOKED' });
    await addTransaction(em, owner, { account: visa, amount: -40, date: at('2026-03-01'), status: 'BOOKED' });
    await addTransaction(em, owner, { account: visa, amount: -20.15, date: at('2026-03-12'), status: 'BOOKED' });
    await plan(em, owner, visa, [['2026-02-20', 25], ['2026-03-20', 25], ['2026-04-20', 25]]);
    await plan(em, owner, visa, [['2026-03-01', 12.5], ['2026-04-01', 12.5]]);

    const [summary] = await summaries(owner.appuser, owner);

    expect(summary).toEqual({
      accountKey: visa.accountKey,
      accountName: 'Visa',
      currency: 'EUR',
      installments: { amount: 37.5, count: 2 },
      openStatement: { balance: 60.15, charges: 60.15, dueDate: '2026-04-10', payments: 30, periodEnd: '2026-03-25', periodStart: '2026-02-26' },
      // The payment after the close went to the older statement first: 70 of its 100 is still due.
      unpaid: { balance: 70, dueDate: '2026-03-10', statementCount: 1, status: 'overdue' },
    });
  });

  it.each([
    { amount: 33, code: 'JPY', total: 66 },
    { amount: 33.33, code: 'EUR', total: 66.66 },
    { amount: 33.333, code: 'KWD', total: 66.666 },
  ])('adds the open statement’s installments up in the decimals of a $code card', async ({ amount, code, total }) => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const visa = await card(em, owner, { currency: await currencyFor(em, code) });
    await plan(em, owner, visa, [['2026-03-01', amount], ['2026-03-20', amount]]);

    const [summary] = await summaries(owner.appuser, owner);

    expect(summary?.installments).toEqual({ amount: total, count: 2 });
  });

  it.each([
    { code: 'JPY', first: 33, second: 34 },
    { code: 'EUR', first: 33.33, second: 33.34 },
    { code: 'KWD', first: 33.333, second: 33.334 },
  ])('counts a $code card’s statements in its decimals, down to the last payment', async ({ code, first, second }) => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const currency = await currencyFor(em, code);
    const visa = await card(em, owner, { currency });
    const row = (amount: number, day: string) => addTransaction(em, owner, { account: visa, amount, currency, date: at(day), status: 'BOOKED' });
    await row(-first, '2026-01-28');
    await row(-second, '2026-02-10');
    await row(first, '2026-03-01');

    expect((await summaries(owner.appuser, owner))[0]?.unpaid).toMatchObject({ balance: second, statementCount: 1 });

    await row(second, '2026-03-05');
    await row(-first, '2026-03-12');
    const [summary] = await summaries(owner.appuser, owner);
    expect(summary?.unpaid).toBeNull();
    expect(summary?.openStatement).toMatchObject({ balance: first, charges: first });
  });

  it('reports what an older statement still owes when the last closed one charged nothing', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const card1 = await card(em, owner, { name: 'January debt' });
    // The statement closing 25 January (due 10 February) charged 100; the one closing 25 February nothing.
    await addTransaction(em, owner, { account: card1, amount: -100, date: at('2026-01-10'), status: 'BOOKED' });

    const [summary] = await summaries(owner.appuser, owner);

    expect(summary?.unpaid).toEqual({ balance: 100, dueDate: '2026-02-10', statementCount: 1, status: 'overdue' });
  });

  it('adds up every closed statement still owing, due from the oldest', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const card1 = await card(em, owner, { name: 'Two months behind' });
    await addTransaction(em, owner, { account: card1, amount: -100, date: at('2026-01-10'), status: 'BOOKED' });
    await addTransaction(em, owner, { account: card1, amount: -50.25, date: at('2026-02-10'), status: 'BOOKED' });
    // Paid after both closes: it goes to January's statement first.
    await addTransaction(em, owner, { account: card1, amount: 40, date: at('2026-03-01'), status: 'BOOKED' });

    const [summary] = await summaries(owner.appuser, owner);

    expect(summary?.unpaid).toEqual({ balance: 110.25, dueDate: '2026-02-10', statementCount: 2, status: 'overdue' });
  });

  it('reports the closed statement as closed until its due day, and not at all once paid', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const unpaid = await card(em, owner, { name: 'A unpaid' });
    const paid = await card(em, owner, { name: 'B paid' });
    for (const account of [unpaid, paid]) await addTransaction(em, owner, { account, amount: -80, date: at('2026-02-10'), status: 'BOOKED' });
    await addTransaction(em, owner, { account: paid, amount: 80, date: at('2026-03-02'), status: 'BOOKED' });

    const onDueDay = await summaries(owner.appuser, owner, { today: new Date('2026-03-10T22:00:00.000Z') });

    expect(onDueDay.map((row) => [row.accountName, row.unpaid?.status ?? null, row.unpaid?.balance ?? null])).toEqual([
      ['A unpaid', 'closed', 80],
      ['B paid', null, null],
    ]);
  });

  it('lists a card with no activity with zero figures, and leaves out closed cards and other accounts', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const quiet = await card(em, owner, { name: 'Quiet card' });
    const closed = await card(em, owner, { name: 'Closed card' });
    closed.closed = true;
    await em.flush();

    const rows = await summaries(owner.appuser, owner);

    expect(rows).toEqual([{
      accountKey: quiet.accountKey,
      accountName: 'Quiet card',
      currency: 'EUR',
      installments: { amount: 0, count: 0 },
      openStatement: { balance: 0, charges: 0, dueDate: '2026-04-10', payments: 0, periodEnd: '2026-03-25', periodStart: '2026-02-26' },
      unpaid: null,
    }]);
  });

  it('lists only the cards the viewer can see, and nothing of another household', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const shared = await card(em, owner, { name: 'Shared card' });
    const ownerPrivate = await card(em, owner, { isPrivate: true, name: 'Owner private card' });
    const sharedWithPartner = await card(em, owner, { isPrivate: true, name: 'Private, shared with partner' });
    await addShare(em, owner, sharedWithPartner, partner, 'read');
    await addTransaction(em, owner, { account: ownerPrivate, amount: -999, date: at('2026-03-02'), status: 'BOOKED' });
    await plan(em, owner, ownerPrivate, [['2026-03-03', 999]]);
    const neighbour = await seedHousehold(em);
    await card(em, neighbour, { name: 'Neighbour card' });

    const forPartner = await summaries(partner, owner);
    const forOwner = await summaries(owner.appuser, owner);
    const forNeighbour = await summaries(neighbour.appuser, neighbour);

    expect(forPartner.map((row) => row.accountKey)).toEqual([sharedWithPartner.accountKey, shared.accountKey]);
    expect(JSON.stringify(forPartner)).not.toContain('999');
    expect(forOwner.map((row) => row.accountName)).toEqual(['Owner private card', 'Private, shared with partner', 'Shared card']);
    expect(forNeighbour.map((row) => row.accountName)).toEqual(['Neighbour card']);
  });

  it('keeps, under a member filter, the cards that member holds any part of', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const ownerCard = await card(em, owner, { name: 'Owner card' });
    const partnerCard = await card(em, owner, { name: 'Partner card', owner: partner });
    const jointCard = await card(em, owner, { name: 'Joint card' });
    jointCard.isJoint = true;
    const splitCard = await card(em, owner, { name: 'Split card' });
    await addOwnership(em, owner, splitCard, [[owner.appuser, 5000], [partner, 5000]]);
    await em.flush();

    const names = async (filter: Parameters<typeof singleMemberFilter>[0]) => (await summaries(owner.appuser, owner, { members: singleMemberFilter(filter) })).map((row) => row.accountName);

    expect(await names(owner.appuser.appuserKey)).toEqual(['Owner card', 'Split card']);
    expect(await names(partner.appuserKey)).toEqual(['Partner card', 'Split card']);
    expect(await names('shared')).toEqual(['Joint card']);
    expect((await summaries(owner.appuser, owner)).map((row) => row.accountKey).sort((a, b) => a - b))
      .toEqual([ownerCard, partnerCard, jointCard, splitCard].map((account) => account.accountKey).sort((a, b) => a - b));
  });

  it('reads every card in a fixed number of queries, however many cards there are', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const queriesFor = async () => {
      const spy = vi.spyOn(db.orm.em.getConnection(), 'execute');
      try {
        const rows = await summaries(owner.appuser, owner);
        return { cards: rows.length, queries: spy.mock.calls.length };
      } finally {
        spy.mockRestore();
      }
    };
    const first = await card(em, owner, { name: 'Card 1' });
    await addTransaction(em, owner, { account: first, amount: -10, date: at('2026-03-01'), status: 'BOOKED' });
    const one = await queriesFor();
    for (const name of ['Card 2', 'Card 3', 'Card 4']) {
      const account = await card(em, owner, { name });
      await addTransaction(em, owner, { account, amount: -10, date: at('2026-03-01'), status: 'BOOKED' });
    }

    const four = await queriesFor();

    expect([one.cards, four.cards]).toEqual([1, 4]);
    // The spy sees the queries at all, so the equality below is not 0 === 0.
    expect(one.queries).toBeGreaterThan(0);
    expect(four.queries).toBe(one.queries);
  });

  it('keeps each card\'s rows to its own statements when they are read together', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const visa = await card(em, owner, { name: 'Visa' });
    const amex = await card(em, owner, { name: 'Amex' });
    await addTransaction(em, owner, { account: visa, amount: -100, date: at('2026-03-01'), status: 'BOOKED' });
    await addTransaction(em, owner, { account: amex, amount: -7.5, date: at('2026-03-02'), status: 'BOOKED' });
    // A payment on one card never pays the other's statement.
    await addTransaction(em, owner, { account: amex, amount: 50, date: at('2026-03-03'), status: 'BOOKED' });

    const rows = await summaries(owner.appuser, owner);

    expect(rows.map((row) => [row.accountName, row.openStatement.charges, row.openStatement.payments, row.openStatement.balance])).toEqual([
      ['Amex', 7.5, 50, 0],
      ['Visa', 100, 0, 100],
    ]);
  });

  it('reads no other household\'s rows when asked for statement histories, even given its card', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const neighbour = await seedHousehold(em);
    const own = await card(em, owner, { name: 'Own card' });
    const theirs = await card(em, neighbour, { name: 'Neighbour card' });
    await addTransaction(em, owner, { account: own, amount: -20, date: at('2026-03-01'), status: 'BOOKED' });
    await addTransaction(em, neighbour, { account: theirs, amount: -999, date: at('2026-03-01'), status: 'BOOKED' });
    const cycle = { paymentDueDay: 10, statementCloseDay: 25 };

    const histories = await getCreditCardStatementHistories(db.em(), {
      cards: [own, theirs].map((account) => ({ accountKey: account.accountKey, creditLimit: null, currency: 'EUR', cycle })),
      tenantKey: owner.tenant.tenantKey,
      today: TODAY,
    });

    expect(histories.get(own.accountKey)?.find((statement) => statement.isCurrent)?.charges).toBe(20);
    expect(histories.get(theirs.accountKey)?.find((statement) => statement.isCurrent)?.charges).toBe(0);
    expect(JSON.stringify([...histories.values()])).not.toContain('999');
  });
});
