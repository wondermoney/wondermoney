import assert from 'node:assert/strict'
import { test } from 'node:test'
import prepareJoin from './fixtures/join.cjs'

const origin = 'http://127.0.0.1:49153'
const options = { mode: 'local', origin, platform: 'ios' }
const invite = { platform: 'ios', origin, token: 'b'.repeat(64) }

function sandbox(text) {
  const contents = new Map([['cache/wm-qa-invite.json', text]])
  class File {
    constructor(dir, name) {
      this.path = dir + '/' + name
    }
    get exists() {
      return contents.has(this.path)
    }
    textSync() {
      return contents.get(this.path)
    }
    delete() {
      contents.delete(this.path)
    }
  }
  return { File, Paths: { cache: 'cache' }, contents }
}

test('the disposable build deletes its handoff before passing the token to the one-use store', () => {
  const fs = sandbox(JSON.stringify(invite))
  const received = []
  prepareJoin(
    fs,
    {
      setJoinInviteToken(token) {
        assert.equal(fs.contents.size, 0)
        received.push(token)
      },
    },
    options,
  )
  assert.deepEqual(received, [invite.token])
  prepareJoin(fs, { setJoinInviteToken: assert.fail }, options)
})

test('a remote build cannot read an invite and a bad handoff never reaches the join screen', () => {
  const store = { setJoinInviteToken: assert.fail }
  for (const override of [
    { mode: 'production' },
    { origin: 'https://example.test' },
    { origin: origin + '@example.test' },
    { platform: 'web' },
  ]) {
    const fs = sandbox(JSON.stringify(invite))
    assert.throws(() => prepareJoin(fs, store, { ...options, ...override }), /loopback/)
    assert.equal(fs.contents.size, 1)
  }
  for (const text of [
    'malformed',
    JSON.stringify({ ...invite, origin: 'http://127.0.0.1:49154' }),
    JSON.stringify({ ...invite, platform: 'android' }),
    JSON.stringify({ ...invite, token: 'invalid' }),
  ]) {
    const fs = sandbox(text)
    assert.throws(() => prepareJoin(fs, store, options), /Invalid QA invitation/)
    assert.equal(fs.contents.size, 0)
  }
})
