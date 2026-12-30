// node --test docs/analytics/discovery-outcomes.test.mjs (Node 26)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const hour = 3600000;
const day = 24 * hour;
const now = Date.parse('2026-12-30T12:00:00Z');
const start = now - 10 * day;
// Run the report itself, substituting only PostHog's project filter, flattened
// properties and elapsed-time units. Offsets below are milliseconds from start.
const sql = (await readFile(new URL('./discovery-outcomes.sql', import.meta.url), 'utf8'))
  .replaceAll('{filters.native(null)}', 'excluded = 0')
  .replaceAll('properties.', '')
  .replace(/INTERVAL (\d+) (DAY|HOUR)/g, (_, n, unit) => String(n * (unit === 'DAY' ? day : hour)));

const action = (action, at = 0, feature = 'accounts') => ({
  event: 'in_app_nudge_interacted', surface: 'web', at, action,
  ...(['ai_connections', 'mobile_companion'].includes(feature)
    ? { nudge: feature } : { nudge: 'page_tour', feature }),
});
const show = (feature, at) => action('shown', at, feature);
const visit = (screen, at, surface = 'web') => ({ event: 'feature_screen_viewed', screen, at, surface });
const use = (at, event = 'account_created', extra = {}) => ({ event, at, surface: 'server', ...extra });

