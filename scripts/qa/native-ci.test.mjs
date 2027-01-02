import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { parse } from 'yaml'
import { nativeCI } from './native-ci.mjs'
import { warmDriver } from './native-ios.mjs'
import { workspace } from './runtime.mjs'

const read = (file) => parse(readFileSync('.atlas/modules/authentication/' + file + '.yaml', 'utf8'))
const rules = read('parity')
const journeys = read('journeys')
const revision = 'f'.repeat(40)
const privateText = 'private-test-output'
const simulator = '00000000-0000-4000-8000-000000000001'

// Use the checked-in native journey order, landmarks and profile-specific
// parity rules to build synthetic evidence without invoking Atlas or an SDK.
function evidence(home, profile, selection) {
  const ids = selection.split(',')
  const suffix = { 'sign-in': '01234567', 'sign-up': '89abcdef', 'native-recovery': 'fedcba98' }
  const id = '2026-01-02T03-04-05-000Z-' + suffix[ids[0]]
  const dir = join(home, 'runs', id)
  for (const journey of ids) mkdirSync(join(dir, profile, journey), { recursive: true })
  const manifest = join(dir, 'run.json')
  const run = {
    project: 'wondermoney',
    id,
    profiles: [profile],
    journeys: ids,
    shots: ids.reduce((count, journey) => count + journeys[journey].screens.length, 0),
    partial: true,
    manifest,
    trazo: { [profile]: 'native-run' },
  }
  writeFileSync(manifest, JSON.stringify(run))
  const rows = ids.flatMap((journey) => {
    const steps = read('flows/' + journey + '.flow').steps.filter((step) => step.screen)
    return journeys[journey].screens.map((screen, index) => {
      const text = rules[screen].checks
        .filter((c) => !c.profiles || c.profiles.includes(profile))
        .map((c) => c.any[0])
      const children = [...new Set([...text, ...steps[index].landmarks])].map((text) => ({
        role: 'text',
        text,
      }))
      const stem = join(dir, profile, journey, screen)
      const shot = {
        screen,
        profile,
        journey,
        missing: [],
        actions: [],
        width: 720,
        height: 1600,
        image: stem + '.webp',
        tree: stem + '.json',
      }
      writeFileSync(shot.image, privateText)
      writeFileSync(shot.tree, JSON.stringify({ children }))
      return { journey, screen, captures: [shot] }
    })
  })
  const review = {
    id,
    dir,
    project: run.project,
    profiles: [profile],
    platforms: { [profile]: profile },
    git: { commit: revision, dirty: false },
    missing: 0,
    unmatched: 0,
    differences: 0,
    rows,
  }
  return { run, review }
}

async function exercise({ profile = 'ios', requested = [], change = () => {} } = {}) {
  const app = 'builds/QA app.' + (profile === 'ios' ? 'app' : 'apk')
  const owner = 'test-owner'
  const device = { id: profile === 'ios' ? simulator : 'test-device', platform: profile, appInstalled: true }
  const lease = { pid: 123, workspace, db: { owner }, device: { ...device, owner } }
  const ready = {
    phase: 'ready',
    device,
    api: 'http://127.0.0.1:3001',
    fixture: 'anon',
    generation: 1,
    worker: false,
  }
  const calls = []
  const sessions = []
  let home, current
  const execute = async (bin, args, { env, timeout }) => {
    home = env.ATLAS_HOME
    assert.equal(env.WM_QA_WAIT_FOR_IOS, profile === 'ios' ? '1' : undefined)
    const action = bin === process.execPath ? args[2] : bin
    if (action === 'capture' && profile === 'ios') {
      assert(timeout >= 720000 + 720000 + 240000)
      const open = async () => {
        const session = {
          client: {
            async callTool(request, schema, options) {
              calls.push({ action: 'inspect', args: request })
              assert.equal(schema, undefined)
              assert.equal(options.timeout, sessions.length === 1 ? 720000 : 240000)
              const result = {
                content: [{ type: 'text', text: JSON.stringify({ elements: [{ txt: privateText }] }) }],
              }
              change({ action: 'inspect', result, lease, home })
              return result
            },
          },
          async close() {
            session.closed = true
          },
        }
        sessions.push(session)
        return session
      }
      const driver = await warmDriver(simulator, open, {
        env,
        lease: () => lease,
        status: async () =>
          JSON.parse(
            (await execute(process.execPath, ['scripts/qa/cli.mjs', 'env', 'status'], { env })).stdout,
          ),
      })
      assert.equal(driver, sessions.at(-1))
      assert(!driver.closed)
      assert(sessions.slice(0, -1).every((session) => session.closed))
    }
    calls.push({ action, args })
    if (action === 'git') return { stdout: revision + '\n' }
    if (action === 'capture') current = evidence(home, profile, args[4])
    const result = {
      status: calls.some((c) => c.action === 'up') ? { ...ready } : { phase: 'stopped' },
      up: { ...ready },
      down: { phase: 'stopped' },
      capture: current?.run,
      atlas: current?.review,
    }[action]
    change({ action, result, lease, current, home })
    return { stdout: JSON.stringify(result), stderr: privateText }
  }
  const stages = []
  const { passed, message, results, timings } = await nativeCI([profile, app, ...requested], {
    execute,
    lease: () => lease,
    progress: (stage) => stages.push(stage),
  })
  assert.equal(existsSync(home), false)
  for (const text of [message, JSON.stringify(results), JSON.stringify(timings)])
    assert(!text.includes(privateText) && !text.includes(app) && !text.includes(device.id))
  return { passed, message, results, calls, app, stages, sessions, timings }
}

