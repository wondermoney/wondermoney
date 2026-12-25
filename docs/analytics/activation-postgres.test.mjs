// Run with Node 26: node --test docs/analytics/activation-postgres.test.mjs
// Executes the reporting SQL against disposable in-memory Postgres; no .env or network access.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { PGlite } from '@electric-sql/pglite';

const sql = await readFile(new URL('./activation-postgres.sql', import.meta.url), 'utf8');

async function report(db, overrides = {}) {
  const parameters = {
    cohort_start: '2026-12-01T00:00:00Z',
    cohort_end: '2026-12-08T00:00:00Z',
    as_of: '2026-12-08T12:00:00Z',
    ...overrides,
  };
  const query = sql.replace(/:'(cohort_start|cohort_end|as_of)'/g,
    (_match, key) => `'${parameters[key].replaceAll("'", "''")}'`);
  const results = await db.exec(query);
  return results.find(({ fields }) => fields.some(({ name }) => name === 'signups')).rows[0];
}

test('signup cohort counts retained milestones once, with mature denominators and actual booked rows', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE appuser (
        appuser_key int PRIMARY KEY, created_at timestamptz, onboarding_completed_at timestamptz,
        account_type text DEFAULT 'regular', record_active boolean DEFAULT true,
        deleted_at timestamptz, is_obfuscated timestamptz, analytics_objected_at timestamptz
      );
      CREATE TABLE tenant (
        tenant_key int PRIMARY KEY, tenant_type text DEFAULT 'regular',
        record_active boolean DEFAULT true, deleted_at timestamptz
      );
      CREATE TABLE account (
        account_key int PRIMARY KEY, account_owner_appuser_key int, tenant_key int,
        created_at timestamptz, deleted_at timestamptz
      );
      CREATE TABLE transaction_status (transaction_status_key int PRIMARY KEY, name text);
      CREATE TABLE "transaction" (
        transaction_key int PRIMARY KEY, account_key int, tenant_key int,
        transaction_status_key int, created_at timestamptz, transaction_date timestamptz,
        deleted_at timestamptz
      );
      CREATE TABLE portfolio (
        portfolio_key int PRIMARY KEY, portfolio_owner_appuser_key int, tenant_key int, deleted_at timestamptz
      );
      CREATE TABLE financial_transaction (
        transaction_key int PRIMARY KEY, portfolio_key int, tenant_key int, created_at timestamptz, deleted_at timestamptz
      );
      INSERT INTO tenant (tenant_key, tenant_type) VALUES (1, 'regular'), (2, 'regular'), (3, 'demo');
      INSERT INTO transaction_status VALUES (1, 'BOOKED'), (2, 'PENDING'), (3, 'EXPIRED');
      INSERT INTO appuser (appuser_key, created_at, onboarding_completed_at) VALUES
        (1, '2026-12-01Z', '2026-12-01T01:00Z'),
        (2, '2026-12-02Z', '2026-12-02T01:00Z'),
        (3, '2026-12-03Z', null),
        (4, '2026-12-07T18:00Z', '2026-12-07T19:00Z'),
        (5, '2026-12-04Z', null), (6, '2026-12-04Z', null), (7, '2026-12-04Z', null),
        (8, '2026-12-04Z', null), (9, '2026-12-04Z', null),
        (10, '2026-12-09Z', null), (11, '2026-12-08Z', null), (12, '2026-11-30Z', null),
        (13, '2026-12-04Z', null), (14, '2026-12-04Z', null), (15, '2026-12-04Z', null),
        (16, '2026-12-04Z', null), (17, '2026-12-04Z', null), (18, '2026-12-04Z', null),
        (19, '2026-12-07T12:00Z', null);
      UPDATE appuser SET account_type = 'demo' WHERE appuser_key = 13;
      UPDATE appuser SET analytics_objected_at = '2026-12-05Z' WHERE appuser_key = 14;
      UPDATE appuser SET is_obfuscated = '2026-12-05Z' WHERE appuser_key = 15;
      UPDATE appuser SET deleted_at = '2026-12-05Z' WHERE appuser_key = 16;
      UPDATE appuser SET record_active = false WHERE appuser_key = 17;
      UPDATE appuser SET account_type = 'admin' WHERE appuser_key = 18;
      INSERT INTO account VALUES
        (1, 1, 1, '2026-12-01T01:00Z', null), (11, 1, 1, '2026-12-01T03:00Z', null),
        (3, 3, 1, '2026-12-04Z', null), (4, 4, 1, '2026-12-07T19:00Z', null),
        (5, 5, 1, '2026-12-04T01:00Z', null), (6, 6, 1, '2026-12-04T01:00Z', null),
        (7, 7, 1, '2026-12-09Z', null), (8, 8, 1, '2026-12-04T01:00Z', '2026-12-05Z'),
        (9, 9, 3, '2026-12-04T01:00Z', null);
      INSERT INTO "transaction" VALUES
        (1, 1, 1, 1, '2026-12-01T02:00Z', '2020-01-01Z', null),
        (11, 11, 1, 1, '2026-12-01T04:00Z', '2020-01-01Z', null),
        (3, 3, 1, 1, '2026-12-04T01:00Z', '2020-01-01Z', null),
        (4, 4, 1, 1, '2026-12-07T20:00Z', '2020-01-01Z', null),
        (5, 5, 1, 2, '2026-12-04T02:00Z', '2020-01-01Z', null),
        (51, 5, 2, 1, '2026-12-04T02:00Z', '2020-01-01Z', null),
        (52, 5, 1, 1, '2026-12-04T02:00Z', '2020-01-01Z', '2026-12-05Z'),
        (53, 5, 1, 3, '2026-12-04T02:00Z', '2020-01-01Z', null),
        (6, 6, 1, 1, '2026-12-09Z', '2020-01-01Z', null),
        (61, null, 1, 1, '2026-12-04T02:00Z', '2020-01-01Z', null);
      INSERT INTO portfolio VALUES
        (1, 1, 1, null), (3, 3, 1, null), (6, 6, 1, null), (7, 7, 1, null),
        (8, 8, 1, '2026-12-05Z'), (9, 9, 3, null), (19, 19, 1, null);
      INSERT INTO financial_transaction VALUES
        (1, 1, 1, '2026-12-03Z', null), (3, 3, 1, '2026-12-03T05:00Z', null),
        (6, 6, 1, '2026-12-04T05:00Z', null), (7, 7, 2, '2026-12-04T05:00Z', null),
        (71, 7, 1, '2026-12-04T05:00Z', '2026-12-05Z'), (8, 8, 1, '2026-12-04T05:00Z', null),
        (9, 9, 3, '2026-12-04T05:00Z', null), (19, 19, 1, '2026-12-09Z', null);
    `);
    assert.deepEqual(await report(db), {
      signups: 10, onboarding_completed: 3, first_account_observed: 5, first_transaction_observed: 3,
      eligible_24h: 9, pending_24h: 1, onboarding_completed_within_24h: 2,
      first_account_within_24h: 3, first_transaction_within_24h: 1,
      first_account_24h_percent: '33.33', first_transaction_24h_percent: '11.11',
      activated: 4, activated_within_24h: 3, activated_24h_percent: '33.33',
    });
    const young = await report(db, { cohort_start: '2026-12-07T18:00Z' });
    assert.equal(young.signups, 1);
    assert.equal(young.first_transaction_observed, 1);
    assert.equal(young.eligible_24h, 0);
    assert.equal(young.first_transaction_within_24h, 0);
    assert.equal(young.first_account_24h_percent, null);
    const empty = await report(db, { cohort_start: '2026-12-08Z' });
    assert.equal(empty.signups, 0);
    assert.equal(empty.first_transaction_24h_percent, null);
  } finally {
    await db.close();
  }
});
