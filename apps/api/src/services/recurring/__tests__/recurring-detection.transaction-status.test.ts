import { describe, expect, it, vi } from 'vitest';

import { addAccount, addMerchant, addTransaction, seedHousehold, type StatusName } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { detectRecurringCandidatesForTenant } from '../recurring-detection.service';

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
});
