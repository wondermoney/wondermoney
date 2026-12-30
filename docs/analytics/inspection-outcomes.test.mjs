import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const minute = 60_000;
const day = 1440 * minute;
const now = Date.parse('2026-12-30T12:00:00Z');
const sql = (await readFile(new URL('./inspection-outcomes.sql', import.meta.url), 'utf8'))
  .replaceAll('{filters.native(null)}', 'excluded = 0')
  .replaceAll('properties.', '')
  .replace(/INTERVAL (\d+) (DAY|MINUTE|SECOND)/g, (_, n, unit) =>
    String(n * ({ DAY: day, MINUTE: minute, SECOND: 1000 })[unit]));

const forecast = 'forecast_shortfall';
const recurring = 'recurring_change';
const row = (exposed, mature, requests, inspections, dismissals, surface = 'web', review = forecast) =>
  ({ surface, review, exposed, mature, requests, inspections, dismissals });

function report(histories) {
  const db = new DatabaseSync(':memory:');
  try {
    db.function('now', () => now);
    db.exec(`CREATE TABLE events (
      distinct_id TEXT, timestamp INTEGER, event TEXT, surface TEXT, nudge TEXT,
      action TEXT, app TEXT, environment TEXT, excluded INTEGER
    )`);
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const [person, history] of histories.entries()) {
      for (const [action, offset, overrides = {}] of history) {
        const { surface = 'web', nudge = forecast, event = 'in_app_nudge_interacted',
          app = 'wondermoney', environment = 'production', excluded = 0, id = String(person) } = overrides;
        insert.run(id, now - day + offset, event, surface, nudge, action, app, environment, excluded);
      }
    }
    return db.prepare(sql).all().map(result => ({ ...result }));
  } finally {
    db.close();
  }
}

const success = [['shown', 0], ['clicked', 1], ['completed', 2]];
test('both reviews count people once per surface despite replay, retries and later dismissal', () => {
  const history = [...success, ...success, ['clicked', 100], ['completed', 200], ['dismissed', 300]];
  assert.deepEqual(report([['web', 'mobile'].flatMap(surface => [forecast, recurring].flatMap(nudge =>
    history.map(([step, offset]) => [step, offset, { surface, nudge }]))).reverse()]), [
    row(1, 1, 1, 1, 1, 'mobile'), row(1, 1, 1, 1, 1, 'mobile', recurring),
    row(1, 1, 1, 1, 1), row(1, 1, 1, 1, 1, 'web', recurring),
  ]);
});

test('missing, out-of-order or unrelated actions cannot complete a review', () => {
  assert.deepEqual(report([
    [['shown', 0], ['completed', 1], ['clicked', 2]],
    [['clicked', 1], ['completed', 2]],
    [['shown', 0], ['clicked', 1], ['completed', 2, { surface: 'mobile' }]],
    [['shown', 0], ['clicked', 1], ['completed', 2, { nudge: recurring }]],
    [['shown', 0], ['clicked', 1], ['completed', 2, { id: 'other' }]],
    [['shown', 0], ['clicked', 1], ['dismissed', 2], ['completed', 3]],
    [['shown', 0], ['dismissed', 1], ['clicked', 2], ['completed', 3]],
    [['shown', 0], ['shown', 1], ['clicked', 2], ['completed', 3]],
  ]), [row(7, 7, 5, 0, 2)]);
});

test('maturity, exposure window and request timeout use event time and exact boundaries', () => {
  const cutoff = day - 10 * minute;
  assert.deepEqual(report([
    [['shown', -89 * day - 1]], [['shown', -89 * day]],
    [['shown', cutoff], ['clicked', cutoff], ['completed', cutoff + 1]],
    [['shown', cutoff + 1], ['clicked', cutoff + 2], ['completed', cutoff + 3]],
    [['shown', day + 1]],
    [['shown', 0], ['clicked', 10 * minute - 1], ['completed', 10 * minute]],
    [['shown', 0], ['clicked', 1], ['completed', 30001]],
    [['shown', 0], ['clicked', 1], ['clicked', minute], ['completed', minute + 29999]],
  ]), [row(6, 5, 4, 2, 0)]);
});

test('project exclusions, unrelated navigation and other nudges contribute nothing', () => {
  assert.deepEqual(report([
    { excluded: 1 }, { id: '' }, { app: 'other' }, { environment: 'staging' }, { surface: 'server' },
    { event: 'feature_screen_viewed' }, { nudge: 'recurring_review' },
  ].map(tags => success.map(([step, time]) => [step, time, tags]))), []);
});
