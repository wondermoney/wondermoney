import assert from 'node:assert/strict'
import { test } from 'node:test'
import prepareVisit from './fixtures/visit.cjs'
import { fixtures } from './fixtures/plan.mjs'

const origin = 'http://127.0.0.1:49153'
const scope = origin + '/' + 'b'.repeat(64)
const key = 'wondermoney.review.visit'
const now = Date.UTC(2027, 0, 1)
const record = JSON.stringify({ scope, at: now - 1000 })
function storage() {
  const items = new Map()
  return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v) }
}

for (const fixture of ['returning', 'weekly']) {
  test(fixture + ' prepares only the next visit after a real sign-in', () => {
    const store = storage()
    const options = { mode: 'local', origin, fixture }
    prepareVisit(store, options, now)
    assert.equal(store.items.size, 0)
    store.setItem(key, record)
    prepareVisit(store, options, now)
    assert.deepEqual(JSON.parse(store.getItem(key)), { scope, at: now - fixtures[fixture].visitAgeMs })
    assert.ok(Number(store.getItem('wondermoney.setup-checklist.dismissed-until')) > now)
    store.setItem(key, record)
    prepareVisit(store, options, now + 5000)
    assert.equal(store.getItem(key), record)
  })
}

test('rejects remote builds, another server and malformed visits without writing', () => {
  const store = storage()
  const options = { mode: 'local', origin, fixture: 'returning' }
  for (const override of [
    { mode: 'prod' },
    { fixture: 'owner' },
    { origin: 'https://example.com' },
    { origin: origin + '@example.com' },
    { origin: 'http://127.0.0.1:65536' },
    { origin: 'http://127.0.0.1:49154' },
  ]) {
    store.setItem(key, record)
    assert.throws(() => prepareVisit(store, { ...options, ...override }, now))
    assert.deepEqual([...store.items], [[key, record]])
  }
  for (const bad of [{ scope: origin + '/no', at: now }, { scope }, { scope, at: now + 1 }]) {
    const value = JSON.stringify(bad)
    store.setItem(key, value)
    assert.throws(() => prepareVisit(store, options, now))
    assert.deepEqual([...store.items], [[key, value]])
  }
})
