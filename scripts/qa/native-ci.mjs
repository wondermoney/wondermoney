import { execFile } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { promisify } from 'node:util'
import { setup } from './failure-issue.mjs'
import { iosFailures, lastScreen } from './native-screen.mjs'
import { dir, runtimeEnv, workspace } from './runtime.mjs'

// Keep this smoke test independent of catalog edits that could remove a step
// or weaken a parity rule. Never enter credentials or submit a recovery request.
const signedOut = {
  'sign-in': [['sign-in', 'Continue']],
  'sign-up': [
    ['sign-up-welcome', 'Get started', 'I already have an account'],
    ['sign-up-goals', 'See everything in one place', 'Decide later'],
    ['sign-up-registration', 'Continue with email', 'How we protect your data', 'Already a member? Sign in'],
    ['sign-up-security', 'Read-only Open Banking', 'Got it'],
    ['sign-up', 'Join now'],
  ],
  'native-recovery': [
    ['password-email', 'Send reset email'],
    ['password-link', 'Set a new password'],
    ['alternate-server', 'Connect your server'],
  ],
}
export const nativeJourneys = Object.freeze(Object.keys(signedOut))

function check(condition) {
  if (!condition) throw Error('Native QA check failed')
}

const only = (items, one) => Array.isArray(items) && items.length === 1 && items[0] === one

// On iOS the same accessible controls can be text nodes without an actions entry.
function labels(tree, found = new Set()) {
  if (tree.id?.startsWith('com.android.systemui:id/')) return found
  if (tree.text) found.add(tree.text.trim().replace(/\s+/g, ' '))
  for (const child of tree.children ?? []) labels(child, found)
  return found
}

export function verifyReview({ home, revision, profile, journeys, run, review }) {
  const screens = journeys.flatMap((id) => signedOut[id].map((screen) => [id, ...screen]))
  check(run.project === 'wondermoney' && only(run.profiles, profile))
  check(
    Array.isArray(run.journeys) &&
      run.journeys.length === journeys.length &&
      journeys.every((id, i) => run.journeys[i] === id),
  )
  check(run.shots === screens.length && only(Object.keys(run.trazo), profile) && run.trazo[profile])
  check(review.id === run.id && review.project === run.project && only(review.profiles, profile))
  check(only(Object.keys(review.platforms), profile) && review.platforms[profile] === profile)
  check(review.git.commit === revision && review.git.dirty === false)
  check(review.missing === 0 && review.unmatched === 0 && review.differences === 0)
  check(Array.isArray(review.rows) && review.rows.length === screens.length)
  // Atlas marks single-profile runs partial. Verify every expected row and
  // both evidence files inside this invocation's private store instead.
  const folder = realpathSync(review.dir)
  check(folder.startsWith(home + sep) && folder.endsWith(sep + run.id))
  check(realpathSync(run.manifest) === join(folder, 'run.json'))
  for (const [index, [journey, screen, ...required]] of screens.entries()) {
    const row = review.rows[index]
    check(row.journey === journey && row.screen === screen && row.captures.length === 1)
    const [shot] = row.captures
    check(shot.profile === profile && shot.journey === journey && shot.screen === screen)
    check(Array.isArray(shot.missing) && !shot.missing.length && shot.width > 0 && shot.height > 0)
    const stem = join(folder, profile, journey, screen)
    check(realpathSync(shot.image) === stem + '.webp' && statSync(shot.image).size > 0)
    check(realpathSync(shot.tree) === stem + '.json')
    const present = labels(JSON.parse(readFileSync(shot.tree, 'utf8')))
    check(required.every((text) => present.has(text)))
  }
  return screens.length
}

export function leaseIdentity(info, lease) {
  check(lease.workspace === workspace && Number.isSafeInteger(lease.pid) && lease.pid > 0)
  check(lease.db.owner && lease.db.owner === lease.device.owner)
  check(
    info.device.id && lease.device.id === info.device.id && lease.device.platform === info.device.platform,
  )
  return [lease.pid, lease.db.owner, lease.device.id].join('/')
}

export const readLease = () => JSON.parse(readFileSync(join(dir, 'lease.json'), 'utf8'))

