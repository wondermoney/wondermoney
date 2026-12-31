import './clear-git-env.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const cli = fileURLToPath(new URL('./native-key.mjs', import.meta.url))

function checkout(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'qa-native-key-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const bin = join(cwd, '.git', 'tools')
  const env = { HOME: cwd, PATH: bin + ':' + process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null' }
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' })
  const git = (...args) => run('git', ...args)
  git('init', '-q')
  mkdirSync(bin)
  function tool(name, version) {
    writeFileSync(join(bin, name), '#!/bin/sh\necho ' + version + '\n', { mode: 0o755 })
  }
  for (const name of ['xcodebuild', 'xcrun', 'pod', 'java']) tool(name, '1.0')
  function commit(files) {
    for (const [file, contents] of Object.entries(files)) {
      const path = join(cwd, file)
      mkdirSync(dirname(path), { recursive: true })
      if (contents === null) rmSync(path)
      else writeFileSync(path, contents)
    }
    git('add', '-A')
    git('-c', 'user.name=QA', '-c', 'user.email=qa@example.test', 'commit', '-qm', 'test')
  }
  commit({ 'apps/mobile/package.json': '{}', 'apps/mobile/src/app/sign-in.tsx': 'before' })
  return { commit, tool, key: (...args) => run(process.execPath, cli, ...args) }
}

test('native keys are portable across checkouts and follow the platform toolchain', (t) => {
  const { key, tool } = checkout(t)
  const ios = key('ios')
  const android = key('android')
  assert.match(ios, /^[a-f0-9]{64}\n$/)
  assert.equal(ios, checkout(t).key('ios'))
  assert.notEqual(ios, android)
  tool('xcrun', '2.0')
  assert.notEqual(key('ios'), ios)
  assert.equal(key('android'), android)
  tool('java', '2.0')
  assert.notEqual(key('android'), android)
  assert.throws(() => key('web'))
  assert.throws(() => key('ios', 'android'))
})

test('fresh JS, unrelated clients, docs and workflow schedules can share a native build', (t) => {
  const { key, commit } = checkout(t)
  const before = key('android')
  commit({
    'apps/mobile/src/app/sign-in.tsx': 'after',
    'apps/mobile/src/components/new.ts': 'runtime',
    'apps/mobile/src/lib/i18n/resources/en.json': '{"save":"Save"}',
    'apps/mobile/src/lib/i18n/resources/pt-PT.json': '{"save":"Guardar"}',
    'packages/shared/lib/bank-sync/index.ts': 'shared',
    'packages/shared/tests/amount.test.ts': 'test',
    'apps/mobile/README.md': 'instructions',
    'apps/mobile/store-screenshots/captions.json': '{}',
    'apps/api/src/api.ts': 'server',
    'apps/web/page.tsx': 'browser',
    '.github/workflows/native-atlas.yml': 'schedule',
  })
  assert.equal(key('android'), before)
})

test('native configuration, dependencies, packaging and asset inventories invalidate reuse', (t) => {
  const { key, commit } = checkout(t)
  const asset = 'apps/mobile/assets/images/not yet imported.png'
  let before = key('android')
  for (const [file, contents] of [
    ['apps/mobile/app.config.ts', 'configuration'],
    ['apps/mobile/src/lib/i18n/native/en.json', 'permission'],
    ['apps/mobile/src/lib/i18n/resources/config.json', 'unrelated config'],
    ['apps/mobile/src/lib/auth/google-oauth-clients.json', 'oauth'],
    ['apps/mobile/src/specs/NativeDevice.ts', 'native spec'],
    ['apps/mobile/ios/Example.swift', 'native'],
    ['apps/mobile/package.json', '{"version":"1"}'],
    ['packages/shared/package.json', '{}'],
    ['pnpm-lock.yaml', 'updated'],
    ['.github/scripts/build-qa-mobile.sh', 'build'],
    ['.github/scripts/qa-bundle.mjs', 'packaging'],
    [asset, 'new'],
    [asset, 'changed'],
    [asset, null],
  ]) {
    commit({ [file]: contents })
    const after = key('android')
    assert.notEqual(after, before, file)
    before = after
  }
})
