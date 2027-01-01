import '../scripts/qa/clear-git-env.mjs'

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { parse } from 'yaml'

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
  const output = join(cwd, 'output')
  function report() {
    return JSON.parse(readFileSync(output, 'utf8').trimEnd().split('\n').at(-1).slice('report='.length))
  }
  function run(...args) {
    return spawnSync(process.execPath, [script, ...args], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_ACTIONS: 'false',
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_OUTPUT: output,
      },
    })
  }
  const generated = run('--write')
  assert.equal(generated.status, 0, generated.stderr)
  function snapshot() {
    const git = (...args) => execFileSync('git', args, { cwd })
    git('init', '--quiet')
    git('add', '.')
    return git('write-tree').toString().trim()
  }
  return { cwd, put, run, summary, snapshot, report }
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

// Each branch regenerates its own copy, so a clean merge is only useful when the result is current.
// `start` puts the journey before the module's existing ones and `end` after them, which places the
// two changes as close together in the generated files as the order of the modules allows.
for (const [name, first, second] of [
  ['modules next to each other', ['orders', 'end'], ['payments', 'start']],
  ['modules far apart', ['orders', 'start'], ['stores', 'end']],
  ['separate places in one module', ['payments', 'start'], ['payments', 'end']],
]) {
  test('journeys added on two branches merge into a current catalog: ' + name, (t) => {
    const { cwd, put, run } = fixture(t)
    const git = (...args) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
      })
    const define = (module, ids) => {
      const dir = '.atlas/modules/' + module
      const lines = (line) => ids.map(line).join('\n') + '\n'
      put(
        dir + '/journeys.yaml',
        lines(
          (id) =>
            id + ': { title: Use ' + id + ', fixture: buyer, screens: [' + id + '], sources: [src] }',
        ),
      )
      put(
        dir + '/parity.yaml',
        lines((id) => id + ': {checks: [{label: Name, any: [' + id + ']}]}'),
      )
      for (const id of ids)
        put(
          dir + '/flows/' + id + '.flow.yaml',
          'name: ' + id + '\ntitle: Use ' + id + '\nsteps: [{on: app, screen: ' + id + '}]\n',
        )
    }
    const commit = (message) => {
      const generated = run('--write')
      assert.equal(generated.status, 0, generated.stderr)
      git('add', '.')
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', message)
    }
    const modules = ['orders', 'payments', 'returns', 'stores']
    const existing = (module) => [module + '-list', module + '-detail']
    put('src/index.ts', '')
    put(
      '.atlas/config.yaml',
      'profiles: { desktop: { platform: web }, ios: { platform: ios } }\nmodules: [' +
        modules.join(', ') +
        ']\nshared: [src/ui]\n',
    )
    rmSync(join(cwd, moduleDir), { recursive: true })
    for (const module of modules) define(module, existing(module))
    put(
      '.atlas/inventory/routes.tsv',
      'client\tsource\troute\tjourney\treference\tsmoke\nweb\t' +
        route +
        '\t/orders\torders-list\t—\t—\n',
    )
    git('init', '-q', '-b', 'main')
    commit('Existing journeys')

    for (const [branch, [module, place]] of Object.entries({ first, second })) {
      git('checkout', '-q', '-b', branch, 'main')
      const ids = existing(module)
      define(module, place === 'start' ? ['added-' + branch, ...ids] : [...ids, 'added-' + branch])
      commit('Add a journey to ' + module)
    }
    // Fails on a conflict.
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'merge', '-q', '--no-edit', 'first')

    const merged = run()
    assert.equal(merged.status, 0, merged.stderr)
    assert.match(merged.stdout, /journeys: 10/)
    git('diff', '--exit-code', 'HEAD')
    const matrix = readFileSync(join(cwd, '.atlas/inventory/matrix.tsv'), 'utf8')
    assert.match(matrix, /added-first/)
    assert.match(matrix, /added-second/)
  })
}

