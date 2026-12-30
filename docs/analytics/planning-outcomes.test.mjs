// node --test docs/analytics/planning-outcomes.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const minute = 60_000;
const day = 1440 * minute;
const now = Date.parse('2026-12-30T12:00Z');
const sql = (await readFile(new URL('./planning-outcomes.sql', import.meta.url), 'utf8'))
  .replaceAll('{filters.native(null)}', 'excluded = 0')
  .replaceAll('properties.', '')
  .replace(/INTERVAL (\d+) (DAY|MINUTE)/g, (_, n, unit) => String(n * (unit === 'DAY' ? day : minute)));

const budget = 'budget_overrun';
const goal = 'goal_contribution';
const event = 'in_app_nudge_interacted';
function report(histories) {
  const db = new DatabaseSync(':memory:');
  try {
    db.function('now', () => now);
    db.exec(`CREATE TABLE events (
      distinct_id TEXT, timestamp INTEGER, event TEXT, surface TEXT, nudge TEXT,
      action TEXT, choice TEXT, app TEXT, environment TEXT, excluded INTEGER
    )`);
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const [index, history] of histories.entries()) {
      for (const [step, time, tags = {}] of history) {
        const { person = String(index), surface = 'web', nudge = budget,
          app = 'wondermoney', environment = 'production', excluded = 0 } = tags;
        const choice = ['plan', 'transactions'].includes(step) ? step : null;
        insert.run(person, now - day + time, tags.event ?? event, surface, nudge,
          choice ? 'clicked' : step, choice, app, environment, excluded);
      }
    }
    return db.prepare(sql).all().map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

const shown = ['shown', 0];
const plan = ['plan', 1];
const saved = ['completed', 2];
const ledger = ['transactions', 1];
const dismissed = ['dismissed', 2];
const counts = (exposed, mature, editors, transactions, dismissed, completed, offer = budget, client = 'web') =>
  ({ offer, client, exposed, mature, editors, transactions, dismissed, completed });

test('deduplicates retries, separates editor and ledger intent, and reports both funnels', () => {
  const assignment = [shown, ['clicked', 1], saved].map(([step, time]) => [step, time, { nudge: goal, surface: 'mobile' }]);
  assert.deepEqual(report([
    [shown, plan, saved, shown, plan, saved, ['completed', 5], ...assignment].reverse(),
    [shown, ledger, saved], [shown, plan], [shown, ledger, dismissed],
    [shown, plan, dismissed, ['completed', 3]], [shown, ['shown', 1], ['plan', 2], ['completed', 3]],
    [shown, ['plan', 0], saved, ['dismissed', 4]],
    [shown, ['clicked', 1], dismissed].map(([step, at]) => [step, at, { nudge: goal, surface: 'mobile' }]),
  ]), [counts(7, 7, 4, 2, 3, 2), counts(2, 2, 2, 0, 1, 1, goal, 'mobile')]);
});

test('requires a prior matching editor within the first mature display', () => {
  const end = day - 30 * minute;
  assert.deepEqual(report([
    [plan, saved], [shown, ['plan', -1], saved], [shown, saved, ['plan', 2]],
    [shown, plan, ['completed', 30 * minute]], [shown, plan, ['completed', 30 * minute - 1]],
    [['shown', end], ['plan', end + 1], ['completed', end + 2]],
    [['shown', end + 1], ['plan', end + 2], ['completed', end + 3]],
    [['shown', -89 * day]], [['shown', -89 * day - 1]], [['shown', day + 1]],
  ]), [counts(7, 6, 4, 0, 0, 2)]);
});

test('no crossing identities, surfaces, nudges or project filters', () => {
  const excluded = [{ excluded: 1 }, { person: '' }, { app: 'other' }, { surface: 'server' },
    { environment: 'development' }, { event: 'goal_created' }, { nudge: 'first_budget' }];
  assert.deepEqual(report(excluded.map(tags => [['shown', 0, tags], plan, saved])), []);
  const other = [...excluded, { person: 'another' }, { surface: 'mobile' }, { nudge: goal }];
  assert.deepEqual(report(other.map(tags => [shown, plan, ['completed', 2, tags]])),
    [counts(other.length, other.length, other.length, 0, 0, 0)]);
});
