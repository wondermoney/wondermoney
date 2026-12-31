// The build starts from a git archive of HEAD. Hash the corresponding blob IDs,
// paths and modes so equivalent checkouts can reuse the same compiled app.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const inputs = [
  'apps/mobile',
  'packages/shared',
  'package.json',
  'app.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  '.pnpmfile.cjs',
  '.npmrc',
  '.nvmrc',
  'patches',
  '.github/scripts',
  'scripts/qa/native-key.mjs',
]

function nativeInput(path) {
  if (path.startsWith('.github/scripts/'))
    return path === '.github/scripts/build-qa-mobile.sh' || path.startsWith('.github/scripts/qa-bundle')
  if (
    path.endsWith('.md') ||
    path.startsWith('packages/shared/tests/') ||
    /^apps\/mobile\/(docs|store-screenshots|\.claude|\.vscode)\//.test(path)
  )
    return false

  // Metro bundles translated UI text as JS. The sibling native/ permission
  // prompts and OAuth clients are read by app.config.ts and must invalidate.
  if (/^apps\/mobile\/src\/lib\/i18n\/resources\/[a-z]{2}(-[A-Z]{2})?\.json$/.test(path)) return false
  // Keep assets (even unused ones), native codegen specs, Expo config and plugins.
  if (/^(apps\/mobile\/src|packages\/shared\/(lib|src))\//.test(path) && /\.[cm]?[jt]sx?$/.test(path))
    return /\/Native[A-Z]|NativeComponent\.[jt]sx?$/.test(path)
  return path !== 'packages/shared/index.ts'
}

function tool(bin, ...flags) {
  // Xcode may initialize its SDK index on the first query after installing a runtime.
  const version = execFileSync(bin, flags, { encoding: 'utf8', timeout: 120000 }).trim()
  if (!version) throw Error('Missing version for ' + bin)
  return version
}

function nativeKey(platform) {
  // The workflow versions the cache separately for pinned SDK/NDK changes.
  // Hash installed tools here so changes in a hosted runner image are covered.
  const compiler =
    platform === 'ios'
      ? [
          tool('xcodebuild', '-version'),
          tool('xcrun', '--sdk', 'iphonesimulator', '--show-sdk-build-version'),
          tool('pod', '--version'),
        ]
      : [tool('java', '--version')]
  const hash = createHash('sha256')
  hash.update(JSON.stringify([platform, process.platform, process.arch, process.version, compiler]))
  const tree = execFileSync('git', ['ls-tree', '-rz', '--full-tree', 'HEAD', '--', ...inputs], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
  for (const entry of tree.split('\0')) {
    if (!entry || !nativeInput(entry.slice(entry.indexOf('\t') + 1))) continue
    hash.update('\0').update(entry)
  }
  return hash.digest('hex')
}

const [platform, ...extra] = process.argv.slice(2)
if (!['ios', 'android'].includes(platform) || extra.length)
  throw Error('Usage: node scripts/qa/native-key.mjs ios|android')
console.log(nativeKey(platform))
