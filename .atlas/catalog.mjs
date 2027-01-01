// Run from the repository root. CI only reads committed definitions and indexes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { relative, sep } from 'node:path'
import { parse } from 'yaml'

import { definitions } from './definitions.mjs'
import { reportImpact } from './impact.mjs'
function read(file) {
  assert(realpathSync(file).startsWith(process.cwd() + sep), 'Source outside repository: ' + file)
  return readFileSync(file, 'utf8')
}
const write = process.argv.includes('--write')
const baseIndex = process.argv.indexOf('--base')
const base = baseIndex === -1 ? undefined : process.argv[baseIndex + 1]
if (baseIndex !== -1 && (!base || base.startsWith('-')))
  throw new Error('Provide a git reference after --base')

let catalog
const errors = []
try {
  catalog = definitions()
  if (process.argv.includes('--summary')) summarize(catalog)
  else check(catalog)
} catch (error) {
  errors.push(error.message)
}
if (base) reportImpact(catalog, base, errors)
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
}

function summarize({ modules, journeys, counts }) {
  const rows = {}
  for (const name of modules) {
    const members = journeys.filter((j) => j.module === name)
    const targets = members.flatMap((j) => j.targets)
    rows[name] = {
      journeys: members.length,
      screens: new Set(members.flatMap((j) => j.screens)).size,
      flows: new Set(targets.map((t) => t.flow)).size,
      targets: targets.length,
    }
  }
  rows['total (' + modules.length + ')'] = counts
  console.table(rows)
}