test('one managed lease runs all three signed-out journeys on each native platform', async () => {
  for (const profile of ['ios', 'android']) {
    const { passed, message, calls, app, stages } = await exercise({ profile })
    assert.equal(passed, true)
    assert.match(message, /Verified 9 screens/)
    const groups =
      profile === 'ios'
        ? [['sign-in,sign-up,native-recovery', '01234567']]
        : [
            ['sign-in', '01234567'],
            ['sign-up', '89abcdef'],
            ['native-recovery', 'fedcba98'],
          ]
    assert.deepEqual(stages, [
      'startup',
      ...groups.flatMap(([label]) => [label + ' capture', label + ' comparison']),
      'lease cleanup',
    ])
    if (profile === 'ios')
      assert.deepEqual(calls[4].args, { name: 'inspect_screen', arguments: { device_id: simulator } })
    assert.deepEqual(
      calls.map((c) => c.action),
      [
        'git',
        'status',
        'up',
        ...(profile === 'ios' ? ['status', 'inspect'] : []),
        ...groups.flatMap(() => ['status', 'capture', 'atlas']),
        'down',
      ],
    )
    assert.deepEqual(calls[2].args, [
      'scripts/qa/cli.mjs',
      'env',
      'up',
      '--api-only',
      '--fixture',
      'anon',
      '--device',
      profile,
      '--app',
      app,
      '--api-port',
      '3001',
      '--postgres',
      profile === 'ios' ? 'native' : 'docker',
    ])
    for (const [offset, [journey, suffix]] of groups.entries()) {
      const index = offset * 3 + (profile === 'ios' ? 6 : 4)
      assert.deepEqual(calls[index].args.slice(3), ['--journey', journey, '--profile', profile])
      assert.deepEqual(calls[index + 1].args, [
        'compare',
        '--run',
        '2026-01-02T03-04-05-000Z-' + suffix,
        '--fail-on-missing',
        '--json',
      ])
    }
  }
})

test('a scoped run checks exactly the requested signed-out journeys in reviewed order', async () => {
  for (const [requested, expected, shots] of [
    [['sign-in'], ['sign-in'], 1],
    [['sign-up'], ['sign-up'], 5],
    [['sign-up', 'sign-in'], ['sign-in', 'sign-up'], 6],
  ]) {
    const { passed, calls, message } = await exercise({ requested })
    assert.equal(passed, true)
    assert.deepEqual(
      calls.filter((c) => c.action === 'capture').map((c) => c.args[4]),
      [expected.join(',')],
    )
    assert.equal(calls.filter((c) => c.action === 'atlas').length, 1)
    assert.equal(calls.at(-1).action, 'down')
    assert.match(message, new RegExp('Verified ' + shots + ' screen'))
  }
})

test('rejects empty, duplicate or unreviewed journey arguments before contacting a device', async () => {
  for (const ids of [[''], ['sign-up', 'sign-up'], ['sign-in', 'overview'], ['__proto__'], [privateText]]) {
    const stages = []
    const { passed, message } = await nativeCI(['ios', 'app', ...ids], {
      execute: () => stages.push('subprocess'),
      progress: (stage) => stages.push(stage),
    })
    assert.deepEqual(stages, [])
    assert.equal(passed, false)
    assert.equal(message, 'Native QA (ios) failed during configuration. Verified 0 screens.')
  }
})

