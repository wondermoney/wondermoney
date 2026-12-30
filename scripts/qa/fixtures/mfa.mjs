import { createRequire } from 'node:module'

export function checkEnrollmentTarget(api, origin, email) {
  const local = (url) =>
    /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(url) && Number(url.split(':').at(-1)) <= 65535
  if (
    !local(api) ||
    !local(origin) ||
    !/^test-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}@wonder\.money$/.test(email)
  )
    throw Error('MFA enrollment requires a fresh local QA identity')
}

// Use the API workspace's own library only during local enrollment. The CI
// catalog check runs without installing the application dependencies.
async function confirmation(uri) {
  const require = createRequire(new URL('../../../apps/api/package.json', import.meta.url))
  const { base32 } = require('@better-auth/utils/base32')
  const { createOTP } = require('@better-auth/utils/otp')
  try {
    const url = new URL(uri)
    const secret = url.searchParams.get('secret')
    if (url.protocol === 'otpauth:' && url.hostname === 'totp' && secret)
      return await createOTP(base32.decode(secret)).totp()
  } catch {
    // URL and decoding errors can contain the enrollment secret.
  }
  throw Error('Invalid QA authenticator enrollment')
}

// Enrollment rotates the session. Revoke that session, then make an independent
// password sign-in to prove this seed really stops at the challenge.
export async function enrollMfa(request, api, origin, { email, password }, cookies, confirm = confirmation) {
  checkEnrollmentTarget(api, origin, email)
  const jar = new Map(cookies.map(({ name, value }) => [name, value]))
  async function call(path, body) {
    const cookie = Array.from(jar, ([name, value]) => name + '=' + value).join('; ')
    const result = await request(api + '/api/auth/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    for (const line of result.headers.getSetCookie()) {
      const pair = line.split(';')[0]
      const eq = pair.indexOf('=')
      const name = pair.slice(0, eq)
      const value = pair.slice(eq + 1)
      if (value) jar.set(name, value)
      else jar.delete(name)
    }
    return result.json()
  }
  const { totpURI } = await call('two-factor/enable', { password })
  await call('two-factor/verify-totp', { code: await confirm(totpURI) })
  if (!(await call('sign-out', {}))?.success) throw Error('Could not close the enrollment session')
  jar.clear()
  const challenge = await call('sign-in/email', { email, password })
  if (
    challenge?.twoFactorRedirect !== true ||
    !challenge.twoFactorMethods?.includes('totp') ||
    (await call('get-session')) !== null
  )
    throw Error('Expected a pending QA authenticator challenge')
}
