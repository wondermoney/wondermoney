import { sql } from 'kysely';
import { describe, expect, it, vi } from 'vitest';

import { addCategory, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { sqlQuery } from '@app/database/sql';

import { dashboardScope, transactionScopeSql } from '../transaction-scope';
import { getTransactionTotals } from '../transaction-totals';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

describe.runIf(process.env['TEST_POSTGRES_URL'])('dashboard cash flow', () => {
  useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });

  it('does not re-read each category assignment for both signs of the same amount', async () => {
    const household = await seedHousehold(DI.em);
    const category = await addCategory(DI.em, household, 'Groceries');
    const tenantKey = household.tenant.tenantKey;
    const date = new Date('2026-07-14T12:00:00Z');
    await addTransaction(DI.em, household, { amount: -42, category, date, status: 'BOOKED' });
    await addTransaction(DI.em, household, { amount: 10, category, date, status: 'BOOKED' });

    await DI.em.transactional(async (em) => {
      const reads = async () => {
        const { rows } = await sql<{ tuples: number }>`select (seq_tup_read + idx_tup_fetch)::int as tuples
          from pg_stat_xact_user_tables where relname = 'appuser_transaction_category'`.execute(sqlQuery(em));
        return rows[0]?.tuples ?? 0;
      };
      const before = await reads();
      const totals = await getTransactionTotals(em, {
        currency: household.currency,
        groupBy: { unit: 'month' },
        lines: { spendingOnly: true },
        rows: transactionScopeSql('t', dashboardScope({ tenantKey, viewerAppuserKey: household.appuser.appuserKey })),
        tenantKey,
      });
      const fetched = await reads() - before;
      expect(totals.periods.get('2026-07')).toMatchObject({ amount: -32, moneyIn: 10, moneyOut: 42 });
      expect(fetched).toBeGreaterThan(0);
      // Each row has one assignment. The scope and the amount may each visit it once.
      expect(fetched).toBeLessThanOrEqual(4);
    });
  });
});
