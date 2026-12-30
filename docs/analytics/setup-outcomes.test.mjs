// Node 26. Run the actual queries on synthetic histories with PostHog functions supplied locally.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const hour = 3600000;
const week = 168 * hour;
const now = Date.parse('2026-12-30T12:00Z');
const sql = async name => (await readFile(new URL(`./setup-outcomes-${name}.sql`, import.meta.url), 'utf8'))
  .replaceAll('{filters.native(null)}', 'excluded = 0')
  .replaceAll('properties.', '')
  .replace(/INTERVAL (\d+) (DAY|HOUR)/g, (_, n, unit) => n * hour * (unit === 'DAY' ? 24 : 1));
const home = await sql('home');
const recovery = await sql('recovery');
const columns = 'surface presentation choices choice method kind provider result flow final nudge action reason automatic'.split(' ');

function report(query, histories) {
  const db = new DatabaseSync(':memory:');
  try {
    db.function('now', () => now);
    db.function('toString', value => value);
    db.function('JSONExtractArrayRaw', value => value);
    db.function('has', (array, value) => Number(JSON.parse(array ?? '[]').includes(JSON.parse(value))));
    db.exec(`CREATE TABLE events (distinct_id TEXT, timestamp INTEGER, event TEXT, excluded INTEGER,
      app TEXT, environment TEXT, ${columns.map(name => name + ' TEXT').join(', ')})`);
    const insert = db.prepare(`INSERT INTO events VALUES (?,?,?,?,?,?,${columns.map(() => '?').join(',')})`);
    for (const [index, history] of histories.entries()) {
      for (const [offset, event, props = {}] of history) {
        const row = { surface: 'server', ...props };
        insert.run(String(index), now - week + offset, event, row.excluded ?? 0,
          row.app ?? 'wondermoney', row.environment ?? 'production', ...columns.map(k => row[k] ?? null));
      }
    }
    return db.prepare(query).all().map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

const card = { surface: 'web', presentation: 'list' };
const view = (choices, time = 0, props) => [time, 'first_account_choices_viewed', { ...card, choices: JSON.stringify(choices), ...props }];
const pick = (choice, time = 1, props) => [time, 'first_account_choice_selected', { ...card, choice, ...props }];
const account = (method, time = 3) => [time, 'first_account_created', { method }];
const write = [4, 'first_manual_transaction_created'];
const imported = [5, 'import_committed', { kind: 'transactions', result: 'partial' }];
const eb = 'enable_banking';
const sf = 'simplefin';
const link = (provider, time) => [time, 'bank_connection_completed', { provider }];
const sync = (time, refresh = false) => [time, refresh ? 'account_sync_succeeded' : 'bank_sync_completed',
  { result: 'full_success', final: 'true', flow: refresh ? 'scheduled-refresh' : 'initial-add' }];
const nudge = (time, name, choice, surface = 'mobile') => [time, 'in_app_nudge_interacted',
  { nudge: name, action: choice ? 'clicked' : 'shown', surface, choice }];

test('Home keeps route, creation method and writes independent across clients and provider orderings', () => {
  const history = [view(['bank', 'manual', 'import']), pick('bank'), account('bank_connection'), link(eb, 4), sync(5)];
  const [bank, file, manual] = report(home, [
    [...history, ...history].reverse(),
    [view(['bank']), pick('bank'), link(sf, 2), account('bank_connection'), sync(week - 1, true)],
    [view(['import']), pick('import'), account('manual'), imported],
    [view(['import']), pick('import'), account('import'), [5, 'import_committed', { kind: 'portfolio', result: 'succeeded' }]],
    [view(['manual']), pick('manual'), account('manual'), write],
  ]);
  assert.deepEqual(bank, {
    ...card, choice: 'bank', exposed: 2, eligible: 2, repeat_viewers: 0, repeat_selectors: 0,
    selected: 2, created: 2, created_bank: 2, created_manual: 0, created_import: 0, linked: 2,
    synced_after_link_and_account: 2, saved_manual: 0, imported: 0,
  });
  assert.deepEqual([file.eligible, file.selected, file.created_manual, file.created_import, file.imported], [3, 2, 1, 1, 1]);
  assert.deepEqual([manual.eligible, manual.created, manual.saved_manual], [2, 1, 1]);
});

test('same offer required, first account fixes eligibility, repeats do not extend the clock', () => {
  const offer = view(['manual']);
  const press = pick('manual');
  const [row] = report(home, [
    [offer, press, press, view(['manual'], 2), pick('manual', 3), account('manual', week), write],
    [offer, press, account('manual', 0)], [offer, press, account('manual', 1)], [offer, press, account('manual', -100 * week)],
    [offer, pick('manual', -1), pick('manual', 1, { surface: 'mobile' }), pick('manual', 1, { presentation: 'suggested' })],
    [offer, pick('import'), account('manual')], [view(['manual'], 1), pick('manual', 2), account('manual')],
    [view(['manual'], -100 * week), offer, press],
    ...[{ excluded: 1 }, { environment: 'staging' }, { app: 'other' }].map(props => [view(['manual'], 0, props), press]),
  ]);
  assert.deepEqual([row.exposed, row.eligible, row.selected, row.created, row.repeat_viewers, row.repeat_selectors], [5, 4, 1, 0, 1, 1]);
});

test('manual failure, visible help, explicit retry, activation and subsequent outcomes are separate', () => {
  const failure = [0, 'bank_key_activation_failed', { reason: 'credential_refused', automatic: 'false' }];
  const help = nudge(1, 'bank_setup_help');
  const retry = nudge(2, 'bank_setup_help', 'retry');
  const activated = [3, 'bank_key_activated'];
  const history = [failure, help, retry, activated, link(eb, 4), sync(5)];
  const [shown, failed] = report(recovery, [
    [...history, ...history].reverse(),
    [failure, activated],
    [[0, 'bank_key_activation_failed', { reason: 'credential_refused', automatic: 'true' }], activated],
    [failure, help, nudge(2, 'bank_setup_help'), [3, 'bank_key_certificate_created'], activated],
    [failure, help, [2, 'bank_key_setup_abandoned'], retry, activated],
    [failure, help, nudge(2, 'bank_setup_help', 'add'), write],
  ]);
  // Help at +1 needs an extra millisecond of follow-up.
  assert.deepEqual([shown.observed, shown.eligible], [4, 0]);
  assert.deepEqual([failed.eligible, failed.shown_help, failed.key_activated, failed.activated_after_help, failed.synced_after_key_and_link], [5, 4, 2, 1, 1]);
  const [mature] = report(recovery, [
    history, [help, nudge(2, 'bank_setup_help'), [3, 'bank_key_setup_abandoned'], activated],
    [help, nudge(2, 'bank_setup_help', 'import'), imported], [help, nudge(2, 'bank_setup_help', 'retry', 'web')],
  ].map(events => events.map(([t, ...rest]) => [t - 1, ...rest])));
  assert.deepEqual([mature.eligible, mature.repeat_viewers, mature.clicked, mature.retried_manually,
    mature.activated_after_retry, mature.write_after_click], [4, 1, 2, 1, 1, 1]);
});

test('provider-specific links, terminal incidents, late successes and unrelated refreshes', () => {
  const failed = [0, 'bank_connection_failed', { provider: sf }];
  const start = [1, 'bank_connection_started', { surface: 'web', provider: sf }];
  const trouble = [0, 'account_add_sync_failed', { flow: 'initial-add', result: 'partial', final: 'true' }];
  const [empty, initial, simple, waiting] = report(recovery, [
    [failed, start, link(sf, 3), sync(4), sync(5, true)], [failed, start, link(eb, 3), sync(4, true)],
    [failed, link(sf, week)], [failed, start, link(sf, 2), [4, 'bank_sync_completed', { result: 'partial', final: 'true', flow: 'initial-add' }]],
    [trouble, sync(0), sync(week - 1)], [trouble, sync(week)], [trouble, sync(-1)],
    [[0, trouble[1], { ...trouble[2], final: 'false' }], sync(2)],
    [nudge(0, 'empty_account_actions'), nudge(1, 'empty_account_actions', 'import'), imported],
    [nudge(0, 'waiting_bank_key_card'), nudge(1, 'waiting_bank_key_card', 'import'), link(sf, 2)],
  ]);
  assert.deepEqual([empty.clicked, empty.write_after_click, waiting.clicked, waiting.linked], [1, 1, 1, 0]);
  assert.deepEqual([initial.eligible, initial.later_full_sync], [3, 1]);
  assert.deepEqual([simple.eligible, simple.started, simple.linked_after_start, simple.initial_after_link,
    simple.refresh_after_link, simple.later_full_sync], [4, 3, 2, 1, 1, 2]);
  assert.deepEqual(report(recovery, []), []);
});

test('offer choices overlap, repeated actions count once and earlier writes cannot mask later imports', () => {
  const waiting = 'waiting_bank_key_card';
  const empty = 'empty_account_actions';
  const help = 'bank_setup_help';
  const [guidance, account, key] = report(recovery, [
    [nudge(0, waiting), [1, 'in_app_nudge_interacted', { surface: 'mobile', action: 'clicked', nudge: waiting }],
      nudge(2, waiting, 'import'), nudge(3, waiting, 'import')],
    [nudge(0, empty), nudge(1, empty, 'connect'), nudge(2, empty, 'add')],
    [nudge(0, help), nudge(1, help, 'existing_key')],
    [nudge(0, help), write, nudge(4, help, 'import'), imported],
  ]);
  assert.deepEqual([guidance.chose_existing_key, guidance.chose_import, guidance.write_after_click], [1, 1, 1]);
  assert.deepEqual([account.clicked, account.chose_connect, account.chose_add], [1, 1, 1]);
  assert.deepEqual([key.clicked, key.chose_continue, key.chose_import], [1, 1, 1]);
});

test('inactive application notices only credit web links and later Enable Banking starts or links', () => {
  const name = 'bank_app_inactive_notice';
  const web = nudge(0, name, undefined, 'web');
  const mobile = nudge(0, name);
  const start = (provider, time) => [time, 'bank_connection_started', { surface: 'mobile', provider }];
  const guide = nudge(1, name, 'guide', 'web');
  const [phone, browser] = report(recovery, [
    [web, web, guide, guide, nudge(2, name, 'settings', 'web'), start(eb, 3), link(eb, 4)],
    [web, nudge(1, name, undefined, 'web'), start(sf, 2), link(sf, 3)],
    [web, nudge(1, name, 'retry', 'web'), start(eb, -1), link(eb, week)],
    [nudge(1, name, undefined, 'web'), nudge(2, name, 'guide', 'web'), link(eb, 3)],
    [mobile, nudge(1, name, 'settings'), guide, start(eb, 2), link(sf, 3)],
    [mobile, link(eb, 2)],
  ]);
  assert.equal(browser.cohort, name);
  assert.deepEqual([browser.observed, browser.eligible, browser.repeat_viewers, browser.clicked,
    browser.chose_guide, browser.chose_settings, browser.started, browser.linked, browser.linked_after_start],
    [4, 3, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual([phone.eligible, phone.clicked, phone.chose_settings, phone.chose_guide, phone.started,
    phone.linked, phone.linked_after_start], [2, 0, 0, 0, 1, 1, 0]);
});
