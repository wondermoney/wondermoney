import { describe, expect, it, vi } from 'vitest';

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { HouseholdRole } from '@entity/AppuserTenant';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { RecurringOccurrenceMatchStatus } from '@service/recurring/recurring-types';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { listTransactions } from '../transaction-list.service';

/* A list that reveals hidden transactions still says which bill each one pays. */
describe('transaction list and hidden bill payments', () => {
  const db = useTestDatabase();

  it('names the bill of a hidden payment, in its own household only', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const neighbour = await seedHousehold(em);
    const paid = { amount: -20, date: new Date('2026-07-01T12:00:00Z'), hidden: true, status: 'BOOKED' } as const;
    const payment = await addTransaction(em, household, paid);
    const other = await addTransaction(em, neighbour, paid);
    const series = em.create(RecurringSeries, { accountKey: household.account, displayName: 'Gym', normalizedMerchantKey: 'gym', tenantKey: household.tenant }, { partial: true });
    em.create(RecurringOccurrence, { matchStatus: RecurringOccurrenceMatchStatus.matched, occurrenceDate: paid.date, recurringSeriesKey: series, transactionKey: payment }, { partial: true });
    await em.flush();

    const list = (of: typeof household) => listTransactions({ filters: { includeHidden: true }, householdRole: HouseholdRole.OWNER, limit: 50, scope: 'all-accounts', tenantKey: of.tenant.tenantKey, viewerAppuserKey: of.appuser.appuserKey });

    expect((await list(household)).transactions).toEqual([expect.objectContaining({ recurringSeries: expect.objectContaining({ displayName: 'Gym' }), transactionKey: payment.transactionKey })]);
    expect((await list(neighbour)).transactions).toEqual([expect.objectContaining({ recurringSeries: null, transactionKey: other.transactionKey })]);
  });
});
