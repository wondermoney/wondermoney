import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'

const workflow = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'))
const entry = workflow('native-atlas')
const { plan, smoke } = workflow('_native-atlas').jobs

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
  assert.equal(caches.length, 2)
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