function check(catalog) {
  const { modules, journeys, counts } = catalog
  if (process.argv.includes('--atlas')) {
    const actual = JSON.parse(execFileSync('atlas', ['catalog', '--json'], { encoding: 'utf8' }))
    assert.deepEqual(
      { modules: actual.modules, journeys: actual.journeys, counts: actual.counts },
      JSON.parse(JSON.stringify({ modules, journeys, counts })),
      'Catalog differs from App Atlas',
    )
  }
  const files = (dir) => readdirSync(dir, { recursive: true }).map((name) => dir + '/' + name)
  const table = (name) =>
    read('.atlas/inventory/' + name + '.tsv')
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((row) => row.split('\t'))

  function checkFiles(label, expected, actual) {
    for (const path of expected)
      if (!actual.has(path)) errors.push(label + ' missing from inventory: ' + path)
    for (const path of actual)
      if (!expected.has(path)) errors.push(label + ' missing from source: ' + path)
  }

  const routes = new Set([
    ...files('apps/web/app').filter((path) => path.endsWith('/page.tsx')),
    ...files('apps/mobile/src/app').filter(
      (path) => path.endsWith('.tsx') && !/(?:\.(?:test|spec)|\/_layout)\.tsx|__.*__/.test(path),
    ),
  ])
  const records = table('routes')
  const paths = new Set(records.map((row) => row[1]))
  if (paths.size !== records.length) errors.push('Duplicate route in .atlas/inventory/routes.tsv')
  checkFiles('Route', routes, paths)
  const byId = new Map(journeys.map((j) => [j.id, j.screens]))
  function checkLinks(related, source) {
    for (const entry of related.split(', ')) {
      if (['shared component', 'resolve at runtime or external'].includes(entry)) continue
      const [id, screen] = entry.replace(/ \(link dispatcher\)$/, '').split(' / ')
      if (!byId.has(id) || (screen && !byId.get(id).includes(screen)))
        errors.push('Unknown journey or screen ' + entry + ' in ' + source)
    }
  }
  for (const [client, source, path, related] of records) {
    const expected = source.startsWith('apps/mobile/') ? 'native' : 'web'
    if (client !== expected || !path) errors.push('Invalid route entry for ' + source)
    checkLinks(related, source)
  }
  for (const [, name, , , related] of table('reference')) checkLinks(related, name)
  checkFiles(
    'Flow',
    new Set(files('.atlas/modules').filter((path) => path.endsWith('.flow.yaml'))),
    new Set(journeys.flatMap((j) => j.targets.map((t) => t.flow))),
  )
  for (const [source, destination, related] of table('navigation')) {
    checkLinks(related, source)
    if (!existsSync(source) || !read(source).includes(destination))
      errors.push('Review navigation from ' + source + ' to ' + destination)
  }
  for (const [source, , symbols, related] of table('surfaces')) {
    checkLinks(related, source)
    if (!existsSync(source) || symbols.split(', ').some((symbol) => !read(source).includes(symbol)))
      errors.push('Review UI candidates in ' + source + ' (' + symbols + ')')
  }
  for (const [source] of table('smoke'))
    if (!existsSync(source)) errors.push('Missing smoke test ' + source)
  for (const j of journeys) {
    for (const path of j.sources)
      if (!existsSync(path)) errors.push('Missing source for ' + j.id + ': ' + path)
  }

  // The sample data follows the calendar. A month written into a flow stops working when it ends.
  for (const path of files('.atlas/modules').filter((path) => path.endsWith('.flow.yaml'))) {
    const year = JSON.stringify(parse(read(path)).steps).match(/"[^"]*\b20[2-9]\d\b[^"]*"/)
    if (year) errors.push('Fixed date ' + year[0] + ' in ' + path + '. Open the current month by a tap instead.')
  }

  const link = (label, file) => '[' + label + '](' + relative('.atlas', file) + ')'
  const code = (value) => '`' + value + '`'
  // Branches that change different modules must merge cleanly into current files. Write no counts,
  // and keep a line that never changes between the entries of two modules.
  const index = [
    '# WonderMoney screen and journey catalog',
    '',
    '<!-- Generated by node .atlas/catalog.mjs --write from the module definitions. -->',
    '',
    'Each module lists its configured journeys. A screen can appear in more than one journey. For the number of journeys, screen states and flows, run `node .atlas/catalog.mjs --summary`.',
    '',
    'The catalog describes the definitions in Git. For capture evidence, use the local Trazo and OpenPencil tools described in [Setup](SETUP.md).',
    '',
    'Browse the [route map](inventory/routes.tsv), [navigation destinations](inventory/navigation.tsv), [UI candidates](inventory/surfaces.tsv), [screenshot checklist](inventory/reference.tsv), [smoke tests](inventory/smoke.tsv) or [fixture matrix](inventory/matrix.tsv).',
    '',
    '| Module | Configuration |',
    '| --- | --- |',
  ]
  const matrix = [
    ['module', 'journey', 'profile', 'fixture', 'starting state', 'flow', 'states in order'],
  ]
  const sections = []
  const platform = { desktop: 'Desktop', phone: 'Phone web', ios: 'iOS', android: 'Android' }
  for (const name of modules) {
    const members = journeys.filter((j) => j.module === name)
    const title = name[0].toUpperCase() + name.slice(1)
    const dir = '.atlas/modules/' + name + '/'
    index.push(
      '| [' +
        title +
        '](#' +
        name +
        ') | ' +
        link('Journeys', dir + 'journeys.yaml') +
        ' · ' +
        link('Parity', dir + 'parity.yaml') +
        ' |',
    )
    matrix.push([name, ...Array(6).fill('—')])
    sections.push(
      '',
      '## ' + title,
      '',
      '| Journey | Screen states in order | Trazo flows |',
      '| --- | --- | --- |',
    )
    for (const j of members) {
      const groups = new Map()
      for (const { profile, flow, fixture } of j.targets) {
        if (!groups.has(flow)) groups.set(flow, [])
        groups.get(flow).push(platform[profile] ?? profile)
        matrix.push([name, j.id, profile, fixture, j.precondition ?? '', flow, j.screens.join(', ')])
      }
      const links = [...groups].map(([file, profiles]) => link(profiles.join(' + '), file))
      sections.push(
        '| ' +
          code(j.id) +
          '<br>' +
          j.title.replaceAll('|', '\\|') +
          ' | ' +
          j.screens.map(code).join(' → ') +
          ' | ' +
          links.join(' · ') +
          ' |',
      )
    }
  }
  function output(path, lines) {
    const text = lines.join('\n') + '\n'
    if (write) writeFileSync(path, text)
    else if (!existsSync(path) || read(path) !== text)
      errors.push('Stale ' + path + '. Run node .atlas/catalog.mjs --write.')
  }
  output('.atlas/COVERAGE.md', [...index, ...sections])
  output(
    '.atlas/inventory/matrix.tsv',
    matrix.map((row) => row.join('\t')),
  )
  if (!errors.length) console.log({ modules: modules.length, routes: routes.size, ...counts })
}