test('rejects stale, incomplete and mismatched evidence even when top-level counts look clean', async () => {
  for (const mutate of [
    ({ run }) => {
      run.shots--
    },
    ({ run }) => {
      run.profiles.push('android')
    },
    ({ run }) => {
      run.journeys = ['sign-in']
    },
    ({ run }) => {
      run.journeys.reverse()
    },
    ({ review }) => {
      ;[review.rows[0], review.rows[6]] = [review.rows[6], review.rows[0]]
    },
    ({ review }) => {
      review.rows.at(-1).captures[0].journey = 'sign-in'
    },
    ({ review }) => {
      review.id = 'earlier-run'
    },
    ({ review }) => {
      review.git.commit = 'a'.repeat(40)
    },
    ({ review }) => {
      review.git.dirty = true
    },
    ({ review }) => {
      review.missing = 1
    },
    ({ review }) => {
      review.unmatched = 1
    },
    ({ review }) => {
      review.rows.pop()
    },
    ({ review }) => {
      review.rows[2] = review.rows[1]
    },
    ({ review }) => {
      review.rows[0].captures[0].profile = 'android'
    },
    ({ review }) => {
      review.rows[1].captures[0].missing = [privateText]
    },
    ({ review }) => {
      writeFileSync(review.rows[2].captures[0].image, '')
    },
    ({ review }) => {
      writeFileSync(review.rows[3].captures[0].tree, JSON.stringify({ text: 'Got it' }))
    },
    ({ review }) => {
      writeFileSync(
        review.rows[4].captures[0].tree,
        JSON.stringify({ id: 'com.android.systemui:id/ok', text: 'Join now' }),
      )
    },
  ]) {
    const { passed, calls } = await exercise({
      change: ({ action, current }) => {
        if (action === 'capture') mutate(current)
      },
    })
    assert.equal(passed, false, String(mutate))
    assert.equal(calls.at(-1).action, 'down')
  }
})

test('never releases an existing lease, a failed startup or a replaced owner', async () => {
  for (const change of [
    ({ action, result }) => {
      if (action === 'status') result.phase = 'ready'
    },
    ({ action }) => {
      if (action === 'up') throw Error(privateText)
    },
    ({ action, lease }) => {
      if (action === 'capture') lease.pid++
    },
    ({ action, lease }) => {
      if (action === 'atlas') lease.device.owner = 'other'
    },
  ]) {
    const { passed, calls } = await exercise({ change })
    assert.equal(passed, false)
    assert(!calls.some((c) => c.action === 'down'))
  }
})

test('fails closed on a wrong API, capture, comparison or cleanup error and never replays a flow', async () => {
  for (const failed of ['up', 'inspect', 'capture', 'atlas', 'down']) {
    const { passed, calls } = await exercise({
      change: ({ action, result }) => {
        if (action !== failed) return
        if (action === 'up') result.api = 'https://example.test'
        else throw Error(privateText)
      },
    })
    assert.equal(passed, false)
    assert.equal(calls.at(-1).action, 'down')
    assert.equal(
      calls.filter((c) => c.action === 'capture').length,
      failed === 'up' || failed === 'inspect' ? 0 : 1,
    )
  }
})

test('one transient iOS driver failure rechecks ownership and retries before any capture', async () => {
  for (const failure of [
    { stderr: 'iOS driver not ready in time' },
    { stderr: 'XCTest connection refused' },
    { timedOut: true, killed: true, signal: 'SIGTERM', code: null },
  ]) {
    let attempts = 0
    const { passed, calls, sessions, timings } = await exercise({
      change({ action }) {
        if (action === 'inspect' && ++attempts === 1) throw Object.assign(Error(privateText), failure)
      },
    })
    assert.equal(passed, true)
    assert.equal(attempts, 2)
    assert.deepEqual(
      calls.slice(4, 9).map((c) => c.action),
      ['inspect', 'status', 'inspect', 'status', 'capture'],
    )
    assert.equal(sessions.length, 2)
    assert.match(timings.join(' '), /^Atlas preparation \d+s driver with retry \d+s flows and evidence \d+s$/)
    assert.equal(calls.filter((c) => c.action === 'capture').length, 1)
  }
})

