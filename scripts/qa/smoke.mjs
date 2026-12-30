// Opt-in local integration check. Run one fresh stack per fixture, sequentially
// to bound resource use. This only tests setup and API preconditions.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { fixtureNames } from './fixtures.mjs'

const cli = (...args) =>
  JSON.parse(execFileSync(process.execPath, ['scripts/qa/cli.mjs', 'env', ...args], { encoding: 'utf8' }))
const selected = process.argv.slice(2)
if (selected.some((name) => !fixtureNames.includes(name)))
  throw Error('Unknown fixture. See pnpm wm env fixtures.')
assert.equal(cli('status').phase, 'stopped', 'Use a free checkout')
const identities = new Set()
for (const fixture of selected.length ? selected : fixtureNames) {
  let own
  try {
    own = cli('up', '--api-only', '--fixture', fixture, '--minutes', '5')
    assert.equal(own.fixture, fixture)
    assert.equal(own.phase, 'ready')
    if (fixture === 'anon' || fixture === 'mfa') {
      assert(!own.storage)
      assert.equal((await fetch(own.api + '/v1/account', { redirect: 'error' })).status, 401)
    } else {
      assert.equal(statSync(own.storage).mode & 0o777, 0o600)
      const state = JSON.parse(readFileSync(own.storage, 'utf8'))
      const cookie = state.cookies
        .filter((c) => c.path === '/')
        .map((c) => c.name + '=' + c.value)
        .join('; ')
      const res = await fetch(own.api + '/api/auth/get-session', {
        headers: { cookie, origin: own.origin },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      const email = (await res.json())?.user?.email
      assert(
        /^test-[a-f0-9-]{36}@wonder\.money$/.test(email) && !identities.has(email),
        'Expected a fresh test identity',
      )
      identities.add(email)
    }
    console.log(fixture, own.template, own.timings.startupMs + 'ms')
  } catch {
    console.error(fixture, 'failed')
    process.exitCode = 1
  } finally {
    if (own) {
      assert.equal(cli('status').api, own.api, 'Environment changed during check')
      assert.equal(cli('down').phase, 'stopped')
    }
    assert.equal(cli('status').phase, 'stopped', 'Check the lease before continuing')
  }
}
