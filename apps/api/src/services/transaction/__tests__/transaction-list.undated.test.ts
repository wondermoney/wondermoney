import { describe, expect, it, vi } from 'vitest';

import { addAccount, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { HouseholdRole } from '@entity/AppuserTenant';

import { listTransactions } from '../transaction-list.service';

/*
 * A row can be stored with no date (legacy and some imported rows). The list shows it after every
 * dated row, a row before 1970 included, and paging walks past it: every row is listed exactly
 * once, whatever the page size.
 */
describe('transaction list and rows with no date', () => {
  const db = useTestDatabase();

  async function seed() {
    const em = db.em();
    const household = await seedHousehold(em);
    const undatedFirst = await addTransaction(em, household, { amount: -1, date: new Date('2026-07-01T12:00:00Z'), status: 'BOOKED' });
    const older = await addTransaction(em, household, { amount: -2, date: new Date('2026-07-02T12:00:00Z'), status: 'BOOKED' });
    const undatedSecond = await addTransaction(em, household, { amount: -3, date: new Date('2026-07-03T12:00:00Z'), status: 'BOOKED' });
    const newer = await addTransaction(em, household, { amount: -4, date: new Date('2026-07-04T12:00:00Z'), status: 'BOOKED' });
    const newest = await addTransaction(em, household, { amount: -5, date: new Date('2026-07-05T12:00:00Z'), status: 'BOOKED' });
    const before1970 = await addTransaction(em, household, { amount: -6, date: new Date('1969-12-31T12:00:00Z'), status: 'BOOKED' });
    await em.getConnection().execute('update "transaction" set "transaction_date" = null where "transaction_key" in (?)', [[undatedFirst.transactionKey, undatedSecond.transactionKey]]);
    // An offline account with no transaction gets an opening-balance row at its creation date.
    const empty = await addAccount(em, household, { name: 'Cash' });
    return { empty, household, order: [-empty.accountKey, newest.transactionKey, newer.transactionKey, older.transactionKey, before1970.transactionKey, undatedSecond.transactionKey, undatedFirst.transactionKey] };
  }

  async function walk(household: Household, limit: number) {
    const seen: (number | undefined)[] = [];
    let cursor: string | undefined;
    for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
      const page = await listTransactions({ cursor, filters: {}, householdRole: HouseholdRole.OWNER, limit, scope: 'all-accounts', tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });
      seen.push(...page.transactions.map((row) => row.transactionKey));
      if (page.nextCursor === null) return seen;
      cursor = page.nextCursor;
    }
    throw new Error('paging never ended');
  }

  it.each([1, 2, 3, 10])('lists dated rows newest first, then the undated ones, each once, %i per page', async (limit) => {
    const { household, order } = await seed();

    expect(await walk(household, limit)).toEqual(order);
  });
});
