import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { impact } from './impact.mjs'

const script = fileURLToPath(new URL('catalog.mjs', import.meta.url))
const moduleDir = '.atlas/modules/orders'
const flow = moduleDir + '/flows/orders.flow.yaml'
const route = 'apps/web/app/orders/page.tsx'
const journey =
  'orders: { title: Orders, fixture: buyer, screens: [list, detail], sources: [apps/web/app/orders] }'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'atlas-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  function put(path, content) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), content)
  }
  put(
    '.atlas/config.yaml',
    `profiles: { desktop: { platform: web }, ios: { platform: ios } }
modules: [orders]
shared: [src/ui]`,
  )
  put(moduleDir + '/journeys.yaml', journey)
  put(
    moduleDir + '/parity.yaml',
    ['list', 'detail'].map((id) => id + ': {checks: [{label: Order, any: [Order]}]}').join('\n'),
  )
  put(flow, 'name: orders\ntitle: Orders\nsteps: [{on: app, screen: list}, {on: app, screen: detail}]')
  put(route, 'export default function Orders() {}')
  mkdirSync(join(cwd, 'apps/mobile/src/app'), { recursive: true })
  put(
    '.atlas/inventory/routes.tsv',
    'client\tsource\troute\tjourney\treference\tsmoke\nweb\t' +
      route +
      '\t/orders\torders / list\t—\t—\n',
  )
  for (const name of ['navigation', 'surfaces', 'smoke', 'reference'])
    put('.atlas/inventory/' + name + '.tsv', 'header\n')
  const summary = join(cwd, 'summary.md')
  function run(...args) {
    return spawnSync(process.execPath, [script, ...args], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
    })
  }
  const generated = run('--write')
  assert.equal(generated.status, 0, generated.stderr)
  return { cwd, put, run, summary }
}

test('the generated catalog and fixture matrix must both be current', (t) => {
  const { put, run } = fixture(t)
  const clean = run()
  assert.equal(clean.status, 0, clean.stderr)
  put('.atlas/COVERAGE.md', 'old catalog')
  put('.atlas/inventory/matrix.tsv', 'old fixtures')
  const stale = run()
  assert.notEqual(stale.status, 0)
  assert.match(stale.stderr, /Stale .atlas\/COVERAGE.md/)
  assert.match(stale.stderr, /Stale .atlas\/inventory\/matrix.tsv/)
})

for (const [file, change, error] of [
  [
    flow,
    'name: orders\ntitle: Orders\nsteps: [{screen: detail}, {screen: list}]',
    /Unexpected screen order/,
  ],
  [
    moduleDir + '/parity.yaml',
    'list: {checks: [{label: Order, any: [Order]}]}',
    /Missing parity checks/,
  ],
  [moduleDir + '/journeys.yaml', journey.replace('buyer', '{ desktop: buyer }'), /fixture/],
  [
    moduleDir + '/journeys.yaml',
    journey.replace('fixture:', 'profiles: [unknown], fixture:'),
    /Invalid profiles/,
  ],
  [moduleDir + '/flows/unused.flow.yaml', 'name: unused', /Flow missing from inventory/],
  [
    'apps/mobile/src/app/index.tsx',
    'export default function Index() {}',
    /Route missing from inventory/,
  ],
  [
    '.atlas/inventory/reference.tsv',
    'header\n01\torder\tweb\tapp\tmissing',
    /Unknown journey or screen missing/,
  ],
]) {
  test('rejects ' + error.source, (t) => {
    const { put, run } = fixture(t)
    put(file, change)
    const result = run()
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, error)
  })
}

test('impact follows path boundaries, shared components and individual flows', () => {
  const orders = { module: 'orders', sources: ['apps/web/app/orders'], targets: [{ flow }] }
  const checkout = { module: 'orders', sources: ['apps/web/cart'], targets: [] }
  const data = { modules: ['orders'], shared: ['src/ui'], journeys: [orders, checkout] }
  assert.deepEqual(impact(data, [flow, route, 'apps/web/app/orders2/file.tsx']), {
    selected: [orders],
    unmapped: ['apps/web/app/orders2/file.tsx'],
  })
  assert.deepEqual(impact(data, ['src/ui/table.tsx']).selected, [orders, checkout])
  assert.deepEqual(impact(data, [moduleDir + '/journeys.yaml']).selected, [orders, checkout])
})

test('the CI summary lists matched journeys, profiles and unmapped client files without failing', (t) => {
  const { cwd, put, run, summary } = fixture(t)
  const git = (...args) => execFileSync('git', args, { cwd })
  git('init', '--quiet')
  git('add', '.')
  const base = git('write-tree').toString().trim()
  put(route, 'export default function NewOrders() {}')
  put('apps/web/components/other.tsx', '')
  const result = run('--base', base)
  assert.equal(result.status, 0, result.stderr)
  const text = readFileSync(summary, 'utf8')
  assert.match(text, /orders.*desktop, ios/)
  assert.match(text, /components\/other.tsx/)
})