test('a failed or empty hierarchy closes the session without starting a flow', async () => {
  for (const payload of [
    { isError: true },
    { content: [] },
    { content: [{ type: 'text', text: '{"elements":[]}' }] },
  ]) {
    const { passed, calls, sessions, results } = await exercise({
      change({ action, result }) {
        if (action === 'inspect') Object.assign(result, payload)
      },
    })
    assert.equal(passed, false)
    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].closed, true)
    assert.equal(
      calls.some((c) => c.action === 'capture'),
      false,
    )
    assert.equal(results[0].journey, 'setup')
    assert.match(results[0].error, /driver preflight/)
  }
})

test('an iOS capture cannot get credit without a completed driver preflight in its private store', async () => {
  const { passed, calls } = await exercise({
    change({ action, home }) {
      if (action === 'capture') rmSync(join(home, 'ios-driver.json'), { force: true })
    },
  })
  assert.equal(passed, false)
  assert.equal(
    calls.some((c) => c.action === 'atlas'),
    false,
  )
})

const discoveryFailure = () =>
  Object.assign(Error(privateText), { stderr: 'Command failed: xcrun simctl list devices --json' })

test('a cold simctl status failure gets one fresh lease check before the full first driver probe', async () => {
  let first = true
  const { passed, calls } = await exercise({
    change({ action, result }) {
      if (action === 'status' && result.phase === 'ready' && first) {
        first = false
        throw discoveryFailure()
      }
    },
  })
  assert.equal(passed, true)
  assert.deepEqual(
    calls.slice(3, 8).map((c) => c.action),
    ['status', 'status', 'inspect', 'status', 'capture'],
  )
})

test('simulator discovery and Maestro share one preflight retry, always on the same lease', async () => {
  for (const mode of ['persistent', 'replaced', 'unrelated', 'driver timeout']) {
    let checks = 0
    const { passed, calls, message } = await exercise({
      change({ action, result, lease }) {
        if (action === 'inspect')
          throw Object.assign(Error(privateText), {
            timedOut: true,
            killed: true,
            signal: 'SIGTERM',
            code: null,
          })
        if (action !== 'status' || result.phase !== 'ready') return
        checks++
        if (mode === 'replaced') lease.pid++
        if (mode === 'unrelated') throw Object.assign(Error(privateText), { stderr: 'connection refused' })
        if (checks === 1 || mode === 'persistent') throw discoveryFailure()
      },
    })
    assert.equal(passed, false)
    assert.equal(checks, mode === 'persistent' || mode === 'driver timeout' ? 2 : 1)
    assert.equal(calls.filter((c) => c.action === 'inspect').length, mode === 'driver timeout' ? 1 : 0)
    assert.equal(
      calls.some((c) => c.action === 'down'),
      mode !== 'replaced',
    )
    assert.equal(
      calls.some((c) => c.action === 'capture'),
      false,
    )
    if (mode === 'driver timeout') assert.match(message, /iOS driver preflight/)
  }
})

test('the driver retry is bounded and cannot follow an ownership change or an unknown failure', async () => {
  for (const mode of ['persistent', 'changed lease', 'unknown', 'terminated']) {
    const { passed, calls } = await exercise({
      change({ action, lease }) {
        if (action !== 'inspect') return
        if (mode === 'terminated')
          throw Object.assign(Error(privateText), {
            timedOut: false,
            killed: true,
            signal: 'SIGTERM',
            code: null,
          })
        if (mode === 'changed lease') lease.pid++
        const stderr = mode === 'unknown' ? privateText : 'DriverTimeout'
        throw Object.assign(Error(privateText), { stderr })
      },
    })
    assert.equal(passed, false)
    assert.equal(calls.filter((c) => c.action === 'inspect').length, mode === 'persistent' ? 2 : 1)
    assert.equal(
      calls.some((c) => c.action === 'capture'),
      false,
    )
    assert.equal(
      calls.some((c) => c.action === 'down'),
      mode !== 'changed lease',
    )
  }
})

