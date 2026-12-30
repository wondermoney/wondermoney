// Exercise the PostHog query locally with flattened event fields and millisecond clocks.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const hour = 3600000;
const now = Date.parse('2026-12-30T12:00Z');
const sql = (await readFile(new URL('./welcome.sql', import.meta.url), 'utf8'))
  .replaceAll('{filters.native(null)}', 'excluded = 0')
  .replaceAll('properties.', '')
  .replace(/INTERVAL (\d+) (DAY|HOUR)/g, (_, n, unit) => String(n * (unit === 'DAY' ? 24 : 1) * hour));

const open = 'email_link_opened';
const account = 'first_account_created';
const write = 'first_manual_transaction_created';

function report(histories) {
  const db = new DatabaseSync(':memory:');
  try {
    db.function('now', () => now);
    db.exec(`CREATE TABLE events (
      distinct_id TEXT, timestamp INTEGER, event TEXT, surface TEXT,
      campaign TEXT, app TEXT, environment TEXT, excluded INTEGER)`);
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const [i, history] of histories.entries()) {
      for (const [event, offset, overrides = {}] of history) {
        const { surface = event === open ? 'web' : 'server', campaign = 'welcome_setup',
          app = 'wondermoney', environment = 'production', excluded = 0 } = overrides;
        insert.run(String(i), now + (offset - 168) * hour, event, surface,
          event === open ? campaign : null, app, environment, excluded);
      }
    }
    return db.prepare(sql).all().map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

test('mature visitors, distinct visits and strictly subsequent outcomes use the original signup', () => {
  const history = [['signup', 0], ['signup', 1], [open, 2], [open, 4], [account, 3], [write, 5]];
  assert.deepEqual(report([
    [...history, ...history].reverse(),
    [['signup', 0], [account, 2], [write, 1], [open, 2], ['import_committed', 5]],
    [['signup', 0], [open, 1], [account, 168], [write, 168]],
    [['signup', 1], [open, 2], [account, 3], [write, 4]],
    [['signup', 0], [open, 1, { campaign: 'welcome_home' }], ['portfolio_transaction_created', 3]],
  ]), [
    { campaign: 'welcome_home', visitors: 1, mature_visitors: 1, mature_visits: 1,
      returning_visitors: 0, eligible_account: 1, subsequent_account: 0, eligible_write: 1, subsequent_write: 1 },
    { campaign: 'welcome_setup', visitors: 4, mature_visitors: 3, mature_visits: 4,
      returning_visitors: 1, eligible_account: 2, subsequent_account: 1, eligible_write: 2, subsequent_write: 1 },
  ]);
});

test('rejects unmatched, mixed, late, anonymous, internal, unrelated and non-production histories', () => {
  assert.deepEqual(report([
    [['signup', 0]], [[open, 2]], [['signup', 0], [open, -1]], [['signup', 0], [open, 168]],
    [['signup', -2200], ['signup', 0], [open, 2]],
    [['signup', 0], [open, 1], [open, 2, { campaign: 'welcome_home' }]],
    ...[{ surface: 'mobile' }, { excluded: 1 }, { environment: 'staging' }, { app: 'other' },
      { campaign: 'weekly_insights' }].map(overrides => [['signup', 0], [open, 2, overrides]]),
  ]), []);
});
