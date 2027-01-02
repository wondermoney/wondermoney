import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'

const workflow = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'))
const entry = workflow('native-atlas')
const { plan, smoke } = workflow('_native-atlas').jobs

test('only iOS installs a runtime and joins it after setup but before native cache lookup', () => {
  const { steps } = smoke
  const begin = steps.findIndex((step) => step.id === 'runtime')
  const end = steps.findIndex((step) => step.id === 'simulator')
  assert(begin >= 0 && end > begin)
  for (const step of [steps[begin], steps[end]]) assert.equal(step.if, "matrix.platform == 'ios'")
  assert.equal(steps[end].env.RUNTIME_DIR, '${{ steps.runtime.outputs.dir }}')
  const prep = steps.slice(begin + 1, end)
  for (const name of ['setup-workspace', 'build-libs', 'setup-atlas'])
    assert(
      prep.some((step) => step.uses === './.github/actions/' + name),
      name,
    )
  assert(
    prep.some((step) => step.uses?.startsWith('actions/setup-java@') && step.with['java-version'] === '17'),
  )
  for (const command of ['brew install postgresql@18', 'native-postgres.test.mjs', 'install-maestro'])
    assert(
      prep.some((step) => step.run?.includes(command)),
      command,
    )
  const mobile = steps.findIndex((step) => step.with?.['node-version-file'] === 'apps/mobile/.nvmrc')
  const build = steps.findIndex((step) => step.id === 'build')
  const root = steps.findIndex((step) => step.with?.['node-version-file'] === '.nvmrc')
  assert(mobile > end && steps.findIndex((step) => step.id === 'base') > mobile)
  assert(build > mobile && root > build && steps.findIndex((step) => step.env?.WM_QA_RESULTS) > root)
})

// Execute both Actions steps in separate shells. Neither uses the host's simulator.
function simulator(t, mode) {
  const tmp = mkdtempSync(join(tmpdir(), 'qa-runtime-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const stub = (name, script) =>
    writeFileSync(join(tmp, name), '#!/bin/bash\nset -eu\n' + script, { mode: 0o700 })
  stub(
    'xcrun',
    `
    if [ "$*" = "simctl list runtimes available" ]; then exit 0; fi
    test "$*" = "simctl list runtimes --json"
    if [ "$MODE" = installed ] || [ -f "$RUNNER_TEMP/installed" ]; then
      echo '{"runtimes":[{"name":"iOS 18.5","isAvailable":true}]}'
    else
      echo '{"runtimes":[{"name":"iOS 26.5","isAvailable":true},{"name":"iOS 18.5","isAvailable":false}]}'
    fi`,
  )
  stub(
    'xcodebuild',
    `
    test "$*" = "-downloadPlatform iOS -buildVersion 18.5"
    touch "$RUNNER_TEMP/download"
    case "$MODE" in
      failure) exit 1 ;;
      missing) exit 0 ;;
    esac
    # The first step must return before we let the download finish.
    while [ ! -f "$RUNNER_TEMP/resume" ]; do
      if (( SECONDS > 5 )); then exit 1; fi
      sleep 0.02
    done
    touch "$RUNNER_TEMP/installed"`,
  )
  const env = {
    MODE: mode,
    RUNNER_TEMP: tmp,
    PATH: tmp + ':' + process.env.PATH,
    GITHUB_OUTPUT: join(tmp, 'outputs'),
    WM_QA_IOS_RUNTIME: smoke.env.WM_QA_IOS_RUNTIME,
  }
  const run = (id, prelude = '') =>
    execFileSync('bash', ['-c', prelude + '\n' + smoke.steps.find((step) => step.id === id).run], {
      env,
      stdio: 'pipe',
      timeout: 10000,
    })
  run('runtime')
  const dir = readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().replace(/^dir=/, '')
  assert(dir.startsWith(join(tmp, 'wm-ios-runtime.')))
  return {
    tmp,
    verify(runtimeDir = dir, sleep = 'command sleep 0.02') {
      env.RUNTIME_DIR = runtimeDir
      return run('simulator', 'sleep() { ' + sleep + '; }')
    },
  }
}

test('a pinned runtime is reused or installed while other steps run', (t) => {
  for (const mode of ['installed', 'download']) {
    const { tmp, verify } = simulator(t, mode)
    writeFileSync(join(tmp, 'resume'), '')
    verify()
    assert.equal(existsSync(join(tmp, 'download')), mode === 'download')
  }
})

test('a failed download or an unavailable runtime prevents the build', (t) => {
  for (const mode of ['failure', 'missing']) {
    const { verify } = simulator(t, mode)
    assert.throws(
      () => verify(),
      (error) => {
        assert.equal(error.status, 1)
        if (mode === 'failure') assert.match(error.stdout.toString(), /Failed to install iOS 18\.5/)
        return true
      },
    )
  }
})

test('a completion from an earlier job cannot release a stalled installer', (t) => {
  const { tmp, verify } = simulator(t, 'installed')
  verify()
  const stalled = mkdtempSync(join(tmp, 'wm-ios-runtime.'))
  assert.throws(
    () => verify(stalled, 'SECONDS=601'),
    (error) => {
      assert.equal(error.status, 1)
      assert.match(error.stdout.toString(), /Timed out installing iOS 18\.5/)
      return true
    },
  )
})

test('the Actions matrix skips unchanged batches and schedules both platforms for a full sweep', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'qa-batch-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  // Never use a GitHub token. The stub returns the already checked-out SHA.
  writeFileSync(
    join(tmp, 'gh'),
    '#!/bin/sh\nset -eu\ntest "$GITHUB_EVENT_NAME" = push\ngit rev-parse HEAD\n',
    {
      mode: 0o700,
    },
  )
  const targets = (event) => {
    const output = join(tmp, event)
    execFileSync('bash', ['-c', plan.steps.find((step) => step.id === 'plan').run], {
      env: {
        PATH: tmp + ':' + process.env.PATH,
        GITHUB_REPOSITORY: 'owner/repo',
        GITHUB_EVENT_NAME: event,
        GITHUB_STEP_SUMMARY: join(tmp, 'summary'),
        GITHUB_OUTPUT: output,
      },
    })
    return JSON.parse(readFileSync(output, 'utf8').replace(/^targets=/, ''))
  }
  assert.deepEqual(targets('push'), [])
  assert.match(smoke.if, /targets != '\[\]'/)
  for (const event of ['schedule', 'workflow_dispatch', 'pull_request']) {
    assert.deepEqual(targets(event), [
      { platform: 'ios', journeys: 'sign-in sign-up native-recovery', runner: 'macos-26' },
      { platform: 'android', journeys: 'sign-in sign-up native-recovery', runner: 'ubuntu-24.04' },
    ])
  }
})

test('pull requests test rebundling without a shared key and the cache stores ciphertext only', () => {
  const key = entry.jobs.capture.secrets['cache-key']
  assert.match(key, /github.ref == 'refs\/heads\/develop'/)
  assert.match(key, /github.event_name != 'pull_request'/)
  const caches = smoke.steps.filter((step) => step.uses?.startsWith('actions/cache/'))
  assert.equal(caches.length, 4)
  for (const step of caches) assert.equal(step.with.path, '${{ runner.temp }}/wm-native.enc')
  assert.match(caches[0].if, /enabled == 'true'/)
  assert.match(caches[1].if, /seal.outcome == 'success'/)
  assert.equal(smoke.steps.find((step) => step.id === 'probe').if, "github.event_name == 'pull_request'")
  // The only artifact holds journey names and fixed failure categories, never the evidence.
  const uploads = smoke.steps.filter((step) => step.uses?.startsWith('actions/upload-artifact'))
  const results = '${{ runner.temp }}/native-results-${{ matrix.platform }}.json'
  assert.deepEqual(
    uploads.map((step) => step.with.path),
    [results],
  )
  assert.equal(smoke.steps.find((step) => step.env?.WM_QA_RESULTS).env.WM_QA_RESULTS, results)
})

test('a failed SDK query disables both cache reads and writes without blocking a clean build', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'qa-sdk-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  writeFileSync(join(tmp, 'xcrun'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  writeFileSync(join(tmp, 'xcodebuild'), '#!/bin/sh\necho Xcode\n', { mode: 0o700 })
  const output = join(tmp, 'outputs')
  writeFileSync(output, '')
  const result = execFileSync('bash', ['-c', smoke.steps.find((step) => step.id === 'base').run], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
    env: {
      PATH: tmp + ':' + process.env.PATH,
      PLATFORM: 'ios',
      GITHUB_OUTPUT: output,
      GITHUB_REF: 'refs/heads/develop',
      GITHUB_EVENT_NAME: 'push',
      WM_NATIVE_QA_CACHE_KEY: 'test',
    },
  })
  assert.match(result, /Compiling without the shared cache/)
  assert.equal(readFileSync(output, 'utf8'), '')
})

