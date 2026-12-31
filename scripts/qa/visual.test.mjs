import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { parse } from 'yaml'
import { definitions } from '../../.atlas/definitions.mjs'
import { approvedFlow, eligible, mergedBase, reviewed, select } from './visual/plan.mjs'
import { images } from './visual/capture.mjs'
import { compare, readFrame, review } from './visual/run.mjs'

const workflow = readFileSync('.github/workflows/visual-review.yml', 'utf8')
const { jobs } = parse(workflow)
const smoke = ['scripts/qa/visual/capture.mjs']
function journey(id, fixture) {
  return {
    id,
    screens: ['start', 'end'],
    sources: ['apps/web/' + id],
    targets: ['desktop', 'phone'].map((profile) => ({ profile, fixture, flow: id + '.yaml' })),
  }
}
const catalog = {
  modules: [],
  shared: ['apps/web/components/ui'],
  journeys: [
    journey('sign-in', 'anon'),
    journey('first-answer', 'spending-answer'),
    journey('budget-change', 'owner'),
    journey('overview', 'owner'),
    journey('unapproved', 'owner'),
    journey('ledger', 'other'),
  ],
}

test('every reviewed web fixture still matches both Atlas targets', () => {
  const { journeys } = definitions()
  for (const [id, fixture] of reviewed) {
    const journey = journeys.find((j) => j.id === id)
    for (const profile of ['desktop', 'phone']) {
      const target = journey?.targets.find((t) => t.profile === profile)
      assert.equal(target?.fixture, fixture, id + ' on ' + profile + ' needs a visual fixture review')
    }
  }
})

test('a change to the Add account dialog selects the chooser at both web sizes', () => {
  const { jobs } = select(
    definitions(),
    [
      'apps/web/components/account/AccountCreateModal.tsx',
      'apps/web/components/account/bank-link-credential-step.test.tsx',
    ],
    ({ id }, flow) => approvedFlow(readFileSync(flow, 'utf8'), id),
  )
  assert.equal(jobs[0]?.id, 'account-setup')
  assert.deepEqual(jobs[0].screens, ['add-account-entry', 'account-create'])
})

test('vetted flows match both web profiles, the fixture and every ordered screen', () => {
  const { summary } = select(catalog, ['.atlas/config.yaml'], () => true)
  assert.deepEqual(summary, {
    smoke: false,
    affected: 6,
    selected: 2,
    deferred: 2,
    unsupported: 2,
    expected: 8,
    unmapped: 0,
  })
  const j = catalog.journeys[0]
  const matrix = j.targets.map((t) => ['auth', j.id, t.profile, t.fixture, '', t.flow, 'start, end'])
  const yaml = JSON.stringify({
    name: 'sign-in-web',
    steps: [
      { on: 'app', open: '/en', screen: 'start' },
      { on: 'app', screen: 'end' },
    ],
  })
  const check = (prior, flow) => eligible(j, 'sign-in.yaml', 'anon', prior, yaml, flow)
  assert.ok(check(matrix, yaml))
  assert.ok(!check(matrix, yaml + '\n'))
  assert.ok(!check(matrix.slice(1), yaml))
  matrix[0][6] = 'end, start'
  assert.ok(!check(matrix, yaml))
})

test('prioritize direct source matches, bound shared changes, and skip native or unapproved flows', () => {
  const pick = (paths) => select(catalog, paths, () => true)
  const budget = pick(['apps/web/components/ui/Button.tsx', 'apps/web/budget-change/Modal.tsx'])
  assert.equal(budget.jobs[0].id, 'budget-change')
  assert.ok(budget.summary.deferred > 0)
  assert.equal(pick(['apps/mobile/src/features/budgets/budget-edit-screen.tsx']).jobs.length, 0)
  assert.equal(pick(['apps/web/path-not-in-catalog.tsx']).summary.unmapped, 1)
  assert.equal(select(catalog, smoke, () => false).jobs.length, 0)
  assert.deepEqual(
    pick(smoke).jobs.map((j) => j.fixture),
    ['anon', 'spending-answer'],
  )
  assert.equal(pick(smoke).summary.smoke, true)
  const source = (step) => JSON.stringify({ name: 'sign-in-web', steps: [{ on: 'app', ...step }] })
  for (const step of [
    { open: 'https://example.invalid' },
    { open: '//example.invalid' },
    { use: 'other' },
    { do: [{ type: 'text' }] },
    { do: [{ tap: 'login', shell: 'x' }] },
  ])
    assert.equal(approvedFlow(source(step), 'sign-in'), false)
})

