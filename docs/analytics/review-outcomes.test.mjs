import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

// Execute the report itself, substituting only PostHog's project filter, dotted fields
// and interval literals. The synthetic clock and event timestamps use milliseconds.
const minute = 60_000;
const day = 1440 * minute;
const now = Date.UTC(2026, 11, 30, 12);
const sql = (await readFile(new URL('./review-outcomes.sql', import.meta.url), 'utf8'))
  .replaceAll('{filters.native(null)}', 'excluded = 0')
  .replaceAll('properties.', '')
  .replace(/INTERVAL (\d+) (DAY|MINUTE)/g, (_, n, unit) => String(n * (unit === 'DAY' ? day : minute)));

function report(...events) {
  const db = new DatabaseSync(':memory:');
  try {
    db.function('now', () => now);
    db.exec(`CREATE TABLE events (
      distinct_id TEXT, timestamp INTEGER, event TEXT, surface TEXT, nudge TEXT,
      action TEXT, app TEXT, environment TEXT, excluded INTEGER)`);
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const [action, offset, {
      person = 'one', client = 'web', offer = 'weekly_review', event = 'in_app_nudge_interacted',
      app = 'wondermoney', environment = 'production', excluded = 0,
    } = {}] of events) {
      insert.run(person, now - day + offset, event, client, offer, action, app, environment, excluded);
    }
    return db.prepare(sql).all().map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

function counts(exposures, eligible_exposures, clicks, dismissals, follow_through, overrides = {}) {
  return { offer: 'weekly_review', client: 'web', observed_people: 1,
    exposures, eligible_exposures, clicks, dismissals, follow_through, ...overrides };
}

test('replays, reversed arrival, repeated saves and overlapping displays', () => {
  const flow = [['shown', 0], ['clicked', 0], ['completed', 2], ['completed', 3]];
  assert.deepEqual(report(...flow, ...flow.reverse()), [counts(1, 1, 1, 0, 1)]);
  assert.deepEqual(report(['shown', 0], ['clicked', 1], ['shown', 2], ['completed', 3],
    ['dismissed', 4], ['clicked', 5], ['completed', 6]), [counts(2, 2, 1, 1, 0)]);
});

test('direct access, missing clicks, out of order or ambiguous actions get no credit', () => {
  assert.deepEqual(report(['clicked', 1], ['completed', 2]), []);
  assert.deepEqual(report(['shown', 0], ['completed', 1], ['clicked', 2],
    ['shown', 3], ['clicked', 4], ['dismissed', 4], ['completed', 5],
    ['shown', 6], ['clicked', 7], ['completed', 7]), [counts(3, 3, 2, 0, 0)]);
});

test('separate people, clients, offers and the project test filter', () => {
  const other = { person: 'two' };
  const monthly = { offer: 'monthly_review', client: 'mobile' };
  const excluded = [{ excluded: 1 }, { app: 'other' }, { environment: 'development' }, { person: '' },
    { client: 'server' }, { offer: 'return_review' }, { event: 'feature_screen_viewed' }];
  assert.deepEqual(report(...excluded.map(tags => ['shown', 1, tags])), []);
  assert.deepEqual(report(['shown', 0], ['clicked', 1], ['shown', 2, other], ['completed', 3, other],
    ['completed', 3, { client: 'mobile' }], ['completed', 3, { offer: 'monthly_review' }],
    ['completed', 4, { excluded: 1 }], ['shown', 0, monthly], ['clicked', 1, monthly], ['completed', 2, monthly]),
  [counts(1, 1, 1, 0, 1, monthly), counts(2, 2, 1, 0, 0, { observed_people: 2 })]);
});

test('only mature windows in the last 90 days contribute, excluding the right edge', () => {
  const start = -89 * day;
  const cutoff = day - 15 * minute;
  assert.deepEqual(report(['shown', start - 1], ['shown', start], ['clicked', start + 1],
    ['completed', start + 15 * minute], ['shown', cutoff], ['clicked', cutoff + 1],
    ['completed', day - 1], ['shown', cutoff + 1, { person: 'two' }],
    ['dismissed', day, { person: 'two' }], ['shown', day + 1]),
  [counts(3, 2, 2, 0, 1, { observed_people: 2 })]);
});
