import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { PGlite } from '@electric-sql/pglite';

const sql = await readFile(new URL('./welcome-postgres.sql', import.meta.url), 'utf8');

async function report(db, overrides = {}) {
  const values = {
    cohort_start: '2026-11-01Z', cohort_end: '2026-12-09Z', as_of: '2026-12-08Z',
    internal_emails: ' Team@example.test, @internal.test ', ...overrides,
  };
  const query = sql.replace(/^\\getenv .*$/m, '')
    .replaceAll('current_timestamp', "timestamptz '2026-12-08Z'")
    .replace(/:'(\w+)'/g, (_, key) => `'${values[key].replaceAll("'", "''")}'`);
  const result = await db.exec(query);
  return result.find(({ fields }) => fields.some(({ name }) => name === 'signups')).rows;
}

test('welcome outcomes and seven-day milestones count retained eligible signups once', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE appuser (appuser_key int PRIMARY KEY, created_at timestamptz DEFAULT '2026-12-01Z',
        email_address text DEFAULT 'fixture', account_type text DEFAULT 'regular', record_active boolean DEFAULT true,
        deleted_at timestamptz, is_obfuscated timestamptz, analytics_objected_at timestamptz);
      INSERT INTO appuser(appuser_key) SELECT generate_series(1, 23);
      UPDATE appuser SET created_at = '2026-12-01T00:00:01Z' WHERE appuser_key = 10;
      UPDATE appuser SET created_at = '2026-11-01Z' WHERE appuser_key = 11;
      UPDATE appuser SET created_at = '2026-12-08T01:00Z' WHERE appuser_key = 13;
      UPDATE appuser SET created_at = '2026-12-09Z' WHERE appuser_key = 14;
      UPDATE appuser SET account_type = 'demo' WHERE appuser_key = 15;
      UPDATE appuser SET account_type = 'admin' WHERE appuser_key = 16;
      UPDATE appuser SET deleted_at = created_at WHERE appuser_key = 17;
      UPDATE appuser SET analytics_objected_at = created_at WHERE appuser_key = 18;
      UPDATE appuser SET record_active = false WHERE appuser_key = 19;
      UPDATE appuser SET email_address = ' TEST-${crypto.randomUUID()}@wonder.money ' WHERE appuser_key = 20;
      UPDATE appuser SET email_address = 'test+old-1@example.test' WHERE appuser_key = 21;
      UPDATE appuser SET email_address = 'team+tag@example.test' WHERE appuser_key = 22;
      UPDATE appuser SET email_address = 'alias@INTERNAL.test' WHERE appuser_key = 23;

      CREATE TABLE sent_email (sent_email_key serial PRIMARY KEY, appuser_appuser_key int,
        email_type text DEFAULT 'welcome:v1', sent_at timestamptz DEFAULT '2026-12-01T01:00Z',
        updated_at timestamptz DEFAULT '2026-12-01T01:01Z', deleted_at timestamptz, status text,
        provider_outcome text, terminal_reason text, provider_message_ids jsonb, metadata jsonb,
        UNIQUE(appuser_appuser_key, email_type));
      INSERT INTO sent_email (appuser_appuser_key, status, provider_outcome, terminal_reason) VALUES
        (1,'sent','accepted',null), (2,'sent','accepted',null), (3,'failed','rejected','refused'),
        (4,'unknown','unknown',null), (5,'sent',null,'intercepted'), (7,'failed',null,'send_error'),
        (8,'sending',null,null), (9,'sent','accepted',null), (10,'sent','accepted',null),
        (12,'sent','accepted',null);
      UPDATE sent_email SET metadata = '{"campaign":"welcome_setup"}' WHERE appuser_appuser_key IN (1, 10);
      UPDATE sent_email SET metadata = '{"campaign":"welcome_home"}' WHERE appuser_appuser_key = 2;
      UPDATE sent_email SET provider_message_ids = '["log-placeholder"]' WHERE appuser_appuser_key = 9;
      INSERT INTO sent_email(appuser_appuser_key, email_type) VALUES (6,'other'), (1,'other');

      CREATE TABLE tenant (tenant_key int PRIMARY KEY, tenant_type text, record_active boolean DEFAULT true, deleted_at timestamptz);
      INSERT INTO tenant(tenant_key, tenant_type) VALUES (1,'regular'), (2,'demo');
      CREATE TABLE account (account_key int, account_owner_appuser_key int, tenant_key int, created_at timestamptz, deleted_at timestamptz);
      INSERT INTO account VALUES (1,1,1,'2026-12-01Z',null), (2,1,1,'2026-12-02Z',null),
        (3,3,1,'2026-12-08Z',null), (4,4,1,'2026-12-02Z',null), (5,5,2,'2026-12-02Z',null),
        (6,6,1,'2026-12-02Z','2026-12-03Z'), (10,10,1,'2026-12-02Z',null);
      CREATE TABLE transaction_status(transaction_status_key int, name text);
      INSERT INTO transaction_status VALUES (1,'BOOKED'), (2,'PENDING');
      CREATE TABLE "transaction" (account_key int, tenant_key int, transaction_status_key int,
        created_at timestamptz, deleted_at timestamptz, transaction_date date DEFAULT '2020-01-01', enable_banking_transaction_id text);
      INSERT INTO "transaction" (account_key,tenant_key,transaction_status_key,created_at,deleted_at,enable_banking_transaction_id) VALUES
        (1,1,1,'2026-12-07T23:59Z',null,'bank-a'), (2,1,1,'2026-12-03Z',null,'bank-b'),
        (4,1,2,'2026-12-03Z',null,null), (4,2,1,'2026-12-03Z',null,null),
        (4,1,1,'2026-12-03Z','2026-12-04Z',null), (4,1,1,'2026-12-01Z',null,null),
        (4,1,1,'2026-12-08Z',null,null), (10,1,1,'2026-12-02Z',null,null);
      CREATE TABLE portfolio(portfolio_key int, portfolio_owner_appuser_key int, tenant_key int, deleted_at timestamptz);
      CREATE TABLE financial_transaction(portfolio_key int, tenant_key int, created_at timestamptz, deleted_at timestamptz);
      INSERT INTO portfolio VALUES (1,12,1,null);
      INSERT INTO financial_transaction VALUES (1,1,'2026-12-02Z',null);
    `);
    const rows = await report(db);
    const total = rows.find(row => row.action === 'all');
    assert.deepEqual(total, { action: 'all', outcome: 'all', signups: 12, pending_7d: 1, eligible_7d: 11,
      first_account_7d: 2, first_booked_7d: 1, activated_7d: 2, booked_pct: '9.09' });
    const details = rows.filter(row => row !== total);
    assert.deepEqual(Object.fromEntries(details.map(row => [row.action + '/' + row.outcome, row.signups])), {
      'setup/accepted': 2, 'home/accepted': 1, 'unclassified/accepted': 1, 'unclassified/refused': 1,
      'unclassified/unknown': 1, 'unclassified/missing': 1, 'unclassified/intercepted': 2,
      'unclassified/unresolved': 1, 'unclassified/send_error': 1, 'unclassified/outside_retention': 1,
    });
    assert.equal(details.find(row => row.action === 'setup').booked_pct, '100.00');
    assert.equal(details.find(row => row.action === 'home').first_account_7d, 0);
    const [empty] = await report(db, { cohort_start: '2026-12-08Z' });
    assert.equal(empty.signups, 0);
    assert.equal(empty.booked_pct, null);
  } finally {
    await db.close();
  }
});
