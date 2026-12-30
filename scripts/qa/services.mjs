import { fork } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { host, runtimeEnv, verifyDatabase } from './database.mjs'
import { checkFixtureWorker, fixtureStorage, fixtureRuntimeEnv } from './fixtures.mjs'
import { checkEnrollmentTarget, enrollMfa } from './fixtures/mfa.mjs'

export function checkWeb(mode = 'development') {
  // Next loads dotenv independently of the API, including untracked overrides.
  for (const suffix of ['', '.local', '.' + mode, '.' + mode + '.local']) {
    if (existsSync('apps/web/.env' + suffix))
      throw Error('Use a clean web checkout or --api-only. Next would load apps/web/.env' + suffix)
  }
}

// A production build contains the exact origins it was built for, so the stack has to use them.
export const webBuild = 'apps/web/.next/wm-qa.json'

export function builtPorts(file = webBuild) {
  if (!existsSync(file)) throw Error('Run node scripts/qa/build-web.mjs before using --built')
  const { api, web } = JSON.parse(readFileSync(file, 'utf8'))
  if (![api, web].every((port) => Number.isInteger(port) && port > 1023 && port < 65536) || api === web)
    throw Error('Invalid QA web build. Run node scripts/qa/build-web.mjs again')
  return { api, web }
}

export async function reservePort(fixed = 0) {
  const server = createServer((socket) => socket.destroy())
  server.listen(fixed, host)
  await once(server, 'listening')
  const port = server.address().port
  return { port, url: 'http://' + host + ':' + port, release: () => server.close() }
}

export function startService(role, env, onStop) {
  const web = role === 'web'
  const child = fork('scripts/qa-server.mjs', [], {
    cwd: web ? 'apps/web' : 'apps/api',
    env,
    execArgv: web ? [] : ['--import', 'tsx/esm'],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  let stopping = false
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(role + ' timed out')), 180000)
    child.on('message', (message) => {
      if (message === 'ready') {
        clearTimeout(timer)
        resolve()
      }
    })
    child.once('error', reject)
    child.once('exit', () => {
      clearTimeout(timer)
      reject(Error(role + ' exited before startup'))
      if (!stopping) onStop(role)
    })
  })
  return {
    ready,
    stop: async () => {
      stopping = true
      if (child.exitCode !== null || child.signalCode !== null) return
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 10000)
      try {
        await exited
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

export function webEnvironment(api, web, built) {
  return {
    ...runtimeEnv(),
    ...(built ? { NODE_ENV: 'production' } : {}),
    PORT: String(web.port),
    WM_QA: '1',
    NEXT_PUBLIC_API_URL: api.url,
    NEXT_PUBLIC_APP_URL: web.url,
    // Any key turns analytics on in a production build, which would then contact PostHog.
    NEXT_PUBLIC_POSTHOG_KEY: built ? '' : 'test',
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_DISABLE_REACT_DEVTOOLS: '1',
  }
}

async function request(url, options = {}) {
  const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw Error('QA request failed with ' + res.status + ' at ' + url)
  return res
}

export async function authenticate(dir, api, web, account, name = 'storage.json') {
  if (account?.fixture === 'mfa') checkEnrollmentTarget(api.url, web.url, account.email)
  await request(api.url + '/v1/health')
  if (!account) return
  const result = await request(api.url + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { Origin: web.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: account.password }),
  })
  const cookies = result.headers.getSetCookie().map((line) => {
    const pair = line.split(';')[0]
    const eq = pair.indexOf('=')
    return {
      name: pair.slice(0, eq),
      value: pair.slice(eq + 1),
      path: '/',
      domain: host,
      secure: false,
      expires: -1,
      httpOnly: true,
      sameSite: 'Lax',
    }
  })
  const cookie = cookies.map((c) => c.name + '=' + c.value).join('; ')
  const headers = { Origin: web.url, Cookie: cookie }
  const session = await request(api.url + '/api/auth/get-session', { headers })
  if ((await session.json())?.user?.email !== account.email) throw Error('Wrong QA session identity')
  await request(api.url + '/v1/auth/callback', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (account.fixture === 'mfa') {
    await enrollMfa(request, api.url, web.url, account, cookies)
    return
  }
  const state = await fixtureStorage(account.fixture, {
    cookies,
    origin: web.url,
    read: async (path) => (await request(api.url + path, { headers })).json(),
    write: (method, path, body) =>
      request(api.url + path, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
  })
  if (!name) return
  const file = join(dir, name)
  writeFileSync(file, JSON.stringify(state), { mode: 0o600 })
  return file
}

export async function launch(options) {
  const { db, env, api, web, worker, apiOnly, built, dir, account, services, unexpectedExit } = options
  checkFixtureWorker(account?.fixture, worker)
  await verifyDatabase(db)
  const app = {
    ...env,
    ...fixtureRuntimeEnv(account?.fixture, api.url),
    DB_DATABASE: 'wm_work',
    PGBOSS_MIGRATE: 'true',
  }
  api.release()
  services.api = startService('api', app, unexpectedExit)
  await services.api.ready
  const storage = await authenticate(dir, api, web, account)
  if (account?.phone) await authenticate(dir, api, web, account.phone, 'storage-phone.json')
  if (account?.native) await authenticate(dir, api, web, account.native, null)
  if (worker) {
    services.worker = startService('worker', { ...app, WORKER_PROCESS: 'true' }, unexpectedExit)
    await services.worker.ready
  }
  if (!apiOnly && !services.web) {
    checkWeb(built ? 'production' : undefined)
    web.release()
    services.web = startService('web', webEnvironment(api, web, built), unexpectedExit)
    await services.web.ready
  }
  return storage
}
