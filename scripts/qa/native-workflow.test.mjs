import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  const mobile = steps.findLastIndex((step) => step.with?.['node-version-file'] === 'apps/mobile/.nvmrc')
  const build = steps.findIndex((step) => step.id === 'build')
  const root = steps.findLastIndex((step) => step.with?.['node-version-file'] === '.nvmrc')
  assert(mobile > end && steps.findIndex((step) => step.id === 'base') > mobile)
  assert(build > mobile && root > build && steps.findIndex((step) => step.env?.WM_QA_RESULTS) > root)
})

test('only iOS exports while installing tools, and only the foreground build can reuse a base', () => {
  const { steps } = smoke
  const start = steps.findIndex((step) => step.id === 'bundle')
  const finish = steps.findIndex((step) => step.id === 'build')
  assert(start > steps.findIndex((step) => step.uses === './.github/actions/build-libs'))
  assert.equal(steps[start].if, "matrix.platform == 'ios'")
  assert.equal(steps[start].env, undefined)
  assert.equal(steps[start - 1].if, steps[start].if)
  assert.equal(steps[start - 1].with['node-version-file'], 'apps/mobile/.nvmrc')
  assert.equal(steps[start + 1].if, steps[start].if)
  assert.equal(steps[start + 1].with['node-version-file'], '.nvmrc')
  const during = steps.slice(start + 1, finish)
  for (const command of ['brew install postgresql@18', 'install-maestro', 'native-cache.mjs restore'])
    assert(
      during.some((step) => step.run?.includes(command)),
      command,
    )
  assert(during.some((step) => step.id === 'simulator'))
  assert.equal(steps[finish].env.WM_IOS_BUNDLE, '${{ steps.bundle.outputs.dir }}')
  assert.equal(steps[finish].env.PLATFORM, '${{ matrix.platform }}')
  assert.equal(steps[finish + 1].id, 'probe')
  assert.equal(steps[finish + 1].env, undefined)
})

test('the real Actions shells join just this export, propagate errors and leave Android synchronous', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'qa-bundle-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const env = {
    PATH: process.env.PATH,
    RUNNER_TEMP: cwd,
    PLATFORM: 'ios',
    GITHUB_OUTPUT: join(cwd, 'outputs'),
    GITHUB_STEP_SUMMARY: join(cwd, 'summary'),
  }
  mkdirSync(join(cwd, '.github/scripts'), { recursive: true })
  writeFileSync(
    join(cwd, '.github/scripts/build-qa-mobile.sh'),
    `#!/bin/bash
set -eu
case "$*" in
  "ios export")
    echo private-build-output
    while [[ ! -e "$WM_IOS_BUNDLE/resume" ]]; do
      if (( SECONDS > 5 )); then exit 1; fi
      sleep 0.02
    done
    if [[ -f "$WM_IOS_BUNDLE/fail" ]]; then exit 1; fi
    touch "$WM_IOS_BUNDLE/done" ;;
  "ios finish")
    test -f "$WM_IOS_BUNDLE/done"
    echo "app=ios" >> "$GITHUB_OUTPUT" ;;
  android) echo "app=android" >> "$GITHUB_OUTPUT" ;;
  *) exit 2 ;;
esac`,
    { mode: 0o700 },
  )
  const step = (id, before = '') =>
    execFileSync('bash', ['-c', before + '\n' + smoke.steps.find((s) => s.id === id).run], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 10000,
    })
  function start() {
    writeFileSync(env.GITHUB_OUTPUT, '')
    step('bundle')
    env.WM_IOS_BUNDLE = readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().replace(/^dir=/, '')
    assert(env.WM_IOS_BUNDLE.startsWith(join(cwd, 'wm-ios-bundle.')))
    writeFileSync(env.GITHUB_OUTPUT, '')
    return env.WM_IOS_BUNDLE
  }
  const ok = start()
  writeFileSync(join(ok, 'resume'), '')
  assert(!step('build').includes('private-build-output'))
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'app=ios\n')
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /export/i)
  const failed = start()
  assert.notEqual(failed, ok)
  writeFileSync(join(failed, 'fail'), '')
  writeFileSync(join(failed, 'resume'), '')
  assert.throws(
    () => step('build'),
    (error) => {
      assert(![error.stdout, error.stderr].join('').includes('private-build-output'))
      return error.status === 1
    },
  )
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), '')
  env.WM_IOS_BUNDLE = mkdtempSync(join(cwd, 'wm-ios-bundle.'))
  assert.throws(
    () => step('build', 'sleep() { SECONDS=1000; }'),
    (error) => /timed out/i.test(error.stdout),
  )
  env.PLATFORM = 'android'
  env.WM_IOS_BUNDLE = ''
  step('build')
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'app=android\n')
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