test('incomplete or reordered Trazo captures cannot become successful pairs', async () => {
  const job = { id: 'overview', screens: ['home', 'more'] }
  const steps = job.screens.map((screen) => ({
    screen,
    result: 'ok',
    image: screen + '.webp',
    platform: 'web',
  }))
  const run = { result: 'ok', flows: [{ name: 'overview-web', result: 'ok', steps }] }
  assert.deepEqual(images(run, job), ['home.webp', 'more.webp'])
  steps.reverse()
  assert.throws(() => images(run, job))
  steps.pop()
  assert.throws(() => images(run, job))
  const failures = (stage) => new Map(['desktop', 'phone'].map((p) => ['overview/' + p, { error: stage }]))
  assert.deepEqual(
    await review({ jobs: [job] }, failures('fixture'), failures('capture')),
    ['desktop', 'phone'].map((profile) => ({ id: 'overview', profile, base: 'fixture', head: 'capture' })),
  )
})

test('reject trees, symlinks and files outside the private Trazo store', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'visual-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = join(dir, 'store')
  mkdirSync(store)
  const outside = join(dir, 'other.webp')
  writeFileSync(outside, 'RIFF0000WEBP')
  symlinkSync(outside, join(store, 'link'))
  writeFileSync(join(store, 'tree'), '{}')
  for (const path of [outside, join(store, 'link'), join(store, 'tree')])
    assert.throws(() => readFrame(store, path))
})

test('the base is the develop commit the candidate was merged with, also after develop moved', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'visual-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  const commit = (message) => {
    git('commit', '--allow-empty', '--no-gpg-sign', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'develop')
  const eventBase = commit('the base when the event was sent')
  git('switch', '-q', '-c', 'change')
  const head = commit('the pull request')
  assert.throws(() => mergedBase(head, dir), /not a merge/)
  git('switch', '-q', 'develop')
  const moved = commit('develop moves while the job waits')
  git('merge', '-q', '--no-ff', '--no-gpg-sign', '-m', 'candidate', 'change')
  assert.equal(mergedBase(head, dir), moved)
  assert.notEqual(moved, eventBase)
  assert.equal(mergedBase(eventBase, dir), null)
})

test('the workflow compares, and reports, only the base that the planner read from the checkout', () => {
  assert.equal(workflow.includes('base.sha'), false)
  const step = (id) => jobs.compare.steps.find((s) => s.id === id)
  assert.match(step('plan').run, /plan\.mjs --merged "\$HEAD_SHA"/)
  assert.equal(step('plan').env.HEAD_SHA, '${{ github.event.pull_request.head.sha }}')
  assert.equal(step('review').env.BASE, '${{ steps.plan.outputs.base }}')
  assert.equal(jobs.compare.outputs.base, '${{ steps.plan.outputs.base }}')
  assert.equal(jobs.comment.steps[0].env.BASE, '${{ needs.compare.outputs.base }}')
})

// The ordinary catalog job needs only Node and YAML. The capture job exercises
// the pinned native pixel pipeline too, before booting either app.
const tools = process.env.WM_VISUAL_TOOLS
test('Trazo can find Chromium and Playwright can start its headless shell', { skip: !tools }, async () => {
  const { chromium } = createRequire(join(tools, 'package.json'))('playwright')
  assert.ok(existsSync(chromium.executablePath()), 'Install full Playwright Chromium for Trazo')
  const browser = await chromium.launch({ headless: true })
  await browser.close()
})

test(
  'pixel pipeline finds a real change and publishes PNGs without source metadata',
  { skip: !tools },
  async (t) => {
    const store = mkdtempSync(join(tmpdir(), 'visual-test-'))
    t.after(() => rmSync(store, { recursive: true, force: true }))
    const sharp = createRequire(join(tools, 'package.json'))('sharp')
    const frame = async (background) => {
      const path = join(store, background + '.webp')
      await sharp({ create: { width: 780, height: 1688, channels: 3, background } })
        .withMetadata()
        .webp({ lossless: true })
        .toFile(path)
      return { store, paths: [path] }
    }
    const original = await frame('white')
    const candidate = await frame('black')
    assert.equal((await compare(tools, 'phone', original, original, 0)).changed, 0)
    const result = await compare(tools, 'phone', original, candidate, 0)
    assert.equal(result.changed, 780 * 1688)
    assert.deepEqual(Object.keys(result.files), ['before', 'after', 'diff'])
    for (const image of Object.values(result.files)) {
      const { format, exif, icc } = await sharp(image).metadata()
      assert.equal(format, 'png')
      assert.equal(exif, undefined)
      assert.equal(icc, undefined)
    }
    await assert.rejects(compare(tools, 'desktop', original, candidate, 0), /dimensions/)
  },
)

