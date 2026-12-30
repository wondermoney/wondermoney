import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { enrollMfa } from './fixtures/mfa.mjs'
import { authenticate } from './services.mjs'

const api = 'http://127.0.0.1:51312'
const web = 'http://127.0.0.1:51313'
const account = { fixture: 'mfa', email: 'test-' + randomUUID() + '@wonder.money', password: 'synthetic' }

test('MFA rejects forwarded servers and ordinary identities before any requests', async () => {
  for (const [url, origin, email] of [
    [api + '@example.test', web, account.email],
    [api, web + '/elsewhere', account.email],
    [api, web, 'someone@example.test'],
  ])
    await assert.rejects(
      authenticate('', { url }, { url: origin }, { ...account, email }),
      /local QA identity/,
    )
})

test('MFA closes the rotated session and checks a new login without saving any challenge', async () => {
  const challenge = { twoFactorRedirect: true, twoFactorMethods: ['totp'] }
  async function enroll(signIn, session = null) {
    const calls = []
    const request = async (url, { headers, body }) => {
      assert.equal(headers.Origin, web)
      const step = url.slice((api + '/api/auth/').length)
      calls.push([step, headers.Cookie])
      const respond = (data, cookie) => Response.json(data, cookie && { headers: { 'Set-Cookie': cookie } })
      if (step === 'two-factor/enable') return respond({ totpURI: 'local', backupCodes: ['unused'] })
      if (step === 'two-factor/verify-totp') {
        assert.deepEqual(JSON.parse(body), { code: 'confirmation' })
        return respond({}, 'session=rotated; HttpOnly')
      }
      if (step === 'sign-out') return respond({ success: true })
      if (step === 'sign-in/email') return respond(signIn, 'challenge=pending; HttpOnly')
      assert.equal(step, 'get-session')
      return respond(session)
    }
    const result = await enrollMfa(
      request,
      api,
      web,
      account,
      [{ name: 'session', value: 'initial' }],
      (uri) => {
        assert.equal(uri, 'local')
        return 'confirmation'
      },
    )
    assert.equal(result, undefined)
    assert.deepEqual(calls, [
      ['two-factor/enable', 'session=initial'],
      ['two-factor/verify-totp', 'session=initial'],
      ['sign-out', 'session=rotated'],
      ['sign-in/email', ''],
      ['get-session', 'challenge=pending'],
    ])
  }
  await enroll(challenge)
  await assert.rejects(enroll({}), /pending QA authenticator challenge/)
  await assert.rejects(
    enroll({ ...challenge, twoFactorMethods: ['otp'] }),
    /pending QA authenticator challenge/,
  )
  await assert.rejects(enroll(challenge, { user: {} }), /pending QA authenticator challenge/)
})
