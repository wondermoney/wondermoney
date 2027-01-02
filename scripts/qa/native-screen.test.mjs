import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { appScreens, iosFailures, lastScreen, screenName } from './native-screen.mjs'
import { workspace } from './runtime.mjs'

const secret = 'private-test-output'
const tree = (...texts) => ({
  role: 'group',
  // iOS lists these around every screen.
  text: 'WonderMoney',
  children: [
    {
      role: 'group',
      children: texts.map((text) => (typeof text === 'string' ? { role: 'text', text } : text)),
    },
    ...[
      'Vertical scroll bar, 1 page',
      '9:41',
      'Mobile Service',
      'SSID, 3 of 3 Wi-Fi bars',
      '100% battery power',
    ].map((text) => ({ role: 'text', text })),
  ],
})

test('names each known screen and keeps everything else to itself', () => {
  for (const [texts, name] of [
    [['Your money in one place', 'Get started', 'I already have an account'], 'sign-up-welcome'],
    // Without its landmark "Continue". It also links to another known screen.
    [['Welcome back', 'Create an account', 'Connect your server'], 'sign-in'],
    [['Create your account', 'Already a member? Sign in', 'Read-only Open Banking'], 'sign-up-security'],
    [['Welcome back', 'Open in “WonderMoney”?', 'Cancel', 'Open'], 'the iOS "Open in" question'],
    [['Open with WonderMoney', 'Just once', 'Always'], 'an Android chooser'],
    [['WonderMoney isn’t responding', 'Close app', 'Wait'], 'an Android "not responding" dialog'],
    [['Development servers', secret], 'a development screen'],
    [['Something went wrong', secret], 'an error screen'],
    [[{ role: 'group', id: 'launch-screen' }], 'the launch screen'],
    [['Loading'], 'the launch screen'],
    [[], 'a blank screen or the splash'],
    [[{ role: 'image', id: 'assets/images/logo.png' }], 'a blank screen or the splash'],
    [
      [{ id: 'com.android.systemui:id/clock', children: [{ text: 'Notification' }] }],
      'a blank screen or the splash',
    ],
    [[secret], 'another screen'],
  ])
    assert.equal(screenName(tree(...texts)), name)
})

test('recognises the app by texts it still has', () => {
  const texts = new Set()
  const walk = (value) => (typeof value === 'string' ? texts.add(value) : Object.values(value).forEach(walk))
  walk(JSON.parse(readFileSync('apps/mobile/src/lib/i18n/resources/en.json', 'utf8')))
  // The boundary does not trust translations.
  const boundary = readFileSync('apps/mobile/src/components/app-error-boundary.tsx', 'utf8')
  for (const text of [...Object.values(appScreens).flat(), 'Loading'])
    assert(texts.has(text) || boundary.includes('>' + text + '<'), text)
  // Every screen the smoke tests visit.
  const inventory = readFileSync('.atlas/inventory/matrix.tsv', 'utf8')
    .split('\n')
    .map((row) => row.split('\t'))
  const visited = inventory.filter(
    ([, id, profile]) => /^(sign-in|sign-up|native-recovery)$/.test(id) && profile === 'ios',
  )
  assert.equal(visited.length, 3)
  for (const row of visited)
    for (const screen of row[6].split(/[^a-z-]+/).filter(Boolean)) assert(appScreens[screen], screen)
})

test('reads the failed step out of what Atlas prints, and only from the evidence of this run', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'qa-screen-'))
  const other = mkdtempSync(join(tmpdir(), 'qa-other-'))
  t.after(() => [home, other].forEach((dir) => rmSync(dir, { recursive: true, force: true })))
  const objects = join(home, 'projects', 'objects')
  mkdirSync(objects, { recursive: true })
  const save = (dir) => {
    const file = join(dir, 'tree.json')
    writeFileSync(file, JSON.stringify(tree('I already have an account', secret)))
    return file
  }
  const printed = (step) => ({
    stderr: 'progress ' + secret,
    stdout:
      'Checking\n' +
      JSON.stringify({
        error:
          'Trazo run failed. ' +
          JSON.stringify(
            { flows: [{ steps: [{ index: 1, result: 'ok', ms: 1 }, step] }], replay: [] },
            null,
            2,
          ) +
          '\n Command failed: node main.js { "x": 1 }',
      }),
  })
  const failed = { index: 2, result: 'failed', ms: 12400, error: secret, tree: save(objects) }
  assert.equal(lastScreen(printed(failed), home), 'showing sign-up-welcome, after 12 s')
  assert.equal(
    lastScreen(printed({ ...failed, index: 1, ms: 40600 }), home),
    "showing sign-up-welcome, after 41 s with the app's start",
  )
  assert.equal(lastScreen(printed({ ...failed, ms: secret }), home), 'showing sign-up-welcome')
  for (const error of [
    printed({ ...failed, tree: save(other) }),
    printed({ ...failed, tree: undefined }),
    { stdout: '{"error": broken', stderr: '' },
    { stdout: secret },
    undefined,
  ])
    assert.equal(lastScreen(error, home), '')
})

test('batch diagnostics do not create a missing store or follow an external history', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'qa-screen-'))
  const other = mkdtempSync(join(tmpdir(), 'qa-other-'))
  t.after(() => [home, other].forEach((dir) => rmSync(dir, { recursive: true, force: true })))
  const dir = join(home, 'projects', 'wondermoney', workspace.slice(0, 12), 'trazo', 'ios')
  mkdirSync(dir, { recursive: true })
  const batch = { journeys: ['sign-in', 'sign-up'], started: Date.now() }
  const read = () => iosFailures(home, batch, () => 'capture')
  assert.deepEqual(read(), [])
  const source = join(other, 'store.sqlite')
  writeFileSync(source, secret)
  symlinkSync(source, join(dir, 'store.sqlite'))
  assert.deepEqual(read(), [])
  assert.equal(readFileSync(source, 'utf8'), secret)
})
