import { describe, expect, it, vi } from 'vitest';

import { addAccount, addMerchant, addTransaction, type Household, seedHousehold, type StatusName } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionType } from '@entity/TransactionType';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { detectRecurringCandidatesForTenant } from '../recurring-detection.service';
import { loadRecurringSchedule } from '../recurring-schedule.service';
import { RecurringSeriesStatus } from '../recurring-types';

/*
 * A retracted (EXPIRED) charge is not an occurrence of anything: the money never moved. A pending
 * charge is, since its booking replaces it in place.
 */
describe('recurring detection and transaction status', () => {
  const db = useTestDatabase();

  it('finds an annual payment from three consecutive charges', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const merchant = await addMerchant(em, household, 'Annual membership');
    for (const year of [2024, 2025, 2026]) {
      await addTransaction(em, household, { amount: -120, date: new Date(Date.UTC(year, 0, 15, 12)), merchant, status: 'BOOKED' });
    }

    await detectRecurringCandidatesForTenant(household.tenant.tenantKey, { referenceDate: new Date('2026-02-01T00:00:00Z') });

    expect(await db.em().find(RecurringSeries, {})).toMatchObject([
      { cadence: 'yearly', nextExpectedAt: new Date('2027-01-15T12:00:00Z'), occurrenceCount: 3 },
    ]);
  });

  async function seedMonthlyCharges(statuses: (null | StatusName)[]) {
    const em = db.em();
    const household = await seedHousehold(em);
    const merchant = await addMerchant(em, household, 'Spotify');
    const keys: Record<string, number> = {};
    for (const [index, status] of statuses.entries()) {
      const transaction = await addTransaction(em, household, { amount: -10.99, date: new Date(Date.UTC(2026, index, 5, 12)), merchant, status });
      keys[status ?? 'none'] = transaction.transactionKey;
    }
    return { household, keys };
  }

  it('does not find a series that only exists because of an expired charge', async () => {
    const { household } = await seedMonthlyCharges(['BOOKED', 'BOOKED', 'EXPIRED']);

    await detectRecurringCandidatesForTenant(household.tenant.tenantKey, { referenceDate: new Date('2026-03-20T00:00:00Z') });

    await expect(db.em().count(RecurringSeries, {})).resolves.toBe(0);
  });

  it.each(['marked', 'matched'] as const)('does not build a recurring bill from a %s transfer', async (kind) => {
    const { household, keys } = await seedMonthlyCharges(['BOOKED', 'BOOKED', 'PENDING']);
    const em = db.em();
    const target = { transactionKey: keys['PENDING'] };
    if (kind === 'marked') {
      const transfer = em.create(TransactionType, { displayName: 'Transfer out', name: 'TRANSFER_OUT' }, { partial: true });
      await em.flush();
      await em.nativeUpdate(Transaction, target, { transactionTypeKey: transfer });
    } else {
      const account = await addAccount(em, household);
      const counterpart = await addTransaction(em, household, { account, amount: 10.99, date: new Date('2026-03-05T12:00:00Z'), status: 'BOOKED' });
      await em.nativeUpdate(Transaction, target, { transferCounterpartKey: counterpart });
    }

    await detectRecurringCandidatesForTenant(household.tenant.tenantKey, { referenceDate: new Date('2026-03-20T00:00:00Z') });

    await expect(db.em().count(RecurringSeries, {})).resolves.toBe(0);
  });

  it('builds a series from booked, pending and status-less charges without the expired one', async () => {
    const { household, keys } = await seedMonthlyCharges(['BOOKED', 'PENDING', null, 'EXPIRED']);

    await detectRecurringCandidatesForTenant(household.tenant.tenantKey, { referenceDate: new Date('2026-04-20T00:00:00Z') });

    const em = db.em();
    const [series] = await em.find(RecurringSeries, {});
    expect(series).toMatchObject({ lastSeenAt: new Date(Date.UTC(2026, 2, 5, 12)), occurrenceCount: 3 });
    const occurrences = await em.find(RecurringOccurrence, {}, { orderBy: { occurrenceDate: 'asc' } });
    expect(occurrences.map((occurrence) => occurrence.transactionKey?.transactionKey)).toEqual([keys['BOOKED'], keys['PENDING'], keys['none']]);
  });

  describe('hidden charges', () => {
    const april = { from: new Date('2026-04-01T00:00:00Z'), to: new Date('2026-04-30T00:00:00Z') };
    const march = { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-03-31T00:00:00Z') };
    const detect = (household: Household) => detectRecurringCandidatesForTenant(household.tenant.tenantKey, { referenceDate: new Date('2026-04-20T00:00:00Z') });
    const calendar = async (household: Household, range: { from: Date; to: Date }) =>
      (await loadRecurringSchedule({ ...range, em: db.em(), tenantKey: household.tenant.tenantKey })).map((entry) => [entry.date.toISOString().slice(0, 10), entry.status]);

    /** A bill confirmed from January to March's charges, then `hidden` charges of its own merchant. */
    async function confirmedBill(hidden: string[], status = RecurringSeriesStatus.confirmed) {
      const { household } = await seedMonthlyCharges(['BOOKED', 'BOOKED', 'BOOKED']);
      await detect(household);
      const em = db.em();
      await em.nativeUpdate(RecurringSeries, {}, { status });
      const spotify = await em.findOneOrFail(TransactionMerchant, { name: 'Spotify' });
      for (const date of hidden) {
        const charge = await addTransaction(em, household, { amount: -10.99, date: new Date(`${date}T12:00:00Z`), merchant: spotify, status: 'BOOKED' });
        await em.nativeUpdate(Transaction, { transactionKey: charge.transactionKey }, { hidden: true });
      }
      await detect(household);
      return household;
    }

    it('marks the bill they pay as paid, once, however often detection runs', async () => {
      const household = await confirmedBill(['2026-04-05']);
      await detect(household);

      await expect(calendar(household, april)).resolves.toEqual([['2026-04-05', 'paid']]);
    });

    it('leaves out a hidden copy of a payment', async () => {
      const household = await confirmedBill(['2026-03-06', '2026-04-05', '2026-04-06']);

      await expect(calendar(household, march)).resolves.toEqual([['2026-03-05', 'paid']]);
      await expect(calendar(household, april)).resolves.toEqual([['2026-04-05', 'paid']]);
    });

    it('give way to the visible copy that comes later', async () => {
      const household = await confirmedBill(['2026-04-05']);
      const merchant = await db.em().findOneOrFail(TransactionMerchant, { name: 'Spotify' });
      const visible = await addTransaction(db.em(), household, { amount: -10.99, date: new Date('2026-04-06T12:00:00Z'), merchant, status: 'BOOKED' });
      await detect(household);
      await detect(household);
      await expect(calendar(household, april)).resolves.toEqual([['2026-04-06', 'paid']]);

      await db.em().nativeUpdate(Transaction, { transactionKey: visible.transactionKey }, { deletedAt: new Date() });
      await detect(household);
      await expect(calendar(household, april)).resolves.toEqual([['2026-04-05', 'paid']]);
    });

    it.each([13, 6])('keep paying a bill charged every %i days, whichever is hidden', async (interval) => {
      const em = db.em();
      const household = await seedHousehold(em);
      const merchant = await addMerchant(em, household, 'Cleaner');
      const keys: number[] = [];
      for (let ago = 9; ago >= 0; ago -= 1) {
        const date = new Date(Date.UTC(2026, 3, 18, 12) - ago * interval * 86_400_000);
        keys.push((await addTransaction(em, household, { amount: -10, date, merchant, status: 'BOOKED' })).transactionKey);
      }
      await detect(household);
      const lost: number[] = [];
      for (const key of keys) {
        await em.nativeUpdate(Transaction, { transactionKey: key }, { hidden: true });
        await detect(household);
        if (await db.em().count(RecurringOccurrence, {}, { filters: false }) !== keys.length) lost.push(key);
        await em.nativeUpdate(Transaction, { transactionKey: key }, { hidden: false }, { filters: false });
        await detect(household);
      }

      expect(lost).toEqual([]);
    });

    it('add nothing to a dismissed bill, and find no new one', async () => {
      const household = await confirmedBill(['2026-04-05'], RecurringSeriesStatus.dismissed);
      await expect(db.em().count(RecurringOccurrence, {}, { filters: false })).resolves.toBe(3);

      const em = db.em();
      const gym = await addMerchant(em, household, 'Gym');
      for (const month of [1, 2, 3]) await addTransaction(em, household, { amount: -30, date: new Date(Date.UTC(2026, month, 1, 12)), merchant: gym, status: 'BOOKED' });
      await em.nativeUpdate(Transaction, { transactionMerchantKey: gym }, { hidden: true });
      await detect(household);
      await expect(db.em().count(RecurringSeries, {})).resolves.toBe(1);
    });

    it('never pay a bill on another account or in another household', async () => {
      const household = await confirmedBill([]);
      const neighbour = await seedHousehold(db.em());
      const elsewhere = await addAccount(db.em(), household);
      for (const [owner, account] of [[household, elsewhere], [neighbour, neighbour.account]] as const) {
        const merchant = await db.em().findOne(TransactionMerchant, { name: 'Spotify', tenantKey: owner.tenant }) ?? await addMerchant(db.em(), owner, 'Spotify');
        const charge = await addTransaction(db.em(), owner, { account, amount: -10.99, date: new Date('2026-04-05T12:00:00Z'), merchant, status: 'BOOKED' });
        await db.em().nativeUpdate(Transaction, { transactionKey: charge.transactionKey }, { hidden: true });
        await detect(owner);
      }

      await expect(calendar(household, april)).resolves.toEqual([['2026-04-05', 'overdue']]);
    });
  });
});
