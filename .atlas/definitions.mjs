// The public repository can check its catalog without an App Atlas installation.
// Keep the profile → platform → journey resolution order aligned with atlas catalog.
import { readFileSync, readdirSync } from 'node:fs'
import { parse } from 'yaml'

function expect(ok, message) {
  if (!ok) throw new Error(message)
}
const list = (value) => Array.isArray(value) && value.length > 0
const slug = (id) => typeof id === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)
function load(file) {
  try {
    return parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(file + ' — ' + error.message)
  }
}

export function definitions() {
  const { modules, profiles, shared, sourceProfiles = {} } = load('.atlas/config.yaml')
  const names = Object.keys(profiles)
  expect(
    sourceProfiles && typeof sourceProfiles === 'object' && !Array.isArray(sourceProfiles),
    'Invalid source profiles',
  )
  for (const [path, clients] of Object.entries(sourceProfiles)) {
    expect(
      !path.includes('\\') &&
        path === path.trim() &&
        path.split('/').every((part) => part && part !== '.' && part !== '..') &&
        list(clients) &&
        new Set(clients).size === clients.length &&
        clients.every((name) => names.includes(name)),
      'Invalid source profiles for ' + path,
    )
  }
  expect(
    Array.isArray(shared) && shared.every((s) => typeof s === 'string' && s.length),
    'Invalid shared sources',
  )
  expect(
    list(modules) && modules.every(slug) && new Set(modules).size === modules.length,
    'Invalid or duplicate module',
  )
  expect(
    names.length &&
      names.every((id) => slug(id) && ['web', 'ios', 'android'].includes(profiles[id].platform)),
    'Invalid profile',
  )
  for (const entry of readdirSync('.atlas/modules', { recursive: true, withFileTypes: true })) {
    expect(!entry.isSymbolicLink(), 'Unexpected link under modules: ' + entry.name)
    if (entry.parentPath === '.atlas/modules' && entry.isDirectory())
      expect(modules.includes(entry.name), 'Unregistered module ' + entry.name)
  }

  const journeys = []
  const ids = new Set()
  const states = new Set()
  const flows = new Map()
  for (const module of modules) {
    const dir = '.atlas/modules/' + module
    const entries = load(dir + '/journeys.yaml')
    const parity = load(dir + '/parity.yaml')
    const local = new Set()
    expect(Object.keys(entries).length, 'Empty module ' + module)
    for (const [id, j] of Object.entries(entries)) {
      expect(slug(id) && !ids.has(id), 'Invalid or duplicate journey ' + id)
      ids.add(id)
      expect(
        j.title &&
          list(j.sources) &&
          j.sources.every(
            (s) =>
              typeof s === 'string' && s.length && !s.startsWith('/') && !s.split('/').includes('..'),
          ),
        'Missing title or invalid sources for ' + id,
      )
      expect(
        list(j.screens) && j.screens.every(slug) && new Set(j.screens).size === j.screens.length,
        'Invalid or repeated state in ' + id,
      )
      const supported = j.profiles ?? names
      expect(
        list(supported) &&
          new Set(supported).size === supported.length &&
          supported.every((k) => names.includes(k)),
        'Invalid profiles for ' + id,
      )
      const selected = names.filter((name) => supported.includes(name))
      for (const key of Object.keys(j.flows ?? {}))
        expect(
          selected.some((p) => key === p || key === profiles[p].platform),
          'Unused flow override ' + key + ' in ' + id,
        )
      if (typeof j.fixture !== 'string')
        expect(
          Object.keys(j.fixture ?? {}).length === selected.length,
          'Missing or unexpected fixture in ' + id,
        )
      for (const screen of j.screens) {
        expect(!states.has(screen) || local.has(screen), 'State belongs to multiple modules: ' + screen)
        states.add(screen)
        local.add(screen)
        const checks = parity[screen]?.checks
        expect(list(checks), 'Missing parity checks for ' + id + ' / ' + screen)
        for (const c of checks) {
          expect(
            c.label && list(c.any) && c.any.every((value) => typeof value === 'string' && value.trim()),
            'Invalid parity check in ' + screen,
          )
          if (c.profiles)
            expect(
              list(c.profiles) && c.profiles.every((k) => names.includes(k)),
              'Unknown parity profile in ' + screen,
            )
        }
      }
      const targets = selected.map((profile) => {
        const platform = profiles[profile].platform
        const fixture = typeof j.fixture === 'string' ? j.fixture : j.fixture[profile]
        expect(slug(fixture), 'Missing fixture for ' + id + ' / ' + profile)
        const name = j.flows?.[profile] ?? j.flows?.[platform] ?? id
        expect(slug(name), 'Invalid flow name in ' + id)
        const flow = dir + '/flows/' + name + '.flow.yaml'
        if (!flows.has(name)) {
          const doc = load(flow)
          expect(
            doc?.name === name && doc.title && list(doc.steps),
            'Invalid name, title or steps in ' + flow,
          )
          for (const step of doc.steps) {
            if (step.only !== undefined)
              expect(
                list(step.only) && step.only.every((p) => ['web', 'ios', 'android'].includes(p)),
                'Invalid platform filter in ' + flow,
              )
            if (step.screen !== undefined) expect(slug(step.screen), 'Invalid screen ID in ' + flow)
          }
          flows.set(name, { id, steps: doc.steps })
        }
        const definition = flows.get(name)
        expect(definition.id === id, 'Duplicate flow ' + name + ' for ' + definition.id + ' and ' + id)
        const steps = definition.steps.filter((s) => !s.only || s.only.includes(platform))
        const screens = steps.map((s) => s.screen).filter(Boolean)
        expect(
          screens.join() === j.screens.join(),
          'Unexpected screen order in ' +
            flow +
            ' for ' +
            profile +
            ' (expected ' +
            j.screens.join(', ') +
            ')',
        )
        return { profile, flow, fixture }
      })
      journeys.push({
        module,
        id,
        title: j.title,
        screens: j.screens,
        sources: j.sources,
        precondition: j.precondition,
        targets,
      })
    }
    for (const key of Object.keys(parity))
      expect(local.has(key), 'Orphan parity rule ' + key + ' in ' + module)
  }
  return {
    modules,
    shared,
    sourceProfiles,
    journeys,
    counts: {
      journeys: journeys.length,
      screens: states.size,
      flows: flows.size,
      targets: journeys.flatMap((j) => j.targets).length,
    },
  }
}
