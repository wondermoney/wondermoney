// Plan a complete signed-out sweep, or just the affected targets between
// the last successful batch and this checkout. Only emit reviewed IDs.
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { definitions } from '../../.atlas/definitions.mjs'
import { impact } from '../../.atlas/impact.mjs'
import { affectedPackages, installSettings, parseLockfile } from '../lockfile-changes.mjs'
import { nativeJourneys } from './native-ci.mjs'

const platforms = ['ios', 'android']
const buildInputs = new Set([
  'package.json',
  'app.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  '.pnpmfile.cjs',
  '.npmrc',
  '.nvmrc',
  '.github/workflows/native-atlas.yml',
  '.github/workflows/_native-atlas.yml',
  '.github/scripts/build-qa-mobile.sh',
  'scripts/lockfile-changes.mjs',
  '.atlas/definitions.mjs',
  '.atlas/impact.mjs',
])

function tooling(path) {
  return (
    buildInputs.has(path) ||
    path.startsWith('patches/') ||
    path.startsWith('.github/scripts/qa-bundle') ||
    /^\.github\/actions\/(setup-atlas|setup-workspace|build-libs)\//.test(path) ||
    /^scripts\/qa\/(?!visual\/|build-web\.mjs|refresh\.mjs|smoke\.mjs)/.test(path)
  )
}

function relevant(path) {
  return (
    !/\.(?:md|mdx)$|\.(?:spec|test)\.[^/]+$|\/(?:__tests__|__mocks__)\//.test(path) &&
    !/^apps\/mobile\/(?:docs\/|store-screenshots\/|\.vscode\/|\.claude\/|src\/test\/|jest\.|eslint\.)/.test(
      path,
    )
  )
}

export function selectNative(catalog, paths) {
  const selected = { ios: new Set(), android: new Set() }
  const pilot = nativeJourneys.map((id) => catalog.journeys.find((j) => j.id === id))
  for (const profile of platforms) {
    for (const journey of pilot) {
      if (!journey?.targets.some((t) => t.profile === profile && t.fixture === 'anon'))
        throw Error('Review the signed-out native journey configuration')
    }
  }
  const all = { ios: [...nativeJourneys], android: [...nativeJourneys] }
  if (paths === undefined) return all
  for (const path of paths.filter(relevant)) {
    if (tooling(path)) return all
    // The catalog report includes all clients of a journey when any of its
    // flows changes. A web-only flow does not change the app's instructions.
    if (path.endsWith('.flow.yaml')) {
      for (const journey of pilot) {
        for (const { profile, flow } of journey.targets) {
          if (flow === path && platforms.includes(profile)) selected[profile].add(journey.id)
        }
      }
      continue
    }
    const { selected: hits } = impact(catalog, [path])
    const mobile = path.startsWith('apps/mobile/')
    const platform = mobile && /\.(ios|android)\.[jt]sx?$/.exec(path)?.[1]
    // Unknown app inputs (including global startup code, assets and Expo
    // config) need coverage. An unrelated API or web path does not.
    const broad = !hits.length && (mobile || path.startsWith('packages/shared/'))
    for (const profile of platforms) {
      if (platform && profile !== platform) continue
      for (const journey of broad ? pilot : hits) {
        if (journey.targets.some((t) => t.profile === profile)) selected[profile].add(journey.id)
      }
    }
  }
  return Object.fromEntries(
    platforms.map((profile) => [profile, nativeJourneys.filter((id) => selected[profile].has(id))]),
  )
}

export function affectsNativeInstall(before, after) {
  const changes = affectedPackages(parseLockfile(before), parseLockfile(after))
  return (
    changes.some(({ dir }) => ['.', 'apps/mobile', 'packages/shared'].includes(dir)) ||
    installSettings(before, '') !== installSettings(after, '')
  )
}

function changes(base) {
  if (!/^[a-f0-9]{40}$/.test(base)) throw Error('Expected a full base commit')
  const git = (...args) =>
    execFileSync('git', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    })
  git('merge-base', '--is-ancestor', base, 'HEAD')
  // Keep both sides of renames. Only compare committed trees.
  const paths = git('diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--')
    .split('\0')
    .filter(Boolean)
  const lock = 'pnpm-lock.yaml'
  if (
    paths.includes(lock) &&
    !affectsNativeInstall(git('show', base + ':' + lock), git('show', 'HEAD:' + lock))
  )
    return paths.filter((p) => p !== lock)
  return paths
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { base: { type: 'string' } } })
    const paths = values.base === undefined ? undefined : changes(values.base)
    console.log(JSON.stringify(selectNative(definitions(), paths)))
  } catch {
    console.error('Unable to verify the native QA catalog or base revision.')
    process.exitCode = 1
  }
}
