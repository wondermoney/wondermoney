import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

function matches(path, source) {
  return path === source || path.startsWith(source.replace(/\/$/, '') + '/')
}

export function impact({ modules, journeys, shared }, paths) {
  const selected = new Set()
  const unmapped = []
  for (const path of paths) {
    const module = /^\.atlas\/modules\/([^/]+)\//.exec(path)?.[1]
    if (module && modules.includes(module)) {
      for (const j of journeys) {
        if (
          j.module === module &&
          (!path.endsWith('.flow.yaml') || j.targets.some((t) => t.flow === path))
        )
          selected.add(j)
      }
      continue
    }
    if (
      path === '.atlas/config.yaml' ||
      path.startsWith('.atlas/fixtures/') ||
      shared.some((dir) => matches(path, dir))
    ) {
      for (const j of journeys) selected.add(j)
      continue
    }
    const related = journeys.filter((j) => j.sources.some((source) => matches(path, source)))
    for (const j of related) selected.add(j)
    if (
      !related.length &&
      /^apps\/(web|mobile)\//.test(path) &&
      /\.(?:[jt]sx?|css|json)$/.test(path) &&
      !/\.(?:test|spec)\./.test(path)
    )
      unmapped.push(path)
  }
  return { selected: [...selected], unmapped }
}

export function reportImpact(catalog, base) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean)
  const paths = new Set([
    ...git('diff', '--name-only', '--no-renames', '-z', base, '--'),
    ...git('ls-files', '--others', '--exclude-standard', '-z'),
  ])
  const { selected, unmapped } = impact(catalog, paths)
  const lines = [
    '## Atlas journeys for review',
    '',
    'Source matches suggest where to check the UI. They do not prove a visual change or a successful capture.',
    '',
  ]
  if (selected.length) {
    lines.push('| Module | Journey | Profiles |', '| --- | --- | --- |')
    for (const j of selected)
      lines.push(
        '| ' + j.module + ' | `' + j.id + '` | ' + j.targets.map((t) => t.profile).join(', ') + ' |',
      )
  } else lines.push('No journey directly matched the changed files.')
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
