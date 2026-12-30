// Run with Node 26: node --test docs/analytics/bank-key-handoff.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

// Keep the query's windows, ordering, grouping and predicates intact. Supply PostHog's
// project filter and flattened event properties, with timestamps in milliseconds.
const hour = 3_600_000;
const day = 24 * hour;
const now = Date.parse('2026-12-30T12:00:00Z');
const age = 10 * day; // Offset zero is the usual request, ten days before observation.
const sql = (await readFile(new URL('./bank-key-handoff.sql', import.meta.url), 'utf8'))
  .replaceAll('{filters.native(null)}', 'excluded = 0')
  .replaceAll('properties.', '')
  .replace(/INTERVAL (\d+) (DAY|HOUR)/g, (_, n, unit) => String(n * (unit === 'DAY' ? day : hour)));

const request = 'bank_key_setup_link_requested';
const open = 'bank_key_setup_link_opened';
const activate = 'bank_key_activated';
const certificate = 'bank_key_certificate_created';
const lapse = 'bank_key_setup_abandoned';

function report(histories) {
  const db = new DatabaseSync(':memory:');
  try {
    db.function('now', () => now);
    db.exec(`CREATE TABLE events (
      distinct_id TEXT, timestamp INTEGER, event TEXT, step TEXT, surface TEXT,
      app TEXT, environment TEXT, excluded INTEGER
    )`);
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const [person, events] of histories.entries()) {
      for (const [event, offset, step = 'sign_in', overrides = {}] of events) {
        const { surface = event === open ? 'web' : 'server', app = 'wondermoney',
          environment = 'production', excluded = 0 } = overrides;
        insert.run(String(person), now - age + offset, event,
          event === request || event === open ? step : null, surface, app, environment, excluded);
      }
    }
    return db.prepare(sql).all().map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

function counts(requesters, mature, opened, activated, activated_after_open) {
  return [{ requesters, mature, opened, activated, activated_after_open }];
}

test('replays and overlapping requests count once, in event time, across requested steps', () => {
  const history = [
    [request, 0], [request, hour, 'activate'], [open, 2 * hour, 'activate'],
    [open, 3 * hour, 'activate'], [activate, 4 * hour], [activate, 5 * hour],
  ];
  assert.deepEqual(report([[...history, ...history].reverse()]), counts(1, 1, 1, 1, 1));
  assert.deepEqual(report([
    [[request, 0], [open, hour, 'activate'], [request, 2 * hour, 'activate'], [activate, day]],
    [[request, 0], [open, hour], [request, 2 * hour], [activate, day]],
    [[request, 0], [request, 6 * day], [open, 7 * day], [activate, 8 * day]],
  ]), counts(3, 3, 1, 2, 1));
});

test('missing signals and a different signed-in account cannot fill a gap', () => {
  assert.deepEqual(report([
    [[request, 0], [activate, hour]],
    [[open, 1], [activate, hour]],
    [[request, 0], [open, 1]],
    [[request, 0]],
    [[request, 0], [open, 1, 'activate'], [open, 2, 'sign_in', { surface: 'mobile' }]],
    [[request, 0, null], [open, 1, null], [activate, 2]],
    [[request, 0], ['bank_key_setup_step_viewed', 1], [activate, 2]],
  ]), counts(5, 5, 1, 2, 0));
});

test('earlier activation excludes repeat setup and the first activation ends observation', () => {
  assert.deepEqual(report([
    [[activate, -100 * day], [request, 0], [open, hour], [activate, day]],
    [[activate, 0], [request, 0], [open, hour], [activate, day]],
    [[request, 0], [activate, 1], [open, 2], [activate, 3]],
    [[request, 0], [open, 1], [activate, 1]],
    [[open, -1], [request, 0], [open, 0], [activate, 1]],
  ]), counts(3, 3, 0, 3, 0));
});

test('a first certificate can follow the link, replacement and lapse cut off later steps', () => {
  assert.deepEqual(report([
    [[request, 0], [open, 1], [certificate, 2], [certificate, 2], [activate, 3]],
    [[certificate, -day], [request, 0], [certificate, 1], [open, 2], [activate, 3]],
    [[request, 0], [certificate, 1], [open, 2], [certificate, 3], [activate, 3]],
    [[request, 0], [open, 1], [lapse, 2], [request, 3], [activate, 4]],
    [[request, 0], [lapse, 1], [open, 1], [activate, 2]],
    [[certificate, -8 * day], [lapse, -day], [request, 0], [open, 1], [certificate, 2], [activate, 3]],
  ]), counts(6, 6, 4, 2, 2));
});

test('first request fixes the 90-day cohort and only full seven-day windows contribute', () => {
  const start = age - 90 * day;
  const cutoff = age - 7 * day;
  assert.deepEqual(report([
    [[request, start - 1], [request, 0], [open, 1], [activate, 2]],
    [[request, start], [open, start + 1], [activate, start + 7 * day]],
    [[request, cutoff], [open, cutoff + 1], [activate, cutoff + 7 * day - 1]],
    [[request, cutoff + 1], [open, cutoff + 2], [activate, cutoff + 3]],
    [[request, age]],
    [[request, age + 1]],
  ]), counts(4, 2, 2, 1, 1));
});

test('only tagged WonderMoney production history passing the project filter contributes', () => {
  assert.deepEqual(report([]), counts(0, 0, 0, 0, 0));
  const excluded = [{ excluded: 1 }, { environment: 'staging' }, { app: 'other' }, { surface: 'web' }];
  assert.deepEqual(report([
    ...excluded.map(tags => [[request, 0, 'sign_in', tags], [open, 1], [activate, 2]]),
    [[request, 0], [open, 1, 'sign_in', { excluded: 1 }], [activate, 2, null, { environment: 'development' }]],
  ]), counts(1, 1, 0, 0, 0));
});
