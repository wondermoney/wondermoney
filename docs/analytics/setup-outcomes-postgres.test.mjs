import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const sql = await readFile(new URL('./setup-outcomes-postgres.sql', import.meta.url), 'utf8');

test('only retained booked rows on the first owned account and late success on the same incident qualify', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE appuser (
        appuser_key int, created_at timestamptz DEFAULT '2026-01-01Z', email_address text DEFAULT '',
        account_type text DEFAULT 'regular', record_active boolean DEFAULT true,
        deleted_at timestamptz, is_obfuscated boolean, analytics_objected_at timestamptz
      );
      CREATE TABLE tenant (tenant_key int, tenant_type text, record_active boolean DEFAULT true, deleted_at timestamptz);
      CREATE TABLE account (account_key int, account_owner_appuser_key int, tenant_key int,
        created_at timestamptz DEFAULT '2026-12-01Z', deleted_at timestamptz);
      CREATE TABLE transaction_status (transaction_status_key int, name text);
      CREATE TABLE "transaction" (
        transaction_key int, account_key int, tenant_key int, transaction_status_key int,
        created_at timestamptz DEFAULT '2026-12-02Z', deleted_at timestamptz,
        enable_banking_transaction_id text, external_transaction_id text, description_dirty text,
        nordigen_internal_transaction_id text, internal_transaction_id text
      );
      CREATE TABLE bank_sync_incident (bank_sync_incident_key int, appuser_key int, flow text DEFAULT 'initial-add',
        environment text DEFAULT 'production', deleted_at timestamptz);
      CREATE TABLE bank_sync_incident_attempt (bank_sync_incident_key int, result text, final boolean,
        completed_at timestamptz, deleted_at timestamptz);

      INSERT INTO appuser(appuser_key) SELECT generate_series(1, 16);
      UPDATE appuser SET account_type = 'demo' WHERE appuser_key = 8;
      UPDATE appuser SET analytics_objected_at = '2026-12-04Z' WHERE appuser_key = 9;
      UPDATE appuser SET email_address = 'test-${randomUUID()}@wonder.money' WHERE appuser_key = 10;
      UPDATE appuser SET email_address = 'TEST+old@example.test' WHERE appuser_key = 11;
      UPDATE appuser SET email_address = 'team+alias@example.test' WHERE appuser_key = 12;
      UPDATE appuser SET email_address = 'member@internal.test' WHERE appuser_key = 13;
      UPDATE appuser SET deleted_at = '2026-12-04Z' WHERE appuser_key = 14;
      INSERT INTO tenant(tenant_key, tenant_type) VALUES (1, 'regular'), (2, 'demo');
      INSERT INTO account(account_key, account_owner_appuser_key, tenant_key)
        SELECT appuser_key, appuser_key, 1 FROM appuser;
      UPDATE account SET tenant_key = 2 WHERE account_key = 15;
      UPDATE account SET created_at = '2026-12-01T00:00:01Z' WHERE account_key = 7;
      INSERT INTO account VALUES (20, 6, 1, '2026-12-02Z'), (21, 16, 1, '2026-11-30Z');
      INSERT INTO transaction_status VALUES (1, 'BOOKED'), (2, 'PENDING');
      INSERT INTO "transaction"(transaction_key, account_key, tenant_key, transaction_status_key)
        SELECT n, n, 1, 1 FROM generate_series(1, 16) n;
      UPDATE "transaction" SET enable_banking_transaction_id = 'example' WHERE account_key = 2;
      UPDATE "transaction" SET nordigen_internal_transaction_id = 'simplefin:example' WHERE account_key = 3;
      UPDATE "transaction" SET description_dirty = '', nordigen_internal_transaction_id = 'line',
        internal_transaction_id = 'line' WHERE account_key = 4;
      UPDATE "transaction" SET transaction_status_key = 2 WHERE account_key = 5;
      UPDATE "transaction" SET created_at = '2026-12-08Z' WHERE account_key = 6;
      INSERT INTO "transaction" VALUES
        (20, 20, 1, 1, '2026-12-03Z', NULL), (21, 6, 2, 1, '2026-12-03Z', NULL),
        (22, 6, 1, 1, '2026-12-03Z', '2026-12-04Z'), (23, 1, 1, 1, '2026-12-05Z', NULL);

      INSERT INTO bank_sync_incident(bank_sync_incident_key, appuser_key) VALUES (1,5),(2,5),(3,5),(4,9),(5,5),(6,5),(7,5);
      INSERT INTO bank_sync_incident_attempt VALUES
        (1,'partial',true,'2026-12-01Z'), (1,'full_success',true,'2026-12-03Z'), (1,'failed',true,'2026-12-04Z'),
        (2,'failed',true,'2026-12-01Z'), (2,'full_success',true,'2026-12-08Z'),
        (3,'failed',false,'2026-12-01Z'), (3,'full_success',true,'2026-12-02Z'),
        (4,'failed',true,'2026-12-01Z'), (5,'failed',true,'2026-12-02Z'), (6,'failed',true,'2026-12-01Z'),
        (7,'full_success',true,'2026-12-01Z'), (7,'failed',true,'2026-12-02Z');
    `);
    const run = async start => {
      const params = {
        cohort_start: start, cohort_end: '2026-12-08Z', as_of: '2026-12-08Z',
        internal_emails: ' Team@example.test, @internal.test ',
      };
      const result = await db.exec(sql.replace(/:'(\w+)'/g, (_, key) => `'${params[key]}'`));
      return result.find(r => r.rows.length).rows[0];
    };
    assert.deepEqual(await run('2026-12-01Z'), {
      first_accounts: 7, eligible_accounts: 6, booked_accounts: 4, manual_like: 1, bank_like: 2,
      imported: 1, other: 0, failed_incidents: 4, eligible_incidents: 3, recovered_incidents: 1,
    });
    assert.ok(Object.values(await run('2026-12-07Z')).every(n => n === 0));
  } finally {
    await db.close();
  }
});