function report(...people) {
  const db = new DatabaseSync(':memory:');
  try {
    db.function('now', () => now);
    db.exec(`CREATE TABLE events (
      distinct_id TEXT, timestamp INTEGER, app TEXT, environment TEXT, excluded INTEGER,
      event TEXT, surface TEXT, nudge TEXT, action TEXT, feature TEXT, screen TEXT,
      platform TEXT, kind TEXT, result TEXT
    )`);
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const [person, events] of people.entries()) {
      for (const e of events) {
        insert.run(e.identity ?? String(person), start + e.at, e.app ?? 'wondermoney',
          e.environment ?? 'production', e.excluded ?? 0, e.event, e.surface,
          e.nudge ?? null, e.action ?? null, e.feature ?? null, e.screen ?? null,
          e.platform ?? null, e.kind ?? null, e.result ?? null);
      }
    }
    return db.prepare(sql).all().map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

function row(overrides = {}) {
  return {
    topic: 'accounts', exposed: 1, mature: 1, shown_again: 0, visited: 0, clicked: 0,
    dismissed: 0, completed: 0, prior_use: 0, reused: 0, eligible_first_use: 1,
    adopted: 0, no_later_use: 1, used_after_click: 0, used_after_completion: 0,
    eligible_clicked: 0, adopted_after_click: 0, eligible_completed: 0,
    adopted_after_completion: 0, ...overrides,
  };
}

test('replays, Next, dismissal, reopening and completion remain one person with one later action', () => {
  const timeline = [
    visit('accounts', -1), show(), action('clicked', 1), action('dismissed', 2),
    show('accounts', 3), action('clicked', 4), action('completed', 5),
    visit('accounts', 6, 'mobile'), use(7), use(7, 'first_account_created'), use(8),
  ];
  assert.deepEqual(report([...timeline, ...timeline].reverse()), [row({
    shown_again: 1, visited: 1, clicked: 1, dismissed: 1, completed: 1, adopted: 1,
    no_later_use: 0, used_after_click: 1, used_after_completion: 1,
    eligible_clicked: 1, adopted_after_click: 1, eligible_completed: 1, adopted_after_completion: 1,
  })]);
});

test('each step, a visit, failure and a different person’s write leave adoption unobserved', () => {
  assert.deepEqual(report(
    [show()], [show(), action('clicked', 1)], [show(), action('dismissed', 2)],
    [show(), action('completed', 3)], [show(), visit('accounts', 4)],
    [show(), use(5, 'bank_connection_failed'), use(6, 'budget_created')],
    [action('completed', 1), use(2)],
  ), [row({ exposed: 6, mature: 6, clicked: 1, dismissed: 1, completed: 1,
    visited: 1, eligible_first_use: 6, no_later_use: 6, eligible_clicked: 1, eligible_completed: 1 })]);
});

test('prior and tied use, adoption before completion and a later repeat are distinguished', () => {
  assert.deepEqual(report(
    [use(-100 * day), show(), action('completed', 2), use(3)],
    [use(0), show()],
    [show(), use(1), action('clicked', 2), action('completed', 3), use(4)],
    [show(), action('clicked', 1), use(2), action('completed', 2)],
    [action('completed', -1), show(), use(1)],
  ), [row({ exposed: 5, mature: 5, clicked: 2, completed: 3, prior_use: 2, reused: 1,
    eligible_first_use: 3, adopted: 3, used_after_click: 2, used_after_completion: 2,
    eligible_clicked: 1, adopted_after_click: 1 })]);
});

test('first exposure fixes cohort and half-open window, and immature people have no outcomes', () => {
  const oldest = -80 * day;
  const cutoff = 3 * day;
  assert.deepEqual(report(
    [show('accounts', oldest - 1), show(), use(1)],
    [show('accounts', oldest), use(oldest + 7 * day)],
    [show('accounts', cutoff), use(10 * day - 1)],
    [show('accounts', cutoff + 1), action('completed', cutoff + 2), use(cutoff + 3)],
    [show(), show('accounts', 6 * day), use(7 * day), action('completed', 7 * day)],
    [show('accounts', 10 * day + 1)],
  ), [row({ exposed: 4, mature: 3, eligible_first_use: 3, shown_again: 1, adopted: 1, no_later_use: 2 })]);
});

test('only a manual save or written transaction import qualifies, including partial writes', () => {
  const tx = show('transactions');
  const commit = (kind, result) => use(1, 'import_committed', { kind, result });
  assert.deepEqual(report(
    [tx, use(1, 'first_manual_transaction_created')], [tx, commit('transactions', 'succeeded')],
    [tx, commit('transactions', 'partial')], [tx, commit('portfolio', 'succeeded')],
    [tx, commit('transactions', 'failed'), use(2, 'import_cancelled'), use(3, 'import_failed')],
  ), [row({ topic: 'transactions', exposed: 5, mature: 5, eligible_first_use: 5, adopted: 3, no_later_use: 2 })]);
});

test('month and year are separate cohorts sharing only budget writes', () => {
  assert.deepEqual(report([
    show('budget_month'), visit('budget_month', 1), use(2, 'budget_created'),
    show('budget_year', 3), action('completed', 4, 'budget_year'), use(5, 'budget_created'),
  ]), [
    row({ topic: 'budget_month', visited: 1, adopted: 1, no_later_use: 0 }),
    row({ topic: 'budget_year', completed: 1, prior_use: 1, reused: 1, eligible_first_use: 0,
      no_later_use: 0, used_after_completion: 1 }),
  ]);
});

test('offer clicks, settings and Home visits cannot substitute for connection or mobile activity', () => {
  const mobile = 'mobile_companion';
  const ai = 'ai_connections';
  const active = at => use(at, 'user_active', { platform: 'mobile' });
  assert.deepEqual(report(
    [show(ai), action('clicked', 1, ai), visit('settings', 2)],
    [show(ai), use(1, 'ai_client_connected')],
    [show(mobile), action('clicked', 1, mobile), visit('dashboard', 2, 'mobile'),
      use(3, 'user_active', { platform: 'web' })],
    [active(-day), show(mobile), active(day)],
    [show(mobile), action('completed', 1, mobile), active(2)],
  ), [
    row({ topic: ai, exposed: 2, mature: 2, visited: 1, clicked: 1, eligible_clicked: 1,
      eligible_first_use: 2, adopted: 1 }),
    row({ topic: mobile, exposed: 3, mature: 3, visited: 1, clicked: 1, eligible_clicked: 1,
      prior_use: 1, reused: 1, eligible_first_use: 2, adopted: 1 }),
  ]);
});

test('filter history as well as impressions, reject unknown features, untagged and wrong surfaces', () => {
  const excluded = [{ excluded: 1 }, { identity: '' }, { app: 'other' }, { environment: 'staging' }];
  assert.deepEqual(report(
    ...excluded.map(tags => [{ ...show(), ...tags }]),
    [{ ...show(), surface: 'mobile' }], [show('oauth_consent')], [show('/accounts/1')],
    [{ ...show(), feature: undefined }], [{ ...show(), nudge: 'demo_banner' }],
  ), []);
  assert.deepEqual(report([show(), ...excluded.flatMap(tags => [
    { ...use(-1), ...tags }, { ...use(2), ...tags },
  ]), { ...use(3), surface: 'web' }]), [row()]);
});
