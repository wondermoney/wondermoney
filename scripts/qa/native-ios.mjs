// Preload only in the signed-out iOS CI capture. Maestro 2.14 reinstalls XCTest
// when a new client opens. Inspect and run on the same Trazo MCP connection.
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { failureHint, leaseIdentity, readLease } from './native-ci.mjs'
import { runtimeEnv } from './runtime.mjs'

function check(condition) {
  if (!condition) throw Error('iOS driver preflight failed')
}

function currentStatus() {
  const output = execFileSync(process.execPath, ['scripts/qa/cli.mjs', 'env', 'status'], {
    env: runtimeEnv(),
    stdio: 'pipe',
    timeout: 150000,
  })
  return JSON.parse(output)
}

async function inspect(client, device, timeout) {
  const result = await client.callTool(
    { name: 'inspect_screen', arguments: { device_id: device } },
    undefined,
    { timeout: timeout + 120000 },
  )
  const text = result.content?.find((item) => item.type === 'text')?.text
  if (result.isError) throw Error(text || 'Driver probe failed')
  const { elements } = JSON.parse(text)
  check(
    Array.isArray(elements)
      ? elements.length
      : elements && typeof elements === 'object' && Object.keys(elements).length,
  )
}

export async function warmDriver(
  device,
  open,
  { env = process.env, lease = readLease, status = currentStatus } = {},
) {
  const { identity, generation, retry } = JSON.parse(env.WM_QA_IOS_LEASE)
  check(Number.isSafeInteger(generation) && typeof retry === 'boolean')
  const target = { device: { id: device, platform: 'ios' } }
  const verify = () => check(leaseIdentity(target, lease()) === identity)
  const live = async () => {
    verify()
    const info = await status()
    check(
      info.phase === 'ready' &&
        info.fixture === 'anon' &&
        info.generation === generation &&
        info.device?.appInstalled &&
        leaseIdentity(info, lease()) === identity,
    )
  }
  const file = join(env.ATLAS_HOME, 'ios-driver.json')
  const started = Date.now()
  // The parent creates a new private store per batch. A second open after
  // a flow started must never reconnect and repeat the preflight or a flow.
  writeFileSync(file, JSON.stringify({ started }), { flag: 'wx', mode: 0o600 })
  for (const timeout of [600000, 120000]) {
    verify()
    const session = await open(timeout)
    try {
      await inspect(session.client, device, timeout)
    } catch (error) {
      await session.close()
      const reason = failureHint({ stderr: error.stderr || error.message, timedOut: error.timedOut })
      if (
        timeout !== 600000 ||
        !retry ||
        !['driver startup timeout', 'driver connection', 'command timeout', 'Maestro tool timeout'].includes(
          reason,
        )
      )
        throw Error('iOS driver preflight failed. ' + reason)
      await live()
      continue
    }
    try {
      await live()
      writeFileSync(file, JSON.stringify({ started, ready: Date.now(), retried: timeout === 120000 }))
      return session
    } catch (error) {
      await session.close()
      throw error
    }
  }
}

const entry = process.argv[1]
if (entry?.endsWith('/trazo/main.js') && process.argv[2] === 'run') {
  const target = pathToFileURL(realpathSync(entry)).href
  const pkg = JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8'))
  check(pkg.name === '@sivefunc/trazo' && pkg.version === '0.3.3')
  check(process.argv[process.argv.indexOf('--platform') + 1] === 'ios')
  check(process.env.WM_QA_IOS_LEASE && !process.env.ATLAS_FIXTURE_DEVICES && process.env.ATLAS_HOME)
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context)
      if (url !== target) return loaded
      const source = Buffer.from(loaded.source).toString()
      const anchor = 'maestro = await Maestro.open(maestroBin(), opts.device, opts.log);'
      if (source.split(anchor).length !== 2) throw Error('Review the pinned Trazo Maestro session')
      // Restrict the change to this process and this exact provider. Keep
      // Trazo's normal flow execution, resets and tool timeouts untouched.
      const module = JSON.stringify(import.meta.url)
      return {
        ...loaded,
        source: source.replace(
          anchor,
          'maestro = await (await import(' +
            module +
            ')).warmDriver(opts.device, (timeout) => {' +
            'process.env.MAESTRO_DRIVER_STARTUP_TIMEOUT = String(timeout);' +
            'return Maestro.open(maestroBin(), opts.device, opts.log); });',
        ),
      }
    },
  })
}
