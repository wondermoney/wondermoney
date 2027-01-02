import './clear-git-env.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'

// Use the real build script, git archive and asset inventory. Only Expo and
// the Apple toolchain are stand-ins, including when these tests run on Linux.
const script = resolve('.github/scripts/build-qa-mobile.sh')
const bytecode = (js) => Buffer.concat([Buffer.from('c61fbc03c103191f63000000', 'hex'), Buffer.from(js)])

function fixture(t) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'qa-bundle-')))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const cwd = join(tmp, 'checkout')
  const dir = join(tmp, 'wm-ios-bundle.1234abcd')
  const base = join(tmp, 'wm-native-base')
  const output = join(tmp, 'output')
  const env = {
    HOME: tmp,
    PATH: [tmp, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GITHUB_ACTIONS: 'true',
    GITHUB_WORKSPACE: cwd,
    GITHUB_OUTPUT: output,
    RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_TEMP: tmp,
    RUNNER_OS: 'macOS',
    RUNNER_ARCH: 'ARM64',
    WM_IOS_BUNDLE: dir,
  }
  const run = (bin, ...args) => execFileSync(bin, args, { cwd, env, stdio: 'pipe', timeout: 15000 })
  const git = (...args) => run('git', ...args)
  const commit = () => git('commit', '-qm', 'revision', '--allow-empty')
  const mobile = join(cwd, 'apps/mobile')
  const digest = '.github/scripts/qa-bundle-assets.mjs'
  mkdirSync(dir, { mode: 0o700 })
  mkdirSync(join(mobile, 'src/app'), { recursive: true })
  mkdirSync(join(cwd, dirname(digest)), { recursive: true })
  copyFileSync(digest, join(cwd, digest))
  writeFileSync(join(mobile, 'package.json'), '{}')
  writeFileSync(
    join(mobile, 'src/app/_layout.tsx'),
    "const telemetryAllowed = liveDependencies.status === 'available' && liveDependencies.dependencies.usesDefaultServer\n" +
      'config: telemetryAllowed && enabled\n'.repeat(2),
  )
  git('init', '-q')
  git('config', 'user.name', 'QA')
  git('config', 'user.email', 'qa@example.test')
  git('add', '-A')
  commit()

  const expo = join(mobile, 'node_modules/expo')
  for (const sub of ['bin', 'scripts']) mkdirSync(join(expo, sub), { recursive: true })
  writeFileSync(join(expo, 'scripts/resolveAppEntry.js'), 'console.log("entry.js")')
  writeFileSync(
    join(expo, 'bin/cli.js'),
    `const fs = require('node:fs')
     const assert = require('node:assert/strict')
     assert(fs.readFileSync('src/app/_layout.tsx', 'utf8').includes('const telemetryAllowed = false'))
     if (process.argv[2] === 'prebuild') fs.mkdirSync('ios')
     else {
       assert.equal(process.argv[2], 'export:embed')
       const arg = flag => process.argv[process.argv.indexOf(flag) + 1]
       fs.copyFileSync(process.env.RUNNER_TEMP + '/fresh', arg('--bundle-output'))
       fs.mkdirSync(arg('--assets-dest'))
       fs.writeFileSync(arg('--assets-dest') + '/logo.png', 'logo')
     }`,
  )
  const stub = (name, body) => writeFileSync(join(tmp, name), '#!/bin/sh\nset -eu\n' + body, { mode: 0o700 })
  stub('ditto', 'cp -R "$1" "$2"')
  stub('codesign', 'echo "$1" >> "$RUNNER_TEMP/signatures"')
  stub('pod', 'test "$1" = install')
  stub('xcrun', 'test "$1" = lipo')
  stub(
    'xcodebuild',
    `
    while [ "$1" != -derivedDataPath ]; do shift; done
    app="$2/Build/Products/Release-iphonesimulator/WonderMoney.app"
    mkdir -p "$app"
    cp "$RUNNER_TEMP/release" "$app/main.jsbundle"`,
  )
  writeFileSync(join(tmp, 'fresh'), bytecode('current'))
  writeFileSync(join(tmp, 'release'), bytecode('release'))
  writeFileSync(output, '')
  run('bash', script, 'ios', 'export')
  assert(!existsSync(base))
  assert.doesNotMatch(readFileSync(output, 'utf8'), /^(app|reuse)=/m)
  assert.deepEqual(readFileSync(join(dir, 'export/main.jsbundle')), bytecode('current'))
  // A second Expo export during finish would now fail.
  rmSync(join(tmp, 'fresh'))
  mkdirSync(join(base, 'WonderMoney.app'), { recursive: true })
  writeFileSync(join(base, 'WonderMoney.app/main.jsbundle'), bytecode('old'))
  copyFileSync(join(dir, 'assets.sha256'), join(base, 'assets.sha256'))
  const finish = () => run('bash', script, 'ios', 'finish')
  const probe = () => {
    delete env.WM_IOS_BUNDLE
    writeFileSync(output, '')
    writeFileSync(join(tmp, 'fresh'), bytecode('probe'))
    run('bash', script, 'ios')
    return readFileSync(output, 'utf8')
  }
  return { dir, base, output, commit, finish, probe, signatures: join(tmp, 'signatures') }
}

function expectReuse(result, js) {
  assert.match(result, /^reuse=true$/m)
  assert.deepEqual(readFileSync(join(result.match(/^app=(.+)$/m)[1], 'main.jsbundle')), bytecode(js))
}

test('iOS signs the fresh bundle on a compatible base and leaves the cached app intact', (t) => {
  const { base, output, signatures, finish } = fixture(t)
  finish()
  expectReuse(readFileSync(output, 'utf8'), 'current')
  assert.deepEqual(readFileSync(join(base, 'WonderMoney.app/main.jsbundle')), bytecode('old'))
  assert.equal(readFileSync(signatures, 'utf8'), '--verify\n--force\n--verify\n')
})

test('changed assets trigger a fresh iOS build that the standalone PR probe can reuse', (t) => {
  const { dir, base, output, finish, probe } = fixture(t)
  writeFileSync(join(base, 'assets.sha256'), 'different')
  finish()
  assert.match(readFileSync(output, 'utf8'), /^reuse=false$/m)
  assert.deepEqual(readFileSync(join(base, 'WonderMoney.app/main.jsbundle')), bytecode('release'))
  assert.deepEqual(readFileSync(join(base, 'assets.sha256')), readFileSync(join(dir, 'assets.sha256')))
  expectReuse(probe(), 'probe')
})

test('an incomplete, changed or superseded export cannot reach signing or publish a build', (t) => {
  for (const failure of ['missing bundle', 'changed bytecode', 'changed asset', 'new revision']) {
    const { dir, commit, finish, output, signatures } = fixture(t)
    const js = join(dir, 'export/main.jsbundle')
    if (failure === 'missing bundle') rmSync(js)
    if (failure === 'changed bytecode')
      writeFileSync(js, bytecode('different JS with the same Hermes header'))
    if (failure === 'changed asset') writeFileSync(join(dir, 'export/res/logo.png'), 'changed')
    if (failure === 'new revision') commit()
    assert.throws(finish, failure)
    assert(!existsSync(signatures), failure)
    assert.doesNotMatch(readFileSync(output, 'utf8'), /^(app|reuse)=/m, failure)
  }
})
