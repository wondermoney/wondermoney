// Run with Node 26: node --test docs/analytics/activation.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

// Run the report locally with flattened event properties and a fixed observation time.
const hour = 3_600_000;
const day = 24 * hour;
const now = Date.parse('2026-12-30T12:00:00Z');
const sql = (await readFile(new URL('./activation.sql', import.meta.url), 'utf8'))
  .replaceAll('{filters.native(null)}', 'excluded = 0')
  .replaceAll('properties.', '')
  .replace(/INTERVAL (\d+) (DAY|HOUR)/g, (_, n, unit) => String(n * (unit === 'DAY' ? day : hour)));

function report(histories) {
  const db = new DatabaseSync(':memory:');
  try {
    db.function('now', () => now);
    db.function('toDateTime', date => Date.parse(date + 'Z'));
    db.aggregate('countIf', { start: 0, step: (count, value) => count + Number(Boolean(value)) });
    const first = {
      start: () => ({ at: Infinity, value: null }),
      result: state => state.value,
    };
    db.aggregate('argMin', { ...first, step: (state, value, at) => at < state.at ? { at, value } : state });
    db.aggregate('argMinIf', { ...first, step: (state, value, at, include) => include && at < state.at ? { at, value } : state });
    db.exec(`CREATE TABLE events (
      distinct_id TEXT, timestamp INTEGER, event TEXT, landing_source TEXT, platform TEXT,
      app TEXT, environment TEXT, excluded INTEGER, result TEXT, kind TEXT
    )`);
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const [person, events] of histories.entries()) {
      for (const [event, offset, properties = {}] of events) {
        const { landing_source = null, platform = null, app = 'wondermoney', environment = 'production',
          excluded = 0, result = null, kind = null } = properties;
        insert.run(String(person), now - 20 * day + offset, event, landing_source, platform, app, environment, excluded, result, kind);
      }
    }
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

test('setup, empty syncs and a cancelled import cannot activate a signup', () => {
  const [row] = report([[
    ['signup', 0], ['onboarding_completed', 1], ['first_account_created', 2],
    ['first_account_choice_selected', 3], ['bank_key_activated', 4], ['bank_connection_completed', 5],
    ['bank_sync_completed', 6, { result: 'full_success' }], ['account_sync_succeeded', 7],
    ['account_add_sync_failed', 8, { result: 'partial' }], ['first_portfolio_created', 9],
    ['import_started', 10], ['import_reviewed', 11], ['import_failed', 12],
    ['user_active', 8 * day, { platform: 'web' }],
  ]]);
  assert.equal(row.first_account, 1);
  assert.equal(row.onboarding_completed, 1);
  assert.equal(row.first_portfolio, 1);
  assert.equal(row.activated, 0);
  assert.equal(row.activated_within_24h, 0);
  assert.equal(row.activated_back_in_week_2, 0);
});

test('each saved entry or committed import qualifies once across retries and devices', () => {
  for (const write of [
    ['first_manual_transaction_created', hour],
    ['portfolio_transaction_created', hour],
    ['import_committed', hour, { kind: 'transactions', result: 'partial' }],
    ['import_committed', hour, { kind: 'portfolio', result: 'succeeded' }],
  ]) {
    const [row] = report([[
      ['signup', 0, { landing_source: 'calculator' }], ['signup', 10, { landing_source: 'other' }],
      ['user_active', 1, { platform: 'mobile' }], write, write,
      ['user_active', 7 * day, { platform: 'web' }],
    ].reverse()]);
    assert.equal(row.signups, 1);
    assert.equal(row.landing_source, 'calculator');
    assert.equal(row.platform, 'mobile');
    assert.equal(row.activated, 1, write[0]);
    assert.equal(row.activated_within_24h, 1);
    assert.equal(row.activated_back_in_week_2, 1);
  }
});

test('the first signup fixes the platform even when the first activity is on another client', () => {
  const [row] = report([[
    ['signup', 0, { platform: 'mobile' }], ['signup', hour, { platform: 'web' }],
    ['user_active', day, { platform: 'web' }], ['import_committed', day],
  ]]);
  assert.equal(row.platform, 'mobile');
  assert.equal(row.signups, 1);
  assert.equal(row.activated_within_24h, 0);
});

test('only observed writes after signup qualify and 24 hours is exclusive', () => {
  const [row] = report([
    [['signup', 0], ['account_sync_succeeded', hour], ['import_committed', day]],
    [['signup', 0], ['portfolio_transaction_created', -1], ['import_committed', 20 * day + 1]],
    [['signup', 0], ['import_committed', hour, { environment: 'staging' }]],
    [['signup', 0, { excluded: 1 }], ['import_committed', hour]],
    [['signup', 20 * day - hour], ['import_committed', 20 * day]],
  ]);
  assert.equal(row.signups, 4);
  assert.equal(row.account_24h_eligible, 3);
  assert.equal(row.activated, 2);
  assert.equal(row.activated_within_24h, 0);
});
