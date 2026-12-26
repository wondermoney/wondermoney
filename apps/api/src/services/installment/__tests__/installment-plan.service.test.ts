import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addAccount, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { Installment } from '@entity/Installment';
import { InstallmentPlan } from '@entity/InstallmentPlan';
import { Transaction } from '@entity/Transaction';
import { linkInstallmentsAfterImport } from '@service/account/account-statement-transaction';

import {
  createInstallmentPlan,
  deleteInstallmentPlan,
  describePlan,
  linkInstallment,
  linkPostedInstallments,
  listCommitments,
  listSuggestions,
  unlinkInstallment,
  updateInstallmentPlan,
} from '../installment-plan.service';

const utc = (day: string) => new Date(`${day}T12:00:00.000Z`);

/*
 * An installment plan's future installments are projections: they are schedule rows, never
 * transactions. A posted bank row is linked to its schedule row, which then reads as paid; the
 * posted row stays the only record of the money.
 */
describe('installment plans', () => {
  const postgresUrl = process.env['TEST_POSTGRES_URL'];
  const db = useTestDatabase({ postgresUrl });

  async function household() {
    const em = db.em();
    const owner = await seedHousehold(em);
    // A card closing at month end and due on the 10th.
    em.create(CreditCardDetail, { accountKey: owner.account, paymentDueDay: 10, statementCloseDay: 31, tenantKey: owner.tenant }, { partial: true });
    await em.flush();
    return { em, owner };
  }

  async function plan(em: EntityManager, owner: Household, input: { account?: Account; count?: number; description?: string; purchase?: string; total?: number } = {}) {
    const created = await createInstallmentPlan(em, {
      accountKey: (input.account ?? owner.account).accountKey,
      description: input.description ?? 'Lojas X',
      installmentCount: input.count ?? 3,
      purchaseDate: new Date(`${input.purchase ?? '2026-01-10'}T00:00:00.000Z`),
      totalAmount: input.total ?? 100,
    }, { tenant: owner.tenant, tenantKey: owner.tenant.tenantKey, user: owner.appuser });
    return em.findOneOrFail(InstallmentPlan, { installmentPlanKey: created.installmentPlanKey }, { populate: ['accountKey', 'accountKey.currencyKey', 'categoryKey'] });
  }

  const charge = (em: EntityManager, owner: Household, description: string, amount: number, day: string, account?: Account, status: 'BOOKED' | 'EXPIRED' | 'PENDING' | null = 'BOOKED') =>
    addTransaction(em, owner, { account, amount, date: utc(day), status }).then(async (row) => {
      row.description = description;
      await em.flush();
      return row;
    });

  const accountRows = (em: EntityManager, account: Account) => em.count(Transaction, { accountKey: { accountKey: account.accountKey }, deletedAt: null });

  it('creates N schedule rows that sum exactly to the total, and no transaction', async () => {
    const { em, owner } = await household();

    const created = await plan(em, owner, { count: 3, total: 100 });
    const described = await describePlan(em, created, utc('2026-01-01'));

    expect(described.installments.map((row) => row.amount)).toEqual([33.33, 33.33, 33.34]);
    expect(described.installments.map((row) => row.statementDate)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
    expect(described.remainingAmount).toBe(100);
    await expect(accountRows(em, owner.account)).resolves.toBe(0);
  });

  it('stores a total rounded once to the cent, half away from zero, from its digits', async () => {
    const { em, owner } = await household();

    const created = await plan(em, owner, { count: 3, total: 10.075 });
    const described = await describePlan(em, created, utc('2026-01-01'));

    expect(described.totalAmount).toBe(10.08);
    expect(described.installments.map((row) => row.amount)).toEqual([3.36, 3.36, 3.36]);
  });

  it('refuses a total that cannot give every installment a cent, on creation and on a reschedule', async () => {
    const { em, owner } = await household();
    const context = { tenant: owner.tenant, tenantKey: owner.tenant.tenantKey, user: owner.appuser };

    await expect(plan(em, owner, { count: 2, total: 0.01 })).rejects.toMatchObject({ status: 400 });
    await expect(plan(em, owner, { count: 2, total: 0.004 })).rejects.toMatchObject({ status: 400 });
    const created = await plan(em, owner, { count: 2, total: 0.02 });
    await expect(updateInstallmentPlan(em, created, { installmentCount: 3 }, context)).rejects.toMatchObject({ status: 400 });
  });

  describe('in a currency without two decimals', () => {
    async function card(code: string) {
      const { em, owner } = await household();
      const account = await addAccount(em, owner, { currency: await currencyFor(em, code), name: `${code} card` });
      return { account, context: { tenant: owner.tenant, tenantKey: owner.tenant.tenantKey, user: owner.appuser }, em, owner };
    }
    const amountsOf = async (em: EntityManager, planned: InstallmentPlan) => (await describePlan(em, planned, utc('2026-01-01'))).installments.map((row) => row.amount);

    /** A plan as it was stored when every currency was split in hundredths. */
    async function inHundredths(code: string, total: number, amounts: number[]) {
      const at = await card(code);
      const planned = await plan(at.em, at.owner, { account: at.account, count: amounts.length, total: 1000 });
      await at.em.nativeUpdate(InstallmentPlan, { installmentPlanKey: planned.installmentPlanKey }, { totalAmount: total });
      for (const [index, amount] of amounts.entries()) {
        await at.em.nativeUpdate(Installment, { installmentNumber: index + 1, installmentPlanKey: planned }, { amount });
      }
      at.em.clear();
      const stored = await at.em.findOneOrFail(InstallmentPlan, { installmentPlanKey: planned.installmentPlanKey }, { populate: ['accountKey', 'accountKey.currencyKey', 'categoryKey'] });
      return { ...at, planned: stored };
    }

    it.each([
      { amounts: [33, 33, 34], code: 'JPY', entered: 99.5, total: 100 },
      { amounts: [33.33, 33.33, 33.34], code: 'EUR', entered: 99.995, total: 100 },
      { amounts: [33.333, 33.333, 33.334], code: 'KWD', entered: 99.9995, total: 100 },
    ])('stores and splits a $code total in its smallest amounts', async ({ amounts, code, entered, total }) => {
      const { account, em, owner } = await card(code);

      const described = await describePlan(em, await plan(em, owner, { account, count: 3, total: entered }), utc('2026-01-01'));

      expect(described.installments.map((row) => row.amount)).toEqual(amounts);
      expect(described).toMatchObject({ remainingAmount: total, totalAmount: total });
    });

    it('refuses a yen total with less than a yen for each installment, and takes one with a fils each', async () => {
      const yen = await card('JPY');
      await expect(plan(yen.em, yen.owner, { account: yen.account, count: 6, total: 5 })).rejects.toMatchObject({ status: 400 });

      const dinar = await addAccount(yen.em, yen.owner, { currency: await currencyFor(yen.em, 'KWD'), name: 'Dinar card' });
      await expect(amountsOf(yen.em, await plan(yen.em, yen.owner, { account: dinar, count: 6, total: 0.007 }))).resolves.toEqual([0.001, 0.001, 0.001, 0.001, 0.001, 0.002]);
    });

    it('says how much of a dinar plan is paid, posted and still to come to the fils', async () => {
      const { account, em, owner } = await card('KWD');
      await charge(em, owner, 'LOJAS X PARC 01/03', -33.333, '2026-01-10', account);
      const planned = await plan(em, owner, { account });

      const described = await describePlan(em, planned, utc('2026-01-20'));

      expect(described).toMatchObject({ paidAmount: 33.333, remainingAmount: 66.667 });
      expect(described.installments[0]).toMatchObject({ postedAmount: 33.333, status: 'paid' });
      const [commitment] = await listCommitments(em, { tenantKey: owner.tenant.tenantKey, today: utc('2026-01-20') });
      expect(commitment).toMatchObject({ remainingAmount: 66.667 });
    });

    it('leaves the installments of an older yen plan as stored when its total and number are not edited', async () => {
      const older = [33.5, 33.5, 33.51];
      const { context, em, planned } = await inHundredths('JPY', 100.51, older);

      await updateInstallmentPlan(em, planned, { purchaseDate: new Date('2026-01-12T00:00:00.000Z') }, context, utc('2026-01-12'));
      await updateInstallmentPlan(em, planned, { description: 'Lojas Y', installmentCount: 3, totalAmount: 100.51 }, context, utc('2026-01-12'));

      await expect(amountsOf(em, planned)).resolves.toEqual(older);
      expect(planned.totalAmount).toBe(100.51);
    });

    it('moves the date of an older yen plan with less than a yen for each installment', async () => {
      const older = [...Array<number>(11).fill(0.41), 0.49];
      const { context, em, planned } = await inHundredths('JPY', 5, older);

      await updateInstallmentPlan(em, planned, { purchaseDate: new Date('2026-01-12T00:00:00.000Z') }, context, utc('2026-01-12'));

      await expect(amountsOf(em, planned)).resolves.toEqual(older);
      await expect(updateInstallmentPlan(em, planned, { installmentCount: 11 }, context, utc('2026-01-12'))).rejects.toMatchObject({ status: 400 });
    });

    it('splits what is left of an edited older yen plan in whole yen, around the paid ones, to the exact total', async () => {
      const { account, context, em, owner, planned } = await inHundredths('JPY', 100, [33.33, 33.33, 33.34]);
      await linkInstallment(em, planned, 1, (await charge(em, owner, 'Loja', -33, '2026-01-11', account)).transactionKey);

      await updateInstallmentPlan(em, planned, { totalAmount: 200 }, context, utc('2026-01-12'));

      await expect(amountsOf(em, planned)).resolves.toEqual([33.33, 83, 83.67]);
    });

    it('refuses an edit that leaves an older yen plan less than a yen for each open installment', async () => {
      const { account, context, em, owner, planned } = await inHundredths('JPY', 100, [33.33, 33.33, 33.34]);
      await linkInstallment(em, planned, 1, (await charge(em, owner, 'Loja', -33, '2026-01-11', account)).transactionKey);

      await expect(updateInstallmentPlan(em, planned, { totalAmount: 35 }, context, utc('2026-01-12'))).rejects.toMatchObject({ status: 400 });
    });

    it.each([
      { code: 'JPY', plans: [33, 33, 34], posted: [34, 33, 33] },
      { code: 'KWD', plans: [33.33, 33.33, 33.34], posted: [33.333, 33.333, 33.334] },
    ])('links the $code installments a bank posted, with its rounding on another one or an older split', async ({ code, plans, posted }) => {
      const { account, em, owner } = await inHundredths(code, 100, plans);
      for (const [index, amount] of posted.entries()) await charge(em, owner, `LOJAS X PARC 0${index + 1}/03`, -amount, `2026-0${index + 1}-10`, account);

      await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(3);
    });

    // Each row: a plan of `count` parts, the charges posted for one of its installments in date order, and which of them it links.
    it.each([
      { charges: [1008, 1000], code: 'JPY', count: 12, linked: 1, name: 'the exact charge, not an earlier one 8 yen off', number: 2, total: 12_000 },
      { charges: [1008], code: 'JPY', count: 12, linked: null, name: 'nothing 8 yen off an even split', number: 2, total: 12_000 },
      { charges: [1001], code: 'JPY', count: 12, linked: 0, name: 'the bank rounding by a yen', number: 2, total: 12_000 },
      { charges: [1002], code: 'JPY', count: 12, linked: null, name: 'nothing two yen off an even split', number: 2, total: 12_000 },
      { charges: [1007], code: 'JPY', count: 12, linked: 0, name: 'a remainder the bank put on the first one', number: 1, total: 12_007 },
      { charges: [1009], code: 'JPY', count: 12, linked: null, name: 'nothing past the remainder and a yen', number: 1, total: 12_007 },
      { charges: [129], code: 'JPY', count: 120, linked: null, name: 'nothing that is many times a small installment', number: 1, total: 1199 },
      { charges: [9], code: 'JPY', count: 120, linked: 0, name: 'the exact charge of a small installment', number: 1, total: 1199 },
      { charges: [10.08, 10], code: 'EUR', count: 12, linked: 1, name: 'the exact charge, not an earlier one 8 cents off', number: 2, total: 120 },
      { charges: [10.12], code: 'EUR', count: 12, linked: 0, name: 'a charge a cent per installment off', number: 2, total: 120 },
      { charges: [10.13], code: 'EUR', count: 12, linked: null, name: 'nothing further off', number: 2, total: 120 },
      { charges: [10.004, 10], code: 'KWD', count: 12, linked: 1, name: 'the exact charge, not an earlier one 4 fils off', number: 2, total: 120 },
      { charges: [10.12], code: 'KWD', count: 12, linked: 0, name: 'a charge ten fils per installment off', number: 2, total: 120 },
      { charges: [10.13], code: 'KWD', count: 12, linked: null, name: 'nothing further off', number: 2, total: 120 },
    ])('links $name ($code)', async ({ charges, code, count, linked, number, total }) => {
      const { account, em, owner } = await card(code);
      const planned = await plan(em, owner, { account, count, total });
      const posted: Transaction[] = [];
      for (const [index, amount] of charges.entries()) posted.push(await charge(em, owner, `LOJAS X PARC ${number}/${count}`, -amount, `2026-02-0${index + 1}`, account));

      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });

      const described = await describePlan(em, planned, utc('2026-02-20'));
      expect(described.installments[number - 1]?.transactionKey).toBe(linked === null ? null : posted[linked]?.transactionKey);
    });

    it.each([
      { code: 'JPY', exact: 1666, near: 1667, total: 20_000 },
      { code: 'EUR', exact: 8.33, near: 8.34, total: 100 },
    ])('links the near charge of the plan\'s own shop before the exact one of another ($code)', async ({ code, exact, near, total }) => {
      const { account, em, owner } = await card(code);
      const planned = await plan(em, owner, { account, count: 12, description: 'Loja A', total });
      const other = await charge(em, owner, 'LOJA B PARC 02/12', -exact, '2026-02-01', account);
      const own = await charge(em, owner, 'LOJA A PARC 02/12', -near, '2026-02-05', account);

      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });

      expect((await describePlan(em, planned, utc('2026-02-20'))).installments[1]?.transactionKey).toBe(own.transactionKey);
      expect(other.installmentPlanKey ?? null).toBeNull();
    });

    it('still prefers the exact charge among those of the plan\'s own shop', async () => {
      const { account, em, owner } = await card('JPY');
      const planned = await plan(em, owner, { account, count: 12, description: 'Loja A', total: 20_000 });
      await charge(em, owner, 'LOJA A PARC 02/12', -1667, '2026-02-01', account);
      const exact = await charge(em, owner, 'LOJA A PARC 02/12', -1666, '2026-02-05', account);

      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });

      expect((await describePlan(em, planned, utc('2026-02-20'))).installments[1]?.transactionKey).toBe(exact.transactionKey);
    });

    it.each([
      { code: 'JPY', count: 12, first: 1667, last: 1663, name: 'every part rounded up and a lower last one', regular: 1667, total: 20_000 },
      { code: 'EUR', count: 12, first: 8.34, last: 8.26, name: 'every part rounded up and a lower last one', regular: 8.34, total: 100 },
      { code: 'JPY', count: 36, first: 170, last: 138, name: 'the remainder on the first one', regular: 138, total: 5000 },
      { code: 'EUR', count: 36, first: 1.7, last: 1.38, name: 'the remainder on the first one', regular: 1.38, total: 50 },
    ])('links every $code charge of a bank with $name', async ({ code, count, first, last, regular, total }) => {
      const { account, em, owner } = await card(code);
      await plan(em, owner, { account, count, total });
      const amounts = Array.from({ length: count }, (_, index) => index === 0 ? first : index === count - 1 ? last : regular);
      expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBeCloseTo(total, 6);
      for (const [index, amount] of amounts.entries()) await charge(em, owner, `LOJAS X PARC ${index + 1}/${count}`, -amount, '2026-02-01', account);

      await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(count);
    });

    it('links the other charges when an old plan is too small for its currency to split', async () => {
      const { account, em, owner } = await inHundredths('JPY', 11.6, [...Array<number>(11).fill(0.96), 1.04]);
      await charge(em, owner, 'LOJAS X PARC 02/12', -5, '2026-02-01', account);
      await plan(em, owner, { account, count: 3, description: 'Sofa', total: 3000 });
      await charge(em, owner, 'SOFA PARC 01/3', -1000, '2026-02-01', account);

      await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(1);
    });

    it('takes the remainder on the first or last yen installment only', async () => {
      const { account, em, owner } = await card('JPY');
      await plan(em, owner, { account, count: 12, total: 12_008 });
      await charge(em, owner, 'LOJA B PARC 02/12', -1008, '2026-02-01', account);

      await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(0);
    });

    it('lets the purchase name choose between two plans before an exact amount does', async () => {
      const { account, em, owner } = await card('EUR');
      const exact = await plan(em, owner, { account, description: 'Loja A', total: 30 });
      const named = await plan(em, owner, { account, description: 'Loja B', total: 30.03 });
      await charge(em, owner, 'LOJA B PARC 02/03', -10, '2026-02-10', account);

      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });

      expect((await describePlan(em, exact, utc('2026-02-20'))).paidCount).toBe(0);
      expect((await describePlan(em, named, utc('2026-02-20'))).paidCount).toBe(1);
    });

    it.each([
      { code: 'JPY', installmentAmount: 33, posted: [33, 33, 34], totalAmount: 100 },
      { code: 'KWD', installmentAmount: 33.333, posted: [33.333, 33.333, 33.334], totalAmount: 100 },
    ])('suggests one $code plan with the amounts as posted', async ({ code, installmentAmount, posted, totalAmount }) => {
      const { account, em, owner } = await card(code);
      for (const [index, amount] of posted.entries()) await charge(em, owner, `LOJAS X PARC 0${index + 1}/03`, -amount, `2026-0${index + 1}-10`, account);

      await expect(listSuggestions(em, { tenantKey: owner.tenant.tenantKey, today: utc('2026-03-20') })).resolves.toEqual([expect.objectContaining({ currency: code, installmentAmount, totalAmount })]);
    });
  });

  it('links a posted bank installment to its schedule row as paid, without a second row', async () => {
    const { em, owner } = await household();
    const created = await plan(em, owner);
    await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    const second = await charge(em, owner, 'LOJAS X PARC 02/03', -33.33, '2026-02-10');

    await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(2);
    const described = await describePlan(em, created, utc('2026-02-20'));

    expect(described.installments.map((row) => row.status)).toEqual(['paid', 'paid', 'upcoming']);
    expect(described.installments[1]).toMatchObject({ postedAmount: 33.33, postedDate: '2026-02-10', transactionKey: second.transactionKey });
    expect(described).toMatchObject({ paidCount: 2, remainingAmount: 33.34, remainingCount: 1 });
    // The bank's two rows are the only transactions: the plan added none and the link added none.
    await expect(accountRows(em, owner.account)).resolves.toBe(2);
    // Linking again finds nothing new.
    await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(0);
  });

  it('uses the exact rounded amount at the automatic linking tolerance', async () => {
    const { em, owner } = await household();
    const created = await plan(em, owner, { count: 2, total: 2.06 });
    const first = await charge(em, owner, 'LOJAS X PARC 01/02', -1.005, '2026-01-10');
    await charge(em, owner, 'LOJAS X PARC 02/02', -1.0049, '2026-02-10');

    await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(1);

    const described = await describePlan(em, created, utc('2026-02-20'));
    expect(described.installments.map((row) => row.transactionKey)).toEqual([first.transactionKey, null]);
  });

  it('links the installments a bank already posted when the plan is created', async () => {
    const { em, owner } = await household();
    await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');

    const created = await plan(em, owner);
    const described = await describePlan(em, created, utc('2026-01-20'));

    expect(described.installments.map((row) => row.status)).toEqual(['paid', 'upcoming', 'upcoming']);
  });

  it('links a pending charge only once it posts, never one the bank dropped, and a row with no status as posted', async () => {
    const { em, owner } = await household();
    const created = await plan(em, owner);
    const pending = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10', undefined, 'PENDING');
    const dropped = await charge(em, owner, 'LOJAS X PARC 02/03', -33.33, '2026-02-10', undefined, 'EXPIRED');
    // Hand-entered and older rows carry no status; they are posted.
    const unstated = await charge(em, owner, 'LOJAS X PARC 03/03', -33.34, '2026-03-10', undefined, null);
    const tenantKey = owner.tenant.tenantKey;

    await expect(linkPostedInstallments(em, { tenantKey })).resolves.toBe(1);
    expect((await describePlan(em, created, utc('2026-03-20'))).installments.map((row) => row.transactionKey)).toEqual([null, null, unstated.transactionKey]);

    // When the bank posts the charge, the sync promotes the pending row in place; its linking pass, over every unlinked charge, then picks it up.
    pending.transactionStatusKey = owner.statuses.BOOKED;
    await em.flush();
    await expect(linkPostedInstallments(em, { tenantKey })).resolves.toBe(1);

    const described = await describePlan(em, created, utc('2026-03-20'));
    expect(described.installments.map((row) => [row.status, row.transactionKey])).toEqual([['paid', pending.transactionKey], ['unmatched', null], ['paid', unstated.transactionKey]]);
    expect((await em.fork().findOneOrFail(Transaction, { transactionKey: dropped.transactionKey }, { filters: false })).installmentPlanKey).toBeNull();
  });

  it.each([
    ['EXPIRED', 'manual link'],
    ['EXPIRED', 'bank sync'],
    ['PENDING', 'manual link'],
    ['PENDING', 'bank sync'],
  ] as const)('can replace an installment payment that became %s through %s', async (status, method) => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const old = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    await linkInstallment(em, purchase, 1, old.transactionKey);
    await em.nativeUpdate(Transaction, { transactionKey: old.transactionKey }, { transactionStatusKey: owner.statuses[status] });

    const next = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-11');
    const write = db.em();
    if (method === 'manual link') await linkInstallment(write, purchase, 1, next.transactionKey);
    else await linkPostedInstallments(write, { tenantKey: owner.tenant.tenantKey });

    const described = await describePlan(db.em(), purchase, utc('2026-01-12'));
    expect(described.installments[0]).toMatchObject({ status: 'paid', transactionKey: next.transactionKey });
    expect(await db.em().findOneOrFail(Transaction, { transactionKey: old.transactionKey }, { filters: false })).toMatchObject({ installmentNumber: null, installmentPlanKey: null });
  });

  it('keeps the previous link when a replacement rolls back', async () => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const old = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    await linkInstallment(em, purchase, 1, old.transactionKey);
    await em.nativeUpdate(Transaction, { transactionKey: old.transactionKey }, { transactionStatusKey: owner.statuses.EXPIRED });
    const next = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-11');

    await expect(db.em().transactional(async (tx) => {
      await linkInstallment(tx, purchase, 1, next.transactionKey);
      throw new Error('transaction stopped');
    })).rejects.toThrow('transaction stopped');

    const original = await db.em().findOneOrFail(Transaction, { transactionKey: old.transactionKey }, { filters: false });
    expect(original.installmentPlanKey?.installmentPlanKey).toBe(purchase.installmentPlanKey);
    expect((await db.em().findOneOrFail(Transaction, { transactionKey: next.transactionKey })).installmentPlanKey).toBeNull();
  });

  it.runIf(postgresUrl)('lets just one of two concurrent replacements claim an expired installment', async () => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const old = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    await linkInstallment(em, purchase, 1, old.transactionKey);
    await em.nativeUpdate(Transaction, { transactionKey: old.transactionKey }, { transactionStatusKey: owner.statuses.EXPIRED });
    const first = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-11');
    const second = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-12');

    const results = await Promise.allSettled([
      linkInstallment(db.em(), purchase, 1, first.transactionKey),
      linkInstallment(db.em(), purchase, 1, second.transactionKey),
    ]);

    expect(results).toEqual(expect.arrayContaining([
      { status: 'fulfilled', value: undefined },
      { reason: expect.objectContaining({ code: 'installment_already_paid' }), status: 'rejected' },
    ]));
    const linked = await db.em().findOneOrFail(Transaction, { deletedAt: null, installmentNumber: 1, installmentPlanKey: purchase });
    expect([first.transactionKey, second.transactionKey]).toContain(linked.transactionKey);
  });

  it.runIf(postgresUrl)('keeps the original installment payment when it posts during replacement', async () => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const old = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    await linkInstallment(em, purchase, 1, old.transactionKey);
    const oldKey = { transactionKey: old.transactionKey };
    await em.nativeUpdate(Transaction, oldKey, { transactionStatusKey: owner.statuses.PENDING });
    const next = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-11');
    const booking = db.em();
    const replacement = db.em();
    setTenantContext(replacement, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });
    await booking.begin();
    const [{ pid }] = await booking.getConnection().execute<[{ pid: number }]>('select pg_backend_pid() as pid', [], 'all', booking.getTransactionContext());
    await booking.nativeUpdate(Transaction, oldKey, { transactionStatusKey: owner.statuses.BOOKED });

    const result = Promise.allSettled([linkInstallment(replacement, purchase, 1, next.transactionKey)]);
    try {
      await expect.poll(async () => {
        const [{ blocked }] = await em.getConnection().execute<[{ blocked: boolean }]>('select exists (select 1 from pg_stat_activity where ? = any(pg_blocking_pids(pid))) as blocked', [pid]);
        return blocked;
      }).toBe(true);
    } finally {
      await booking.commit();
      await result;
    }

    expect(await result).toEqual([{ reason: expect.objectContaining({ code: 'installment_already_paid' }), status: 'rejected' }]);
    const linked = await db.em().findOneOrFail(Transaction, { deletedAt: null, installmentNumber: 1, installmentPlanKey: purchase });
    expect(linked.transactionKey).toBe(old.transactionKey);
  });

  it('only counts a saved installment payment while its transaction is posted', async () => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const linked = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    await linkInstallment(em, purchase, 1, linked.transactionKey);
    const key = { transactionKey: linked.transactionKey };

    await em.nativeUpdate(Transaction, key, { transactionStatusKey: owner.statuses.PENDING });
    expect((await describePlan(db.em(), purchase, utc('2026-01-09'))).installments[0]).toMatchObject({ status: 'upcoming', transactionKey: null });

    await em.nativeUpdate(Transaction, key, { transactionStatusKey: owner.statuses.BOOKED });
    expect((await describePlan(db.em(), purchase, utc('2026-01-12'))).installments[0]).toMatchObject({ status: 'paid', transactionKey: linked.transactionKey });
  });

  it('rejects a zero-value manual link while allowing a posted statement payment', async () => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const empty = await charge(em, owner, 'Zero-value row', 0, '2026-01-10');
    await expect(linkInstallment(em, purchase, 1, empty.transactionKey)).rejects.toThrow('nonzero payment');
    const payment = await charge(em, owner, 'Statement payment', 33.33, '2026-01-10');
    await linkInstallment(em, purchase, 1, payment.transactionKey);
    expect((await describePlan(em, purchase, utc('2026-01-12'))).paidCount).toBe(1);
  });

  it('reopens a paid installment reversed by the bank and lets a new charge take its place', async () => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const linked = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    await linkInstallment(em, purchase, 1, linked.transactionKey);
    await em.nativeUpdate(Transaction, { transactionKey: linked.transactionKey }, {
      editedSettlementAmount: -33.33, uneditedSettlementAmount: 33.33,
    });

    expect((await describePlan(db.em(), purchase, utc('2026-01-12'))).installments[0]).toMatchObject({
      postedAmount: null, status: 'unmatched', transactionKey: null,
    });
    const replacement = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-11');
    await expect(linkPostedInstallments(db.em(), { tenantKey: owner.tenant.tenantKey })).resolves.toBe(1);
    expect((await describePlan(db.em(), purchase, utc('2026-01-12'))).installments[0]).toMatchObject({
      postedAmount: 33.33, status: 'paid', transactionKey: replacement.transactionKey,
    });
  });

  it('uses the corrected debit for automatic matches and suggestions', async () => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const corrected = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    const reversed = await charge(em, owner, 'LOJAS X PARC 02/03', -33.33, '2026-02-10');
    await em.nativeUpdate(Transaction, { transactionKey: corrected.transactionKey }, {
      editedSettlementAmount: -33.33, uneditedSettlementAmount: -12,
    });
    await em.nativeUpdate(Transaction, { transactionKey: reversed.transactionKey }, {
      editedSettlementAmount: -33.33, uneditedSettlementAmount: 33.33,
    });

    await expect(linkPostedInstallments(db.em(), { tenantKey: owner.tenant.tenantKey })).resolves.toBe(0);
    await expect(listSuggestions(db.em(), { tenantKey: owner.tenant.tenantKey, today: utc('2026-03-01') })).resolves.toMatchObject([
      { installmentAmount: 12, totalAmount: 36, transactions: [{ amount: 12, transactionKey: corrected.transactionKey }] },
    ]);
    await linkInstallment(db.em(), purchase, 1, corrected.transactionKey);
    expect((await describePlan(db.em(), purchase, utc('2026-03-01'))).installments[0]?.postedAmount).toBe(12);
  });

  it('leaves a row that does not fit the plan for the user to link', async () => {
    const { em, owner } = await household();
    const otherCard = await addAccount(em, owner, { name: 'Other card' });
    const created = await plan(em, owner);
    await charge(em, owner, 'LOJAS X PARC 02/03', -50, '2026-02-10'); // another amount
    await charge(em, owner, 'LOJAS X PARC 02/04', -33.33, '2026-02-10'); // another count
    await charge(em, owner, 'LOJAS X PARC 02/03', -33.33, '2026-02-10', otherCard); // another card
    await charge(em, owner, 'LOJAS X PARC 02/03', -33.33, '2027-06-10'); // long after the schedule

    await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(0);
    expect((await describePlan(em, created, utc('2026-01-01'))).paidCount).toBe(0);
  });

  it('automatically matches charges only, even when a positive row has the exact marker, amount and date', async () => {
    const { em, owner } = await household();
    const created = await plan(em, owner);
    await charge(em, owner, 'LOJAS X PARC 01/03', 33.33, '2026-01-10');
    const negative = await charge(em, owner, 'LOJAS X PARC 02/03', -33.33, '2026-02-10');
    await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(1);
    expect((await describePlan(em, created, utc('2026-03-20'))).installments.map((row) => row.transactionKey)).toEqual([null, negative.transactionKey, null]);
  });

  it('lets the purchase name choose between two plans that both fit', async () => {
    const { em, owner } = await household();
    const shoes = await plan(em, owner, { description: 'Shoe shop' });
    const phone = await plan(em, owner, { description: 'Phone shop' });
    await charge(em, owner, 'PHONE SHOP PARC 02/03', -33.33, '2026-02-10');
    await charge(em, owner, 'SOMEWHERE PARC 03/03', -33.34, '2026-03-10');

    await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(1);
    expect((await describePlan(em, phone, utc('2026-01-01'))).paidCount).toBe(1);
    expect((await describePlan(em, shoes, utc('2026-01-01'))).paidCount).toBe(0);
  });

  it('keeps the links when a plan is rescheduled, and refuses fewer installments than are paid', async () => {
    const { em, owner } = await household();
    const created = await plan(em, owner);
    await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    await charge(em, owner, 'LOJAS X PARC 02/03', -33.33, '2026-02-10');
    await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });
    const context = { tenant: owner.tenant, tenantKey: owner.tenant.tenantKey, user: owner.appuser };

    await updateInstallmentPlan(em, created, { totalAmount: 100.01 }, context, utc('2026-02-20'));
    const described = await describePlan(em, created, utc('2026-02-20'));

    expect(described.installments.map((row) => row.amount)).toEqual([33.33, 33.33, 33.35]);
    expect(described.paidCount).toBe(2);
    await expect(updateInstallmentPlan(em, created, { installmentCount: 1 }, context, utc('2026-02-20'))).rejects.toThrow(/already paid/);
  });

  describe('editing the amount, number or purchase date', () => {
    const MARCH_15 = utc('2026-03-15');
    const edit = async (em: EntityManager, owner: Household, planned: InstallmentPlan, input: { count?: number; purchase?: string; total?: number }, today = MARCH_15) => {
      await updateInstallmentPlan(em, planned, {
        ...(input.count === undefined ? {} : { installmentCount: input.count }),
        ...(input.purchase === undefined ? {} : { purchaseDate: new Date(`${input.purchase}T00:00:00.000Z`) }),
        ...(input.total === undefined ? {} : { totalAmount: input.total }),
      }, { tenant: owner.tenant, tenantKey: owner.tenant.tenantKey, user: owner.appuser }, today);
    };
    const shown = async (em: EntityManager, planned: InstallmentPlan) =>
      (await describePlan(em, planned, MARCH_15)).installments.map((row) => [row.scheduledDate, row.amount, row.status]);

    const planned = async (em: EntityManager, created: InstallmentPlan) => (await shown(em, created)).map(([date, amount]) => [date, amount]);

    /** Four installments from 10 January: the first is paid, the second's statement has closed, the others are open. */
    async function startedPlan(input: { account?: Account; total?: number } = {}) {
      const { em, owner } = await household();
      const account = input.account ?? owner.account;
      const planned = await plan(em, owner, { account, count: 4, total: input.total ?? 120 });
      const payment = await charge(em, owner, 'Loja', -30, '2026-01-11', account);
      await linkInstallment(em, planned, 1, payment.transactionKey);
      return { em, owner, planned };
    }

    it('leaves paid and closed ones alone, and shares what is left of the total among the others', async () => {
      const { em, owner, planned } = await startedPlan();

      await edit(em, owner, planned, { count: 5, purchase: '2026-01-25', total: 200 });

      await expect(shown(em, planned)).resolves.toEqual([
        ['2026-01-10', 30, 'paid'],
        ['2026-02-10', 30, 'unmatched'],
        ['2026-03-25', 46.66, 'upcoming'],
        ['2026-04-25', 46.66, 'upcoming'],
        ['2026-05-25', 46.68, 'upcoming'],
      ]);
    });

    it('moves no amount when only the date changes, and no date when only the amount does', async () => {
      const { em, owner, planned: created } = await startedPlan({ total: 100.03 });

      await edit(em, owner, created, { purchase: '2026-01-12' });
      await expect(planned(em, created)).resolves.toEqual([['2026-01-10', 25], ['2026-02-10', 25], ['2026-03-12', 25], ['2026-04-12', 25.03]]);

      await edit(em, owner, created, { count: 4, purchase: '2026-01-12', total: 100.03 });
      await expect(planned(em, created)).resolves.toEqual([['2026-01-10', 25], ['2026-02-10', 25], ['2026-03-12', 25], ['2026-04-12', 25.03]]);

      await edit(em, owner, created, { total: 110 });
      await expect(planned(em, created)).resolves.toEqual([['2026-01-10', 25], ['2026-02-10', 25], ['2026-03-12', 30], ['2026-04-12', 30]]);
    });

    it('keeps the order after a paid one on an account with no statement cycle', async () => {
      const { em, owner } = await household();
      const account = await addAccount(em, owner, { name: 'No cycle' });
      const created = await plan(em, owner, { account, count: 3, total: 90 });
      await linkInstallment(em, created, 1, (await charge(em, owner, 'Loja', -30, '2026-01-11', account)).transactionKey);

      await edit(em, owner, created, { purchase: '2025-10-05' });

      await expect(planned(em, created)).resolves.toEqual([['2026-01-10', 30], ['2026-02-05', 30], ['2026-03-05', 30]]);
    });

    it.each([
      { case: 'drop a closed installment', edited: { count: 1 }, message: /Installment 2 is already paid or on a closed statement/ },
      { case: 'leave nothing for each open one', edited: { total: 60.01 }, message: /60/ },
      { case: 'end on the closed ones with another total', edited: { count: 2, total: 100 }, message: /60/ },
    ])('refuses to $case, and changes nothing', async ({ edited, message }) => {
      const { em, owner, planned } = await startedPlan();
      const before = await shown(em, planned);

      await expect(edit(db.em(), owner, planned, edited)).rejects.toMatchObject({ message: expect.stringMatching(message), status: 400 });

      const stored = await db.em().findOneOrFail(InstallmentPlan, { installmentPlanKey: planned.installmentPlanKey }, { populate: ['accountKey', 'accountKey.currencyKey', 'categoryKey'] });
      expect(stored).toMatchObject({ installmentCount: 4 });
      await expect(shown(db.em(), stored)).resolves.toEqual(before);
    });

    it('refuses another purchase date once no installment is open, unless the plan gets longer', async () => {
      const { em, owner, planned } = await startedPlan();
      const june = utc('2026-06-15');

      await expect(edit(db.em(), owner, planned, { purchase: '2026-05-10' }, june)).rejects.toMatchObject({ status: 400 });
      await expect(edit(db.em(), owner, planned, { purchase: '2026-01-10' }, june)).resolves.toBeUndefined();

      await edit(em, owner, planned, { count: 5, purchase: '2026-02-20', total: 150 }, june);
      expect((await shown(em, planned)).map(([date]) => date)).toEqual(['2026-01-10', '2026-02-10', '2026-03-10', '2026-04-10', '2026-06-20']);
    });

    it('ends the plan on the closed ones when they make up the total', async () => {
      const { em, owner, planned } = await startedPlan();

      await edit(em, owner, planned, { count: 2, total: 60 });

      await expect(shown(em, planned)).resolves.toEqual([['2026-01-10', 30, 'paid'], ['2026-02-10', 30, 'unmatched']]);
    });
  });

  it.each(['PENDING', 'EXPIRED'] as const)('clears a %s link to an installment removed from the schedule', async (status) => {
    const { em, owner } = await household();
    const purchase = await plan(em, owner);
    const payment = await charge(em, owner, 'LOJAS X PARC 03/03', -33.34, '2026-03-10');
    await linkInstallment(em, purchase, 3, payment.transactionKey);
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { transactionStatusKey: owner.statuses[status] });
    const context = { tenant: owner.tenant, tenantKey: owner.tenant.tenantKey, user: owner.appuser };

    await updateInstallmentPlan(db.em(), purchase, { installmentCount: 2 }, context, utc('2026-02-15'));

    const transaction = await db.em().findOneOrFail(Transaction, { transactionKey: payment.transactionKey });
    expect(transaction).toMatchObject({ installmentNumber: null, installmentPlanKey: null });
  });

  it('sums the upcoming installments of every plan on a card as its remaining commitment', async () => {
    const { em, owner } = await household();
    const otherCard = await addAccount(em, owner, { name: 'Other card' });
    await plan(em, owner, { count: 3, purchase: '2026-01-10', total: 300 });
    await plan(em, owner, { count: 2, description: 'Sofa', purchase: '2026-02-15', total: 50 });
    await plan(em, owner, { account: otherCard, count: 4, total: 400 });
    await charge(em, owner, 'LOJAS X PARC 02/03', -100, '2026-02-10');
    await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });

    // On 1 February the first installment has passed unmatched, the second is paid, the third is to come.
    const commitments = await listCommitments(em, { tenantKey: owner.tenant.tenantKey, today: utc('2026-02-01') });
    const card = commitments.find((entry) => entry.accountKey === owner.account.accountKey);

    expect(card).toMatchObject({ activePlanCount: 2, currency: 'EUR', remainingAmount: 150, remainingCount: 3 });
    expect(card?.nextInstallment).toMatchObject({ amount: 25, date: '2026-02-15', description: 'Sofa', installmentNumber: 1 });
    expect(commitments.find((entry) => entry.accountKey === otherCard.accountKey)?.remainingAmount).toBe(300);
  });

  it('sends a card stored with a blank name with no name, on its plans, its commitment and its suggestions', async () => {
    const { em, owner } = await household();
    const blank = await addAccount(em, owner, { name: '   ' });
    const created = await plan(em, owner, { account: blank });
    await charge(em, owner, 'SOFA PARC 01/03', -50, '2026-01-20', blank);
    await charge(em, owner, 'SOFA PARC 02/03', -50, '2026-02-20', blank);

    const described = await describePlan(em, created, utc('2026-02-01'));
    const commitments = await listCommitments(em, { tenantKey: owner.tenant.tenantKey, today: utc('2026-02-01') });
    const suggestions = await listSuggestions(em, { tenantKey: owner.tenant.tenantKey, today: utc('2026-03-01') });

    expect(described.accountName).toBeNull();
    expect(commitments.find((entry) => entry.accountKey === blank.accountKey)?.accountName).toBeNull();
    expect(suggestions.filter((entry) => entry.accountKey === blank.accountKey).map((entry) => entry.accountName)).toEqual([null]);
  });

  it('frees an installment again when its posted row is deleted', async () => {
    const { em, owner } = await household();
    const created = await plan(em, owner);
    const posted = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
    await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });

    posted.deletedAt = new Date();
    await em.flush();

    expect((await describePlan(em, created, utc('2026-01-01'))).installments[0]?.status).toBe('upcoming');
  });

  describe('a manual unlink', () => {
    /** The row as stored: which installment it pays, and the plan it was unlinked from by hand. */
    const stored = async (em: EntityManager, row: Transaction) => {
      const fresh = await em.fork().findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false });
      return { installmentNumber: fresh.installmentNumber ?? null, planKey: fresh.installmentPlanKey?.installmentPlanKey ?? null, unlinkedFrom: fresh.installmentUnlinkedPlanKey?.installmentPlanKey ?? null };
    };

    /** Every way the automatic linker runs: after a sync (the whole household), an import or a hand entry (the card), and a reschedule. */
    async function everyAutomaticLink(em: EntityManager, owner: Household, created: InstallmentPlan) {
      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });
      await linkInstallmentsAfterImport(em, owner.account, [utc('2026-01-10')]);
      await linkPostedInstallments(em, { accountKeys: [owner.account.accountKey], tenantKey: owner.tenant.tenantKey });
      await updateInstallmentPlan(em, created, { totalAmount: 100 }, { tenant: owner.tenant, tenantKey: owner.tenant.tenantKey, user: owner.appuser });
      em.clear();
    }

    it('is not undone by the next sync, import, hand entry or reschedule', async () => {
      const { em, owner } = await household();
      const created = await plan(em, owner);
      const first = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });
      expect(await stored(em, first)).toMatchObject({ installmentNumber: 1, planKey: created.installmentPlanKey });

      await unlinkInstallment(em, created, 1);
      await everyAutomaticLink(em, owner, created);

      expect(await stored(em, first)).toEqual({ installmentNumber: null, planKey: null, unlinkedFrom: created.installmentPlanKey });
      expect((await describePlan(em, created, utc('2026-01-20'))).installments[0]).toMatchObject({ status: 'unmatched', transactionKey: null });
    });

    it('still links the plan’s other rows, and the household’s other plans', async () => {
      const { em, owner } = await household();
      const created = await plan(em, owner);
      const sofa = await plan(em, owner, { count: 2, description: 'Sofa', total: 50 });
      const first = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });
      await unlinkInstallment(em, created, 1);

      const second = await charge(em, owner, 'LOJAS X PARC 02/03', -33.33, '2026-02-10');
      const sofaRow = await charge(em, owner, 'SOFA PARC 1/2', -25, '2026-01-10');
      await expect(linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey })).resolves.toBe(2);

      expect(await stored(em, first)).toMatchObject({ planKey: null });
      expect(await stored(em, second)).toEqual({ installmentNumber: 2, planKey: created.installmentPlanKey, unlinkedFrom: null });
      expect(await stored(em, sofaRow)).toEqual({ installmentNumber: 1, planKey: sofa.installmentPlanKey, unlinkedFrom: null });
    });

    it('is taken back by linking the row to that plan by hand, and recorded again by the next unlink', async () => {
      const { em, owner } = await household();
      const created = await plan(em, owner);
      const first = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });
      await unlinkInstallment(em, created, 1);

      await linkInstallment(em, created, 1, first.transactionKey);

      expect(await stored(em, first)).toEqual({ installmentNumber: 1, planKey: created.installmentPlanKey, unlinkedFrom: null });
      expect((await describePlan(em, created, utc('2026-01-20'))).installments[0]).toMatchObject({ status: 'paid', transactionKey: first.transactionKey });

      await unlinkInstallment(em, created, 1);
      await everyAutomaticLink(em, owner, created);
      expect(await stored(em, first)).toEqual({ installmentNumber: null, planKey: null, unlinkedFrom: created.installmentPlanKey });
    });

    it('is forgotten when the plan is deleted', async () => {
      const { em, owner } = await household();
      const created = await plan(em, owner);
      const first = await charge(em, owner, 'LOJAS X PARC 01/03', -33.33, '2026-01-10');
      await linkPostedInstallments(em, { tenantKey: owner.tenant.tenantKey });
      await unlinkInstallment(em, created, 1);

      await deleteInstallmentPlan(em, created);

      expect(await stored(em, first)).toEqual({ installmentNumber: null, planKey: null, unlinkedFrom: null });
    });
  });
});