test('only fixed diagnostic categories reach CI after a command fails', async () => {
  for (const [action, detail, failure] of [
    ['up', 'Command failed: xcrun simctl bootstatus', 'startup (simulator boot)'],
    ['up', 'Command failed: xcrun simctl list devices', 'startup (simulator discovery)'],
    ['up', 'Command failed: xcrun simctl install', 'startup (simulator app installation)'],
    ['up', 'Command failed: xcrun simctl get_app_container', 'startup (simulator app lookup)'],
    ['up', 'Supervisor exited.', 'startup (supervisor stopped)'],
    ['up', 'Failed to run migrate:dev on the disposable database', 'startup (database migrations)'],
    ['up', 'Failed to run seed:dev on the disposable database', 'startup (database seeding)'],
    ['up', 'Command failed: initdb', 'startup (database initialization)'],
    ['up', 'Command failed: pg_ctl', 'startup (database server control)'],
    ['capture', 'Trazo run failed. No visible element', 'sign-in capture (screen assertion)'],
    [
      'capture',
      'Landed on the wrong screen: "Continue" is missing.',
      'sign-in capture (missing sign-in landmark)',
    ],
    [
      // As it arrives: Atlas puts Trazo's JSON in its own.
      'capture',
      JSON.stringify({
        error:
          'Trazo run failed. ' +
          JSON.stringify({ error: 'Landed on the wrong screen: "Send reset email" is missing.' }, null, 2),
      }),
      'sign-in capture (missing password-email landmark)',
    ],
    ['capture', 'Command failed: atlas doctor', 'sign-in capture (live doctor)'],
    ['capture', 'Device discovery failed. Check xcrun', 'sign-in capture (device discovery)'],
    ['capture', '{"required":{"maestro":false}}', 'sign-in capture (Maestro version probe)'],
    ['capture', 'iOS driver not ready in time', 'sign-in capture (driver startup timeout)'],
    ['capture', 'XCTest connection refused', 'sign-in capture (driver connection)'],
    ['capture', 'unknown', 'sign-in capture'],
  ]) {
    const { message, stages } = await exercise({
      requested: ['sign-in'],
      change: (call) => {
        if (call.action === action) {
          throw Object.assign(Error(privateText), { stderr: detail + ' ' + privateText, stdout: privateText })
        }
      },
    })
    assert.equal(message, 'Native QA (ios) failed during ' + failure + '. Verified 0 screens.')
    assert.deepEqual(stages, action === 'up' ? ['startup'] : ['startup', 'sign-in capture', 'lease cleanup'])
  }
})

test('tells the failure issue which journeys ran, and blames the setup for anything before them', async () => {
  const broken = (action, journey) => (call) => {
    if (call.action === action && (!journey || call.result.journeys[0] === journey))
      throw Object.assign(Error(privateText), { stderr: 'Trazo run failed. No visible element' })
  }
  const second = await exercise({ profile: 'android', change: broken('capture', 'sign-up') })
  assert.deepEqual(second.results, [
    { journey: 'sign-in', profile: 'android', ok: true },
    { journey: 'sign-up', profile: 'android', ok: false, error: 'capture (screen assertion)' },
  ])
  const early = await exercise({ profile: 'android', change: broken('up') })
  assert.deepEqual(early.results, [
    { journey: 'setup', profile: 'native', ok: false, error: 'android startup (screen assertion)' },
  ])
  const all = await exercise()
  assert.deepEqual(
    all.results.map(({ journey, ok }) => [journey, ok]),
    [
      ['sign-in', true],
      ['sign-up', true],
      ['native-recovery', true],
    ],
  )
})

// Only the columns read from the pinned Trazo history. The caller deliberately
// gets no parseable flow list on stdout, just like a truncated Atlas error.
function failedBatch(mutate) {
  return exercise({
    change({ action, home }) {
      if (action !== 'capture') return
      const dir = join(home, 'projects', 'wondermoney', workspace.slice(0, 12), 'trazo', 'ios')
      const tree = 'a'.repeat(64)
      mkdirSync(join(dir, 'objects', 'aa'), { recursive: true })
      writeFileSync(
        join(dir, 'objects', 'aa', tree.slice(2) + '.json'),
        JSON.stringify({ children: [{ text: 'Welcome back' }, { text: privateText }] }),
      )
      const db = new DatabaseSync(join(dir, 'store.sqlite'))
      try {
        db.exec(`
          CREATE TABLE runs (id TEXT, platform TEXT, result TEXT, started TEXT, finished TEXT);
          CREATE TABLE flow_runs (id INTEGER, run TEXT, flow TEXT, result TEXT);
          CREATE TABLE steps (flow_run INTEGER, idx INTEGER, flow TEXT, target TEXT, platform TEXT,
                              tree TEXT, result TEXT, ms INTEGER, error TEXT);
          INSERT INTO flow_runs VALUES
            (1, 'this', 'sign-in', 'ok'), (2, 'this', 'sign-up', 'failed'), (3, 'this', 'native-recovery', 'ok');
        `)
        db.prepare("INSERT INTO runs VALUES ('this','ios','failed',?1,?1)").run({
          1: new Date().toISOString(),
        })
        db.prepare("INSERT INTO steps VALUES (2,3,'sign-up','app','ios',?,'failed',9100,?)").run(
          tree,
          'No visible element ' + privateText,
        )
        if (mutate) db.exec(mutate)
      } finally {
        db.close()
      }
      throw Object.assign(Error(privateText), { stdout: 'Trazo run failed. ...' + privateText })
    },
  })
}