// Subprocess errors may contain credentials, paths, or text from the device.
// Only report fixed categories. Never interpolate a match or the command.
export function failureHint(error) {
  // execFile can time out before the client writes a diagnostic.
  if (error?.timedOut === true) return 'command timeout'
  const output = String(error?.stderr ?? '') + '\n' + String(error?.stdout ?? '')
  // The quotes are escaped once for each JSON text the message is wrapped in.
  const missing = /Landed on the wrong screen: \\*"([^"\\]+)\\*" is missing/.exec(output)
  if (missing) {
    for (const [screen, landmark] of Object.values(signedOut).flat()) {
      if (missing[1] === landmark) return 'missing ' + screen + ' landmark'
    }
  }
  for (const [pattern, hint] of [
    [/simctl list/, 'simulator discovery'],
    [/simctl create/, 'simulator creation'],
    [/simctl shutdown|simctl delete/, 'simulator teardown'],
    [/QA simulator is not booted/, 'simulator state'],
    [/simctl boot/, 'simulator boot'],
    [/simctl install/, 'simulator app installation'],
    [/simctl get_app_container/, 'simulator app lookup'],
    [/simctl|QA simulator/, 'simulator control'],
    [/EADDRINUSE/, 'port in use'],
    [/Supervisor exited|Startup interrupted/, 'supervisor stopped'],
    [/api exited before startup|api timed out/, 'API startup'],
    [/Failed to run migrate:dev on the disposable database/, 'database migrations'],
    [/Failed to run seed:dev on the disposable database/, 'database seeding'],
    [/initdb/, 'database initialization'],
    [/pg_ctl/, 'database server control'],
    [/psql|createdb|dropdb|QA template/, 'database preparation'],
    [/disposable database|native Postgres/i, 'database setup'],
    [/"maestro"\s*:\s*false/, 'Maestro version probe'],
    [/Device discovery failed/, 'device discovery'],
    [/Could not verify money\.wonder\.app/, 'app discovery'],
    [/Could not find the selected/, 'device unavailable'],
    [/atlas doctor/, 'live doctor'],
    [/wrong screen|landmark|visible element|assertion.*failed/i, 'screen assertion'],
    [/driver not ready in time|DriverTimeout|MAESTRO_DRIVER_STARTUP_TIMEOUT/i, 'driver startup timeout'],
    [/ECONNREFUSED|connection refused|failed to connect|port .*unreachable/i, 'driver connection'],
    [/maestro mcp.*did not (start|list)/i, 'Maestro process'],
    [/MCP error.*timed out|request timed out/i, 'Maestro tool timeout'],
    [/xcodebuild.*(error|failed|exit)/i, 'XCTest launch'],
    [/maestro.*(driver|connect|start|did not)|XCTest/i, 'device driver'],
    [/timed? out|timeout/i, 'timeout'],
    [/Trazo run failed/, 'Trazo flow'],
  ]) {
    if (pattern.test(output)) return hint
  }
  return ''
}

