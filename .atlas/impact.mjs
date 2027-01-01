import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { parse } from 'yaml'

function matches(path, source) {
  return path === source || path.startsWith(source.replace(/\/$/, '') + '/')
}

export function impact({ modules, journeys, shared, sourceProfiles = {} }, paths) {
  const selected = new Map()
  // Collect every matching client across the diff. A later shared change can broaden a journey.
  function add(journey, profiles = []) {
    if (!selected.has(journey)) selected.set(journey, new Set())
    const targets = selected.get(journey)
    for (const t of journey.targets) {
      if (!profiles.length || profiles.includes(t.profile)) targets.add(t)
    }
  }
  const unmapped = []
  for (const path of paths) {
    const module = /^\.atlas\/modules\/([^/]+)\//.exec(path)?.[1]
    if (module && modules.includes(module)) {
      for (const j of journeys) {
        if (j.module === module && (!path.endsWith('.flow.yaml') || j.targets.some((t) => t.flow === path)))
          add(j)
      }
      continue
    }
    if (path === '.atlas/config.yaml' || path.startsWith('.atlas/fixtures/')) {
      for (const j of journeys) add(j)
      continue
    }
    const profiles = Object.entries(sourceProfiles)
      .filter(([root]) => matches(path, root))
      .flatMap(([, names]) => names)
    const related = shared.some((dir) => matches(path, dir))
      ? journeys
      : journeys.filter((j) => j.sources.some((source) => matches(path, source)))
    for (const j of related) add(j, profiles)
    if (
      !related.length &&
      /^apps\/(web|mobile)\//.test(path) &&
      /\.(?:[jt]sx?|css|json)$/.test(path) &&
      !/\.(?:test|spec)\./.test(path)
    )
      unmapped.push(path)
  }
  return {
    selected: [...selected].flatMap(([j, hits]) => {
      if (hits.size === j.targets.length) return [j]
      return hits.size ? [{ ...j, targets: j.targets.filter((t) => hits.has(t)) }] : []
    }),
    unmapped,
  }
}

// Read the previous index as data. Never load or execute another revision's scripts.
function previousIds(base) {
  function show(path) {
    const result = spawnSync('git', ['show', base + ':.atlas/' + path], { encoding: 'utf8' })
    if (result.status === 0) return result.stdout
  }
  const matrix = show('inventory/matrix.tsv')
  if (matrix)
    return new Set(
      matrix
        .trimEnd()
        .split('\n')
        .slice(1)
        .map((row) => row.split('\t')[1])
        .filter((id) => id !== '—'), // the row that opens each module
    )
  // The original, single-file catalog predates the fixture matrix.
  try {
    const flat = parse(show('config.yaml') ?? '')?.journeys
    if (flat) return new Set(Object.keys(flat))
  } catch {
    // Missing or malformed history must not prevent a PR that repairs it.
  }
}

function changesSince(base, paths, catalog) {
  const files = [...paths]
  const count = (prefix) => files.filter((path) => path.startsWith(prefix)).length
  const lines = [
    'Files changed · ' +
      count('apps/web/') +
      ' web · ' +
      count('apps/mobile/') +
      ' mobile · ' +
      count('.atlas/') +
      ' Atlas · ' +
      files.length +
      ' total',
  ]
  const previous = catalog && previousIds(base)
  if (previous) {
    const current = new Set(catalog.journeys.map((j) => j.id))
    for (const [label, ids] of [
      ['Added', current.difference(previous)],
      ['Removed', previous.difference(current)],
    ]) {
      if (ids.size)
        lines.push(
          label +
            ' ' +
            ids.size +
            ' ' +
            (ids.size === 1 ? 'journey' : 'journeys') +
            ' · ' +
            [...ids].slice(0, 5).join(', ') +
            (ids.size > 5 ? ' …' : ''),
        )
    }
  }
  return lines
}

export function reportImpact(catalog, base, errors = []) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean)
  const committed = process.env.GITHUB_ACTIONS === 'true'
  const pending = committed ? [] : git('ls-files', '--others', '--exclude-standard', '-z')
  const diff = (mode) =>
    git('diff', '--name-only', mode, '-z', base, ...(committed ? ['HEAD'] : []), '--')
  // Count a move once in the PR overview, but review both its old and new owners.
  const paths = new Set([...diff('--no-renames'), ...pending])
  const files = new Set([...diff('--find-renames'), ...pending])
  const { selected, unmapped } = catalog ? impact(catalog, paths) : { selected: [], unmapped: [] }
  const changes = changesSince(base, files, catalog)
  const overview = catalog
    ? catalog.counts.journeys +
      ' journeys · ' +
      catalog.counts.screens +
      ' states · ' +
      catalog.counts.flows +
      ' flows · ' +
      catalog.modules.length +
      ' modules'
    : 'Unable to resolve the catalog'
  const review = selected.map(
    (j) => j.module + ' / ' + j.id + ' (' + j.targets.map((t) => t.profile).join(', ') + ')',
  )
  // Avoid posting YAML excerpts, stack traces or the entire job log.
  const diagnostics = errors.map((e) => e.split('\n')[0].slice(0, 220))
  if (process.env.GITHUB_OUTPUT) {
    const report = {
      overview,
      changes,
      affected: selected.length,
      review: review.slice(0, 12),
      errorCount: errors.length,
      errors: diagnostics.slice(0, 5),
      warningCount: unmapped.length,
      warnings: unmapped.slice(0, 5),
    }
    appendFileSync(process.env.GITHUB_OUTPUT, 'report=' + JSON.stringify(report) + '\n')
  }
  const safe = (value) => value.replace(/[^\w./()[\] ·,…-]/g, '?')
  const lines = [
    '## Atlas journeys for review',
    '',
    overview,
    '',
    ...changes.map((line) => '- ' + safe(line)),
    '',
    'Source matches suggest where to check the UI. They do not prove a visual change or a successful capture.',
    '',
  ]
  if (errors.length)
    lines.push('### Catalog errors', '', ...diagnostics.map((line) => '- ' + safe(line)), '')
  if (selected.length) {
    lines.push('| Module | Journey | Profiles |', '| --- | --- | --- |')
    for (const j of selected)
      lines.push(
        '| ' + j.module + ' | `' + j.id + '` | ' + j.targets.map((t) => t.profile).join(', ') + ' |',
      )
  } else if (catalog) lines.push('No journey directly matched the changed files.')
  if (unmapped.length) {
    lines.push('', 'Check whether these unmapped client files affect a user journey.', '')
    for (const path of unmapped.slice(0, 40))
      lines.push('- `' + path.replace(/[^\w./@()[\] -]/g, '?') + '`')
    if (unmapped.length > 40) lines.push('And ' + (unmapped.length - 40) + ' more.')
  }
  const summary = lines.join('\n') + '\n'
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  else console.log(summary)
}
