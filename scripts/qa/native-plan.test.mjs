import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { definitions } from '../../.atlas/definitions.mjs'
import { affectsNativeInstall, selectNative } from './native-plan.mjs'

const catalog = definitions()
const both = (...ids) => ({ ios: ids, android: ids })
const full = both('sign-in', 'sign-up', 'native-recovery')
const scoped = (...paths) => selectNative(catalog, paths)

test('only signed-out journeys selected by the native source mapping are eligible', () => {
  assert.deepEqual(scoped('apps/mobile/src/app/sign-in.tsx'), both('sign-in'))
  assert.deepEqual(scoped('apps/mobile/src/app/forgot-password.tsx'), both('native-recovery'))
  assert.deepEqual(scoped('apps/mobile/src/features/intro/Welcome.tsx'), both('sign-up'))
  assert.deepEqual(scoped('apps/mobile/src/app/welcome.tsx'), full)
  assert.deepEqual(scoped('apps/mobile/src/features/intro/intro-screen.tsx'), full)
  assert.deepEqual(scoped('apps/mobile/src/app/+native-intent.tsx'), full)
  assert.deepEqual(scoped('packages/shared/lib/onboarding-goals/index.ts'), both('sign-up'))
  assert.deepEqual(scoped('apps/mobile/src/features/auth/Label.tsx'), full)
  assert.deepEqual(scoped('apps/mobile/src/features/budgets/budget-edit-screen.tsx'), both())
  assert.deepEqual(scoped('apps/mobile/src/components/ui/Button.tsx'), full)
})

test('batch scope unions matching targets without unrelated API, web, docs or test changes', () => {
  const noise = [
    'apps/api/src/controller/user.ts',
    'apps/api/src/unrelated.ts',
    'apps/web/components/auth/Login.tsx',
    'apps/web/components/ui/Button.tsx',
    'apps/mobile/src/features/auth/Label.test.tsx',
    'apps/mobile/src/app/sign-in.spec.tsx',
    'apps/mobile/DESIGN.md',
    'apps/mobile/store-screenshots/en.json',
    'scripts/qa/visual/plan.mjs',
    '.atlas/COVERAGE.md',
    '.atlas/inventory/matrix.tsv',
  ]
  assert.deepEqual(scoped(...noise), both())
  assert.deepEqual(scoped(...noise, 'apps/mobile/src/app/sign-in.tsx'), both('sign-in'))
  assert.deepEqual(
    scoped(...noise, 'apps/mobile/src/app/sign-up.tsx', 'apps/mobile/src/app/sign-in.tsx'),
    both('sign-in', 'sign-up'),
  )
  assert.deepEqual(scoped('apps/mobile/src/features/intro/Welcome.android.tsx'), {
    ios: [],
    android: ['sign-up'],
  })
  assert.deepEqual(scoped('apps/mobile/src/components/ui/Button.ios.tsx'), {
    ios: full.ios,
    android: [],
  })
})

test('a change to a single native flow stays scoped to that journey', () => {
  const flows = '.atlas/modules/authentication/flows/'
  assert.deepEqual(scoped(flows + 'sign-up.flow.yaml'), both('sign-up'))
  assert.deepEqual(scoped(flows + 'sign-up-web.flow.yaml', flows + 'auth-recovery.flow.yaml'), both())
})

test('tooling, global app inputs and unmapped mobile code keep full coverage', () => {
  for (const path of [
    'apps/mobile/app.config.ts',
    'apps/mobile/assets/icon.png',
    'apps/mobile/src/new-global.tsx',
    'packages/shared/package.json',
    'app.json',
    '.npmrc',
    'patches/shared-runtime.patch',
    '.github/workflows/native-atlas.yml',
    '.github/workflows/_native-atlas.yml',
    '.github/scripts/build-qa-mobile.sh',
    '.github/actions/setup-atlas/action.yml',
    'scripts/qa/native-ci.mjs',
    '.atlas/config.yaml',
    '.atlas/fixtures/controls.cjs',
    '.atlas/modules/authentication/parity.yaml',
  ])
    assert.deepEqual(scoped(path), full, path)
})

test('a missing or authenticated target blocks planning instead of shrinking the sweep', () => {
  for (const change of [
    (j) => j.targets.splice(0),
    (j) => {
      j.targets.find((t) => t.profile === 'ios').fixture = 'owner'
    },
  ]) {
    const changed = structuredClone(catalog)
    change(changed.journeys.find((j) => j.id === 'sign-in'))
    assert.throws(() => selectNative(changed), /signed-out/)
    assert.throws(() => selectNative(changed, []), /signed-out/)
  }
})

test('lockfile impact follows the mobile dependency graph and installation settings', () => {
  const lock = (mobile, api, settings = {}) =>
    JSON.stringify({
      settings,
      importers: {
        'apps/mobile': { dependencies: { expo: { version: mobile } } },
        'apps/api': { dependencies: { express: { version: api } } },
      },
    })
  const was = lock('58', '1')
  assert.equal(affectsNativeInstall(was, lock('58', '2')), false)
  assert.equal(affectsNativeInstall(was, lock('59', '1')), true)
  assert.equal(affectsNativeInstall(was, lock('58', '1', { autoInstallPeers: false })), true)
})

test('the CLI distinguishes an explicit empty batch from a full sweep and rejects invalid revisions', () => {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const run = (...args) =>
    spawnSync(process.execPath, ['scripts/qa/native-plan.mjs', ...args], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(run().stdout), full)
  assert.deepEqual(JSON.parse(run('--base', head).stdout), both())
  for (const base of ['', 'HEAD', 'not-a-commit', '0'.repeat(40)]) {
    const result = run('--base', base)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr, 'Unable to verify the native QA catalog or base revision.\n')
  }
})