export async function nativeCI(
  [profile, app, ...requested],
  { execute = promisify(execFile), lease = readLease, progress = () => {} } = {},
) {
  const valid = ['ios', 'android'].includes(profile)
  const cancel = new AbortController()
  const stop = () => cancel.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  let stage = 'configuration'
  let hint = ''
  let home
  let shots = 0
  let batch
  const timings = []
  const measure = (name, ms) => {
    if (Number.isSafeInteger(ms) && ms >= 0) timings.push(name + ' ' + Math.round(ms / 1000) + 's')
  }
  // For the failure issue. Like the message, only fixed names and categories.
  const results = []
  try {
    // Keep the reviewed order and reject duplicates, unknown IDs and empty
    // arguments before creating any resources or printing a journey name.
    const journeys = requested.length ? nativeJourneys.filter((id) => requested.includes(id)) : nativeJourneys
    check(valid && app && (!requested.length || journeys.length === requested.length))
    home = mkdtempSync(join(realpathSync(process.env.RUNNER_TEMP || tmpdir()), 'wm-native-'))
    const { ANDROID_HOME, ANDROID_SDK_ROOT, JAVA_HOME, WM_QA_ANDROID_IMAGE } = process.env
    const env = {
      ...runtimeEnv(),
      ANDROID_HOME,
      ANDROID_SDK_ROOT,
      JAVA_HOME,
      WM_QA_ANDROID_IMAGE,
      WM_QA_IOS_RUNTIME: profile === 'ios' ? process.env.WM_QA_IOS_RUNTIME : undefined,
      WM_QA_WAIT_FOR_IOS: profile === 'ios' ? '1' : undefined,
      ATLAS_HOME: home,
    }
    // Neither stream is safe to forward, including on failure or cancellation.
    const command = async (bin, args, timeout, cleanup = false) =>
      (
        await execute(bin, args, {
          env,
          timeout,
          signal: cleanup ? undefined : cancel.signal,
          maxBuffer: 8 * 1024 * 1024,
        })
      ).stdout
    // Trazo now starts XCTest during capture. Keep both startup allowances
    // separate from the existing twelve minutes for doctor and the flows.
    const timeouts = {
      up: profile === 'ios' ? 960000 : 720000,
      capture: profile === 'ios' ? 720000 + 720000 + 240000 : 420000,
    }
    const qa = async (action, ...args) =>
      JSON.parse(
        await command(
          process.execPath,
          ['scripts/qa/cli.mjs', 'env', action, ...args],
          timeouts[action] ?? 420000,
          action === 'down',
        ),
      )
    const revision = (await command('git', ['rev-parse', 'HEAD'], 30000)).trim()
    check(/^[0-9a-f]{40}$/.test(revision))
    stage = 'lease preflight'
    check((await qa('status')).phase === 'stopped')
    stage = 'startup'
    progress(stage)
    const info = await qa(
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
    )
    check(info.phase === 'ready')
    const identity = leaseIdentity(info, lease())
    try {
      check(info.fixture === 'anon' && info.device.platform === profile && info.device.appInstalled === true)
      check(
        info.api === 'http://127.0.0.1:3001' &&
          info.worker === false &&
          !info.web &&
          !info.storage &&
          !info.nativeLoginFile,
      )
      measure('seed template', info.timings?.templateMs)
      measure('device setup', info.timings?.deviceMs)
      // Trazo relaunches the app for each flow but can share one Maestro
      // session and live doctor across the signed-out iOS journeys.
      const groups = profile === 'ios' ? [journeys] : journeys.map((id) => [id])
      for (const group of groups) {
        const selection = group.join(',')
        stage = selection + ' lease'
        let retry = true
        const status = await qa('status').catch((error) => {
          cancel.signal.throwIfAborted()
          if (profile !== 'ios' || failureHint(error) !== 'simulator discovery') throw error
          check(leaseIdentity(info, lease()) === identity)
          retry = false
          return qa('status')
        })
        check(leaseIdentity(status, lease()) === identity && status.phase === 'ready')
        check(
          status.api === info.api && status.fixture === info.fixture && status.generation === info.generation,
        )
        if (profile === 'ios') {
          check(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(info.device.id))
          env.WM_QA_IOS_LEASE = JSON.stringify({ identity, generation: info.generation, retry })
        }
        stage = selection + ' capture'
        progress(stage)
        const begin = Date.now()
        if (group.length > 1) batch = { journeys: group, started: begin }
        let run
        const driver = join(home, 'ios-driver.json')
        try {
          run = await qa('capture', '--journey', selection, '--profile', profile)
        } finally {
          if (profile === 'ios' && (run || existsSync(driver))) {
            const previous = stage
            stage = 'iOS driver preflight'
            const { started, ready, retried } = JSON.parse(readFileSync(driver, 'utf8'))
            check(Number.isSafeInteger(started) && started >= begin && started <= Date.now())
            measure('Atlas preparation', started - begin)
            if (ready === undefined && !run) {
              measure('failed driver startup', Date.now() - started)
            } else {
              check(
                Number.isSafeInteger(ready) &&
                  ready >= started &&
                  ready <= Date.now() &&
                  typeof retried === 'boolean',
              )
              measure(retried ? 'driver with retry' : 'driver', ready - started)
              measure('flows and evidence', Date.now() - ready)
              stage = previous
            }
          }
        }
        batch = undefined
        check(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{8}$/.test(run.id))
        stage = selection + ' comparison'
        progress(stage)
        const review = JSON.parse(
          await command('atlas', ['compare', '--run', run.id, '--fail-on-missing', '--json'], 90000),
        )
        stage = selection + ' evidence'
        shots += verifyReview({
          home,
          revision,
          profile,
          journeys: group,
          run,
          review,
        })
        for (const journey of group) results.push({ journey, profile, ok: true })
      }
    } finally {
      const previous = stage
      stage = 'lease cleanup'
      progress(stage)
      check(leaseIdentity(info, lease()) === identity)
      check((await qa('down')).phase === 'stopped')
      stage = previous
    }
    cancel.signal.throwIfAborted()
    stage = 'passed'
  } catch (error) {
    // Before the evidence is deleted below.
    hint = [failureHint(error), home && lastScreen(error, home)].filter(Boolean).join(', ')
    const journey = nativeJourneys.find((id) => stage.startsWith(id + ' '))
    const step =
      (journey ? stage.slice(journey.length + 1) : profile + ' ' + stage) + (hint && ' (' + hint + ')')
    // Without a journey, the failure is in what every journey needs. A canceled run says nothing.
    if (valid && !cancel.signal.aborted) {
      const failed = batch && stage.endsWith(' capture') && iosFailures(home, batch, failureHint)
      if (failed?.length) {
        hint = failed.map((f) => [f.journey, f.hint].filter(Boolean).join(' ')).join(', ')
        for (const f of failed)
          results.push({
            journey: f.journey,
            profile,
            ok: false,
            error: 'capture' + (f.hint && ' (' + f.hint + ')'),
          })
      } else
        results.push(
          journey
            ? { journey, profile, ok: false, error: step }
            : { journey: setup, profile: 'native', ok: false, error: step },
        )
    }
  } finally {
    if (home) rmSync(home, { recursive: true, force: true })
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
  const result = stage === 'passed' ? stage : 'failed during ' + stage + (hint ? ' (' + hint + ')' : '')
  const count = shots + (shots === 1 ? ' screen.' : ' screens.')
  const message = 'Native QA (' + (valid ? profile : 'unknown') + ') ' + result + '. Verified ' + count
  return { passed: stage === 'passed', message, results, timings }
}

if (import.meta.main) {
  try {
    const { message, passed, results, timings } = await nativeCI(process.argv.slice(2), {
      progress: (stage) => console.log('Native QA starting ' + stage),
    })
    if (!passed) process.exitCode = 1
    const summary = timings.length
      ? message + '\n\nNative QA timings in seconds · ' + timings.join(' · ')
      : message
    console.log(summary)
    if (process.env.WM_QA_RESULTS) writeFileSync(process.env.WM_QA_RESULTS, JSON.stringify(results))
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n')
  } catch {
    console.error('Native QA failed during cleanup or reporting.')
    process.exitCode = 1
  }
}
