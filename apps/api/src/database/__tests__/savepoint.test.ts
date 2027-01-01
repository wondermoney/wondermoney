import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { addCategory, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { inSavepoint } from '@app/database/savepoint';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionEnrichment, TransactionEnrichmentStatus } from '@entity/TransactionEnrichment';
import { stampTransactionEnrichmentOutcome } from '@service/transaction-enrichment/transaction-enrichment-outcome.service';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';

describe('a write that may fail inside a transaction', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  /** Every `event` on `table` fails while `work` runs. */
  async function whileRefusing(table: string, event: 'insert' | 'update', work: () => Promise<void>) {
    await db.em().execute("create or replace function wm_refuse_write() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$");
    await db.em().execute(`create trigger wm_refuse_write before ${event} on "${table}" for each row execute function wm_refuse_write()`);
    try {
      await work();
    } finally {
      await db.em().execute(`drop trigger wm_refuse_write on "${table}"`);
    }
  }

  it('is undone alone: what came before it, flushed or not, and what comes after it are saved', async () => {
    const household = await seedHousehold(db.em());
    await db.em().transactional(async (em) => {
      const food = await addCategory(em, household, 'Food');
      food.name = 'Groceries';
      await expect(inSavepoint(em, async () => {
        await em.execute('update category set name = \'Lost\'');
        await em.execute('select 1 / 0');
      })).rejects.toThrow('division by zero');
      await inSavepoint(em, () => em.execute("update category set icon = 'cart'"));
    });
    expect(await db.em().execute('select name, icon from category')).toEqual([{ icon: 'cart', name: 'Groceries' }]);
  });

  it('runs as it is outside a transaction', async () => {
    await expect(inSavepoint(db.em(), () => Promise.resolve(7))).resolves.toBe(7);
    await expect(inSavepoint(db.em(), () => db.em().execute('select 1 / 0'))).rejects.toThrow('division by zero');
  });

  it('an AI outcome that cannot be stored leaves the change it follows, and is not tried again by a later flush', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const category = await addCategory(em, household, 'Groceries');
    const transaction = await addTransaction(em, household, { amount: -20, date: new Date('2026-11-01T12:00Z'), status: 'BOOKED' });
    em.create(TransactionEnrichment, { categorySuggestionKey: category, idempotencyKey: randomUUID(), inputHash: '', modelVersion: 'm', promptVersion: 'p', status: TransactionEnrichmentStatus.SHADOW, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
    await em.flush();

    await whileRefusing('transaction_enrichment', 'update', async () => {
      await db.em().transactional(async (tx) => {
        await tx.execute("update transaction set notes = 'kept' where transaction_key = ?", [transaction.transactionKey]);
        await stampTransactionEnrichmentOutcome(tx, transaction.transactionKey, category.categoryKey);
        await tx.flush();
      });
    });
    expect(await db.em().execute('select t.notes, e.outcome from transaction t join transaction_enrichment e using (transaction_key)')).toEqual([{ notes: 'kept', outcome: null }]);
  });

  it('an audit entry that cannot be stored leaves the change it follows, and is not tried again by a later flush', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const transaction = await addTransaction(em, household, { amount: -20, date: new Date('2026-11-01T12:00Z'), status: 'BOOKED' });
    await whileRefusing('transaction_audit_log', 'insert', async () => {
      await db.em().transactional(async (tx) => {
        await tx.execute("update transaction set notes = 'kept' where transaction_key = ?", [transaction.transactionKey]);
        const row = await TransactionAuditService.log(tx, { actorType: TransactionAuditActorType.USER, appuserKey: household.appuser.appuserKey, eventType: TransactionAuditEventType.CREATED, tenantKey: household.tenant.tenantKey, transactionKey: transaction.transactionKey });
        expect(row).toBeNull();
        await tx.flush();
      });
    });
    expect(await db.em().execute('select notes from transaction')).toEqual([{ notes: 'kept' }]);
    expect(await db.em().count(TransactionAuditLog)).toBe(0);
  });
});