test('the writer has no checkout and the read-only capture job publishes only PNG files', () => {
  assert.equal(workflow.includes('pull_request_target'), false)
  assert.equal(/secrets\.|download-artifact/.test(workflow), false)
  assert.deepEqual(parse(workflow).permissions, { contents: 'read' })
  assert.deepEqual(jobs.comment.permissions, { 'pull-requests': 'write' })
  assert.equal(jobs.comment.steps.length, 1)
  assert.equal(jobs.compare.steps[0].with['persist-credentials'], false)
  assert.equal(
    jobs.compare.steps.find((s) => s.id === 'upload').with.path,
    '${{ runner.temp }}/visual-pairs/*.png',
  )
  assert.match(jobs.compare.if, /head.repo.full_name == github.repository/)
})

// Exercise the exact inline writer with a fake GitHub API and no host privileges.
const report = {
  expected: 2,
  affected: 1,
  selected: 1,
  deferred: 0,
  unsupported: 0,
  unmapped: 2,
  rows: [
    { id: 'overview', screen: 'home', profile: 'desktop', changed: 100, total: 2880 * 1920 },
    { id: 'overview', profile: 'phone', head: 'page' },
  ],
}
function comment(data, { id = '', head = 'current', artifact = '12345', base = 'a1b2c3d4'.repeat(5) } = {}) {
  const writes = []
  const execFileSync = (cmd, args) => {
    assert.equal(cmd, 'gh')
    if (args.includes('--paginate')) {
      assert.match(args.at(-1), /github-actions\[bot\].*wondermoney-visual-review/)
      return id
    }
    if (args.includes('.head.sha')) return head
    writes.push(args)
    return ''
  }
  runInNewContext(jobs.comment.steps[0].run, {
    require: () => ({ execFileSync }),
    process: {
      env: {
        REPORT: JSON.stringify(data),
        GITHUB_REPOSITORY: 'owner/repo',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_RUN_ID: '456',
        BASE: base,
        HEAD_SHA: 'current',
        PR: '42',
        ARTIFACT: artifact,
      },
    },
  })
  return writes
}

test('show actual differences, coverage and failures, link only this run and refresh a single current comment', () => {
  const [args] = comment(report)
  assert.equal(args[1], 'repos/owner/repo/issues/42/comments')
  assert.ok(args.includes('POST'))
  const body = args.at(-1)
  for (const text of [
    'Base `a1b2c3d4` vs PR',
    '1/2 screen pairs',
    '100 px',
    'candidate page',
    'actions/runs/456/artifacts/12345',
    '2 unmapped',
  ])
    assert.ok(body.includes(text))
  const [patch] = comment(report, { id: '123' })
  assert.equal(patch[1], 'repos/owner/repo/issues/comments/123')
  assert.ok(patch.includes('PATCH'))
  assert.equal(comment(report, { head: 'new' }).length, 0)
  assert.match(comment({ ...report, rows: undefined })[0].at(-1), /setup failed/)
})

test('malformed report fields and crafted URLs cannot reach Markdown or a shell', () => {
  const payload = '@everyone [x](https://example.invalid)\n\n## x'
  for (const data of [
    null,
    { ...report, affected: payload },
    { ...report, rows: [{ ...report.rows[0], id: payload }] },
    { ...report, rows: [{ ...report.rows[1], head: payload }] },
    { ...report, rows: Array(13).fill(report.rows[0]) },
  ]) {
    const body = comment(data)[0].at(-1)
    assert.doesNotMatch(body, /everyone|invalid|artifacts\//)
    assert.match(body, /failed/)
  }
  for (const base of [payload, ''])
    assert.match(comment(report, { base })[0].at(-1), /^Base unknown vs PR/m)
  assert.match(comment(report, { artifact: payload })[0].at(-1), /upload unavailable/)
})