test('a failed iOS batch names only confirmed failures and never publishes unverified successes', async () => {
  const { passed, message, calls, results } = await failedBatch()
  assert.equal(passed, false)
  assert.match(message, /Verified 0 screens/)
  assert.deepEqual(results, [
    {
      journey: 'sign-up',
      profile: 'ios',
      ok: false,
      error: 'capture (screen assertion, showing sign-in, after 9 s)',
    },
  ])
  assert.equal(calls.filter(({ action }) => action === 'capture').length, 1)
  assert.equal(
    calls.some(({ action }) => action === 'atlas'),
    false,
  )
  const several = await failedBatch(`
    UPDATE flow_runs SET result='failed' WHERE id=3;
    INSERT INTO steps VALUES (3,1,'native-recovery','app','ios',NULL,'failed',7200,'private-test-output');
  `)
  assert.deepEqual(several.results, [
    ...results,
    { journey: 'native-recovery', profile: 'ios', ok: false, error: 'capture' },
  ])
})

test('a stale, ambiguous, incomplete or malformed Trazo batch cannot blame a journey', async () => {
  for (const mutate of [
    'INSERT INTO runs SELECT * FROM runs',
    "UPDATE runs SET started='2000-01-01T00:00:00Z'",
    "UPDATE runs SET platform='android'",
    'UPDATE runs SET finished=NULL',
    "UPDATE runs SET result='ok'",
    "UPDATE flow_runs SET flow='private-test-output' WHERE id=1",
    'DELETE FROM flow_runs WHERE id=3',
    "UPDATE steps SET platform='android'",
    'DELETE FROM steps',
    'INSERT INTO steps SELECT * FROM steps',
    'DROP TABLE steps',
  ]) {
    const { passed, results } = await failedBatch(mutate)
    assert.equal(passed, false, mutate)
    assert.deepEqual(
      results.map(({ journey, profile, ok }) => [journey, profile, ok]),
      [['setup', 'native', false]],
      mutate,
    )
  }
})

test('says which known screen showed instead of the expected one', async () => {
  const { message, results } = await exercise({
    requested: ['sign-in'],
    change: ({ action, current }) => {
      if (action !== 'capture') return
      const { tree } = current.review.rows[0].captures[0]
      writeFileSync(
        tree,
        JSON.stringify({ children: [{ text: 'I already have an account' }, { text: privateText }] }),
      )
      const error = 'Landed on the wrong screen: "Continue" is missing.'
      const step = { index: 1, result: 'failed', ms: 41200, error, tree }
      const trazo = JSON.stringify({ flows: [{ steps: [step] }] }, null, 2)
      throw Object.assign(Error(privateText), {
        stdout: JSON.stringify({ error: 'Trazo run failed. ' + trazo + '\n ' + privateText }),
      })
    },
  })
  const reason = "(missing sign-in landmark, showing sign-up-welcome, after 41 s with the app's start)"
  assert.equal(message, 'Native QA (ios) failed during sign-in capture ' + reason + '. Verified 0 screens.')
  assert.equal(results[0].error, 'capture ' + reason)
})

test('invalid input fails without reflecting arguments to either CI output channel', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'native-summary-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const summary = join(home, 'summary')
  const result = spawnSync(process.execPath, ['scripts/qa/native-ci.mjs', privateText, privateText], {
    env: { HOME: home, GITHUB_STEP_SUMMARY: summary },
    encoding: 'utf8',
  })
  assert.equal(result.status, 1)
  assert.equal(result.stderr, '')
  assert.equal(result.stdout, readFileSync(summary, 'utf8'))
  assert.equal(
    readFileSync(summary, 'utf8'),
    'Native QA (unknown) failed during configuration. Verified 0 screens.\n',
  )
})
