import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { resourceDigest } from '../../.github/scripts/qa-bundle-assets.mjs'

const root = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-export-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const header = Buffer.from('c61fbc03c103191f63000000', 'hex')

test('native reuse tolerates new JS but invalidates changed Hermes versions and Metro resources', (t) => {
  for (const bundle of ['assets/index.android.bundle', 'main.jsbundle']) {
    const dir = root(t)
    const target = join(dir, bundle)
    const image = join(dir, 'res', 'image.png')
    mkdirSync(dirname(target), { recursive: true })
    mkdirSync(dirname(image))
    const current = () => resourceDigest(dir, bundle)
    writeFileSync(target, Buffer.concat([header, Buffer.from('old')]))
    writeFileSync(image, 'asset')
    const baseline = current()
    assert.match(baseline, /^[0-9a-f]{64}$/)
    writeFileSync(target, Buffer.concat([header, Buffer.from('current revision')]))
    assert.equal(current(), baseline)
    const newer = Buffer.concat([header, Buffer.from('current revision')])
    newer[8]++
    writeFileSync(target, newer)
    assert.notEqual(current(), baseline)
    writeFileSync(target, Buffer.concat([header, Buffer.from('current revision')]))
    writeFileSync(image, 'other')
    assert.notEqual(current(), baseline)
    writeFileSync(image, 'asset')
    renameSync(image, image + '.moved')
    assert.notEqual(current(), baseline)
    writeFileSync(image, 'asset')
    assert.notEqual(current(), baseline)
  }
})

test('a missing, truncated or non-Hermes bundle and links in Expo output fail closed', (t) => {
  const dir = root(t)
  const bundle = 'main.jsbundle'
  const target = join(dir, bundle)
  const current = () => resourceDigest(dir, bundle)
  assert.throws(current, /Missing Expo bundle/)
  for (const invalid of [header, 'not a Hermes bundle']) {
    writeFileSync(target, invalid)
    assert.throws(current, /Expected Hermes bytecode/)
  }
  writeFileSync(target, Buffer.concat([header, Buffer.from('code')]))
  symlinkSync(target, join(dir, 'link'))
  assert.throws(current, /Unexpected non-file/)
})