test('only trusted iOS cache users retry a failed toolchain lookup once', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'qa-sdk-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const probe = `#!/bin/sh
if [ -n "$WM_NATIVE_QA_CACHE_KEY" ]; then touch "$HOME/leaked"; fi
echo probe >> "$HOME/attempts"
[ "$RECOVER" = yes ] && [ "$(wc -l < "$HOME/attempts")" -eq 2 ] || exit 1
echo sdk
`
  for (const command of ['xcrun', 'java']) writeFileSync(join(tmp, command), probe, { mode: 0o700 })
  writeFileSync(join(tmp, 'xcodebuild'), '#!/bin/sh\necho Xcode\n', { mode: 0o700 })
  writeFileSync(join(tmp, 'pod'), '#!/bin/sh\necho 1.16\n', { mode: 0o700 })
  const output = join(tmp, 'outputs')
  const summary = join(tmp, 'summary')
  const attempts = join(tmp, 'attempts')
  const identify = (env, expected) => {
    for (const file of [output, summary, attempts]) writeFileSync(file, '')
    const log = execFileSync(
      'bash',
      ['-eo', 'pipefail', '-c', smoke.steps.find((step) => step.id === 'base').run],
      {
        stdio: ['ignore', 'pipe', 'ignore'],
        encoding: 'utf8',
        env: {
          HOME: tmp,
          PATH: tmp + ':' + process.env.PATH,
          PLATFORM: 'ios',
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
          GITHUB_REF: 'refs/heads/develop',
          GITHUB_EVENT_NAME: 'push',
          WM_NATIVE_QA_CACHE_KEY: 'test',
          ...env,
        },
      },
    )
    assert.equal(existsSync(join(tmp, 'leaked')), false)
    assert.equal(readFileSync(attempts, 'utf8'), 'probe\n'.repeat(expected))
    return log
  }
  assert.match(identify({ RECOVER: 'yes' }, 2), /Retrying once/)
  assert.match(readFileSync(output, 'utf8'), /^enabled=true\nscope=v1-ios-[a-f0-9]{64}\n$/)
  assert.doesNotMatch(readFileSync(summary, 'utf8'), /Compiling without/)

  for (const [env, expected] of [
    [{}, 2],
    [{ PLATFORM: 'android' }, 1],
    [{ WM_NATIVE_QA_CACHE_KEY: '' }, 1],
    [{ GITHUB_EVENT_NAME: 'pull_request' }, 1],
    [{ GITHUB_REF: 'refs/heads/feature' }, 1],
  ]) {
    assert.match(identify(env, expected), /::warning::.*Compiling without the shared cache/)
    assert.match(readFileSync(summary, 'utf8'), /Compiling without the shared cache/)
    assert.equal(readFileSync(output, 'utf8'), '')
  }
})

test('a malformed digest or output from a failed lookup cannot enable native reuse', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'qa-digest-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const output = join(tmp, 'outputs')
  for (const command of ['echo malformed', 'echo ' + 'a'.repeat(64) + '\nexit 1']) {
    writeFileSync(join(tmp, 'node'), '#!/bin/sh\n' + command + '\n', { mode: 0o700 })
    writeFileSync(output, '')
    execFileSync('bash', ['-c', smoke.steps.find((step) => step.id === 'base').run], {
      env: {
        PATH: tmp + ':' + process.env.PATH,
        PLATFORM: 'ios',
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: join(tmp, 'summary'),
        GITHUB_REF: 'refs/heads/develop',
        GITHUB_EVENT_NAME: 'push',
        WM_NATIVE_QA_CACHE_KEY: 'test',
      },
    })
    assert.equal(readFileSync(output, 'utf8'), '')
  }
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