test('only a sealed build gets an exact cache check and a delayed retry on a miss', () => {
  const steps = smoke.steps
  const save = steps.find((step) => step.uses?.startsWith('actions/cache/save@'))
  assert.equal(save['continue-on-error'], true)
  assert.match(save.with.key, /github\.run_id.*github\.run_attempt/)
  const [first, wait, retry, report] = steps.slice(steps.indexOf(save) + 1)
  for (const step of [first, retry]) {
    assert.match(step.uses, /^actions\/cache\/restore@/)
    assert.deepEqual(step.with, { path: save.with.path, key: save.with.key, 'lookup-only': true })
    assert.equal(step['continue-on-error'], true)
    assert.equal(step['timeout-minutes'], 1)
    assert.equal(step.env, undefined)
  }
  assert.equal(first.if, save.if)
  assert.equal(wait.if, save.if + ' && steps.' + first.id + ".outputs.cache-hit != 'true'")
  assert.match(wait.run, /^sleep [1-9]\d*$/)
  assert.equal(retry.if, wait.if)
  assert.equal(report.if, save.if)
  assert.deepEqual(report.env, {
    FIRST_HIT: '${{ steps.' + first.id + '.outputs.cache-hit }}',
    RETRY_HIT: '${{ steps.' + retry.id + '.outputs.cache-hit }}',
  })
})

test('an unconfirmed cache save warns in the log and job summary without failing native QA', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'qa-cache-report-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const report = smoke.steps.find((step) => step.env?.FIRST_HIT)
  const summary = join(tmp, 'summary')
  for (const [first, retry, found] of [
    ['true', '', true],
    ['', 'true', true],
    ['false', '', false],
    ['', '', false],
  ]) {
    writeFileSync(summary, 'Screens verified\n')
    const log = execFileSync('bash', ['-c', report.run], {
      encoding: 'utf8',
      env: { FIRST_HIT: first, RETRY_HIT: retry, GITHUB_STEP_SUMMARY: summary },
    })
    const text = readFileSync(summary, 'utf8')
    assert.match(text, /^Screens verified\n/)
    assert.equal(log.includes('::warning::'), !found)
    assert.match(text, found ? /Confirmed/ : /could not confirm.*rebuild/i)
  }
})
