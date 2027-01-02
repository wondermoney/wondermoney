// Imported only by the disposable local bundle, before expo-router/entry.
// One launch handles the private request. The next launches the regular app
// with the session that Better Auth itself persisted in SecureStore.
module.exports = function prepareOwner({
  FileSystem: { File, Paths },
  mode,
  origin,
  platform,
  readServer,
  createClient,
  createAuth,
  register,
  request = globalThis.fetch,
}) {
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(origin)?.[1]
  if (
    mode !== 'local' ||
    !['ios', 'android'].includes(platform) ||
    !port ||
    +port < 1024 ||
    +port > 65535 ||
    (platform === 'android' && port !== '3001')
  )
    throw Error('Owner setup requires a local loopback test build')
  const file = new File(Paths.cache, 'wm-qa-owner.json')
  if (!file.exists) return false
  let input
  try {
    input = JSON.parse(file.textSync())
  } catch {
    throw Error('Invalid QA sign-in request')
  } finally {
    file.delete()
  }
  if (!/^[a-f0-9]{64}$/.test(input?.nonce)) throw Error('Invalid QA sign-in request')
  // No router, analytics, screenshots or app screens during sign-in.
  register(() => null)

  async function signIn() {
    if (
      input.origin !== origin ||
      input.platform !== platform ||
      !Number.isSafeInteger(input.expires) ||
      input.expires <= Date.now() ||
      !/^test-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}@wonder\.money$/.test(input.email) ||
      typeof input.password !== 'string' ||
      !input.password ||
      readServer() !== null
    )
      return false
    const config = { baseUrl: origin, scheme: 'wondermoney' }
    const client = createClient(config)
    if (await client.getCookie()) {
      const current = await client.getSession()
      if (current.error || (current.data && current.data.user?.email !== input.email)) return false
    }
    const result = await createAuth(client).signInWithPassword(input.email, input.password)
    if (result.status !== 'accepted') return false

    // Reopen storage through a new client and prove that the local API accepts
    // its bearer on the owner account used by the catalog, including after reset.
    const restored = createClient(config)
    if (!(await restored.getCookie())) return false
    const identity = await restored.getSession({ query: { disableCookieCache: true } })
    if (identity.error || identity.data?.user?.email !== input.email) return false
    const { data, error } = await createAuth(restored).getSession()
    const session = data?.session
    if (error || !session?.accessToken || session.user.id !== identity.data.user.id) return false
    const res = await request(origin + '/v1/account', {
      headers: { Authorization: 'Bearer ' + session.accessToken },
      redirect: 'error',
    })
    if (!res.ok) return false
    const account = (await res.json()).accounts.find((row) => row.accountKey === 7)
    return (
      account?.accountName === 'ActivoBank Current Account' && account.myAccess === 'owner' && !account.closed
    )
  }

  // The host accepts a receipt only for its own fresh challenge. No error,
  // credential, email or server data is ever reflected to a log or receipt.
  void signIn()
    .catch(() => false)
    .then((ok) => {
      const result = new File(Paths.cache, 'wm-qa-owner.result')
      result.create()
      result.write(input.nonce + (ok ? ':ready' : ':failed'))
    })
    .catch(() => {}) // The supervisor fails closed if no receipt arrives.
  return true
}