test('the summary prints the totals for each module, even when the generated files are stale', (t) => {
  const { put, run } = fixture(t)
  put('.atlas/COVERAGE.md', 'old catalog')
  const result = run('--summary')
  assert.equal(result.status, 0, result.stderr)
  const cells = (label) =>
    result.stdout
      .split('\n')
      .map((line) => line.split('│').map((cell) => cell.trim()))
      .find((line) => line[1] === label)
      ?.slice(2, -1)
  assert.deepEqual(cells('(index)'), ['journeys', 'screens', 'flows', 'targets'])
  assert.deepEqual(cells('orders'), ['1', '2', '1', '2'])
  assert.deepEqual(cells('total (1)'), ['1', '2', '1', '2'])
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

test('client roots limit shared and journey-specific matches without dropping shared dependencies', () => {
  const targets = ['desktop', 'phone', 'ios', 'android'].map((profile) => ({
    profile,
  }))
  const orders = {
    module: 'orders',
    id: 'list',
    sources: ['apps/web/orders', 'apps/mobile/orders', 'packages/shared/orders'],
    targets,
  }
  const pay = {
    module: 'orders',
    id: 'pay',
    sources: ['apps/mobile/pay'],
    targets: targets.slice(2),
  }
  const data = {
    modules: ['orders'],
    journeys: [orders, pay],
    shared: ['apps/web/ui', 'apps/mobile/ui', 'packages/shared/ui'],
    sourceProfiles: {
      'apps/web': ['desktop', 'phone'],
      'apps/mobile': ['ios', 'android'],
    },
  }
  const affected = (...paths) =>
    impact(data, paths).selected.map((j) => [j.id, ...j.targets.map((t) => t.profile)])
  const full = ['list', 'desktop', 'phone', 'ios', 'android']
  assert.deepEqual(affected('apps/web/ui/button.tsx'), [['list', 'desktop', 'phone']])
  assert.deepEqual(affected('apps/mobile/ui/button.tsx'), [
    ['list', 'ios', 'android'],
    ['pay', 'ios', 'android'],
  ])
  assert.deepEqual(affected('apps/web/orders/a.ts'), [['list', 'desktop', 'phone']])
  assert.deepEqual(affected('apps/mobile/orders/a.ts'), [['list', 'ios', 'android']])
  assert.deepEqual(affected('apps/mobile/orders/a.ts', 'apps/web/orders/b.ts'), [full])
  assert.deepEqual(affected('packages/shared/orders/index.ts'), [full])
  assert.deepEqual(affected('apps/web/orders/page.tsx', 'packages/shared/ui/button.tsx'), [
    full,
    ['pay', 'ios', 'android'],
  ])
  assert.deepEqual(affected('.atlas/config.yaml'), [full, ['pay', 'ios', 'android']])
  assert.deepEqual(impact(data, ['apps/web/unmapped.tsx']).unmapped, ['apps/web/unmapped.tsx'])
})

for (const step of [
  'open: /budgets/2/2026/12',
  'open: "/budgets/2/income?year=2026&month=12"',
  'do: [{tap: "Month, December 2026"}]',
])
  test('a flow with a fixed month fails the catalog gate: ' + step, (t) => {
    const { put, run } = fixture(t)
    const flowWith = (first) =>
      put(flow, `# Since 2026.\nname: orders\ntitle: Orders\nsteps: [{on: app, ${first}, screen: list}, {on: app, screen: detail}]`)
    flowWith('open: /budgets')
    run('--write')
    assert.equal(run().status, 0)
    flowWith(step)
    const result = run()
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Fixed date .*2026.* in \.atlas\/modules\/orders\/flows\/orders\.flow\.yaml/)
  })

test('invalid client profiles fail the catalog gate', (t) => {
  const { put, run } = fixture(t)
  put(
    '.atlas/config.yaml',
    `profiles: { desktop: { platform: web }, ios: { platform: ios } }
modules: [orders]
shared: [src/ui]
sourceProfiles: { apps/web: [desktpo] }`,
  )
  const result = run()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Invalid source profiles/)
})

test('the CI summary lists matched journeys, profiles and unmapped client files without failing', (t) => {
  const { put, run, summary, snapshot, report } = fixture(t)
  const base = snapshot()
  put(route, 'export default function NewOrders() {}')
  put('apps/web/components/other.tsx', '')
  const result = run('--base', base)
  assert.equal(result.status, 0, result.stderr)
  const text = readFileSync(summary, 'utf8')
  assert.match(text, /orders.*desktop, ios/)
  assert.match(text, /components\/other.tsx/)
  assert.deepEqual(report().warnings, ['apps/web/components/other.tsx'])
  assert.deepEqual(report().review, ['orders / orders (desktop, ios)'])
  assert.equal(report().errorCount, 0)
})

