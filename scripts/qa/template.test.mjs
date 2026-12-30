import './clear-git-env.mjs'

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { templateKey } from './template.mjs'

function checkout(t) {
  const cwd = mkdtempSync('/tmp/qa-template-')
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  execFileSync('git', ['init', '-q'], { cwd })
  mkdirSync(join(cwd, 'apps/api/src'), { recursive: true })
  return cwd
}

test('cache reuse across worktrees depends on seed inputs, image and UTC day', (t) => {
  const a = checkout(t)
  const b = checkout(t)
  const date = new Date('2026-04-04T20:50:00Z')
  const key = templateKey('image', date, a)
  assert.equal(templateKey('image', date, b), key)
  assert.notEqual(templateKey('another', date, a), key)
  assert.notEqual(templateKey('image', new Date('2026-04-05T00:00:00Z'), a), key)
  writeFileSync(join(a, 'README.md'), 'docs')
  assert.equal(templateKey('image', date, a), key)
  const path = join(a, 'apps/api/src/seed.ts')
  writeFileSync(path, 'seed one')
  const changed = templateKey('image', date, a)
  assert.notEqual(changed, key)
  execFileSync('git', ['add', '.'], { cwd: a })
  assert.equal(templateKey('image', date, a), changed)
  writeFileSync(path, 'seed two')
  assert.notEqual(templateKey('image', date, a), changed)
  rmSync(path)
  assert.equal(templateKey('image', date, a), key)
  writeFileSync(join(a, 'pnpm-lock.yaml'), 'new inputs')
  assert.notEqual(templateKey('image', date, a), key)
})

test('only a completed private baseline is restored, and corrupt snapshots rebuild', (t) => {
  const cwd = checkout(t)
  const id = 'b'.repeat(64)
  const container = {
    Id: id,
    Config: { Labels: { 'money.wonder.qa': 'owner' } },
    State: { Running: true },
    NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '52142' }] } },
  }
  writeFileSync(
    join(cwd, 'docker'),
    `#!/bin/sh
set -eu
case "$1" in
  context) echo 'unix:///tmp/test.sock' ;;
  inspect) echo '${JSON.stringify([container])}' ;;
  exec)
    if [ "$3" = pg_dump ]; then
      printf fake-archive
    elif [ "$4" = pg_restore ]; then
      cat > restored
    else exit 1; fi ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 },
  )
  const env = { HOME: cwd, PATH: cwd + ':' + process.env.PATH }
  const run = (cold = false, fail = false) => {
    const source = `import {restoreSeed} from '${new URL('./template.mjs', import.meta.url).href}'
      const result=await restoreSeed({id:'${id}',owner:'owner',port:'52142',image:'i'},${cold},async()=>{
        if(${fail})throw Error('interrupted seed')
      });console.log(result)`
    return execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim()
  }
  assert.equal(run(), 'built')
  const root = join(cwd, '.wondermoney', 'qa-templates')
  const files = readdirSync(root)
  assert.equal(files.length, 1)
  const file = join(root, files[0])
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.throws(() => run(true, true), /interrupted seed/)
  assert.equal(run(false, true), 'hit')
  assert.equal(readFileSync(join(cwd, 'restored'), 'utf8'), 'fake-archive')
  writeFileSync(file, Buffer.alloc(64))
  assert.equal(run(), 'built')
  assert.equal(run(true), 'built')
})