test('a renamed file counts once and still selects the old source mapping', (t) => {
  const { cwd, put, run, snapshot, report } = fixture(t)
  put('apps/web/app/orders/link.tsx', 'export const path = "/orders"')
  const base = snapshot()
  execFileSync('git', ['mv', 'apps/web/app/orders/link.tsx', 'apps/web/link.tsx'], { cwd })
  const result = run('--base', base)
  assert.equal(result.status, 0, result.stderr)
  assert.match(report().changes[0], /1 web .* 1 total/)
  assert.equal(report().changes.length, 1) // no journey added or removed
  assert.equal(report().affected, 1)
  assert.deepEqual(report().warnings, ['apps/web/link.tsx'])
})

test('a PR gets error details even when its catalog cannot be loaded', (t) => {
  const { put, run, snapshot, report } = fixture(t)
  const base = snapshot()
  put(moduleDir + '/journeys.yaml', journey.replace('fixture:', 'profiles: [unknown], fixture:'))
  assert.notEqual(run('--base', base).status, 0)
  assert.deepEqual(report().errors, ['Invalid profiles for orders'])
  assert.equal(report().affected, 0)
})

test('the PR overview compares journey IDs and identifies stale outputs', (t) => {
  const { put, run, snapshot, report } = fixture(t)
  put('.atlas/inventory/matrix.tsv', 'module\tjourney\norders\told-order\n')
  const base = snapshot()
  assert.notEqual(run('--base', base).status, 0)
  const data = report()
  assert.match(data.errors[0], /Stale .*matrix.tsv/)
  assert.match(data.changes.join(' '), /Added 1 journey · orders.*Removed 1 journey · old-order/)
})

test('the isolated PR writer creates once, edits its own comment and ignores stale runs', () => {
  const workflow = parse(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  const writer = workflow.jobs['journey-comment']
  assert.deepEqual(writer.permissions, { 'pull-requests': 'write' })
  assert.equal(writer.steps.length, 1)
  const posts = []
  let head = 'abcd1234'
  function execFileSync(program, [command, path, ...args]) {
    assert.equal(program, 'gh')
    assert.equal(command, 'api')
    if (args.includes('--paginate')) {
      assert.match(args.at(-1), /github-actions\[bot\]/)
      assert.match(args.at(-1), /wondermoney-atlas-review/)
      return posts.length ? '123' : ''
    }
    if (path.endsWith('/pulls/7')) return head
    posts.push({ path, method: args[1], body: args[3] })
    return ''
  }
  const env = {
    PR: '7',
    HEAD_SHA: head,
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_REPOSITORY: 'example/shop',
    GITHUB_RUN_ID: '42',
    RESULT: 'success',
    REPORT: JSON.stringify({
      overview: '2 journeys',
      changes: ['1 file'],
      warningCount: 1,
      warnings: ['@person <tag>'],
    }),
  }
  const publish = () =>
    runInNewContext(writer.steps[0].run, {
      require(name) {
        assert.equal(name, 'node:child_process')
        return { execFileSync }
      },
      process: {
        env,
        exit(code) {
          assert.equal(code, 0)
          throw Error('skip write')
        },
      },
    })
  publish()
  assert.equal(posts[0].method, 'POST')
  assert.match(posts[0].body, /Passed with warnings/)
  assert.doesNotMatch(posts[0].body, /@person|<tag>/)
  env.RESULT = 'failure'
  env.REPORT = JSON.stringify({
    overview: 'Invalid',
    changes: [],
    errorCount: 1,
    errors: ['Missing parity'],
  })
  publish()
  assert.equal(posts[1].method, 'PATCH')
  assert.equal(posts[1].path, 'repos/example/shop/issues/comments/123')
  assert.match(posts[1].body, /Missing parity/)
  head = 'new-head'
  assert.throws(publish, /skip write/)
  assert.equal(posts.length, 2)
})
