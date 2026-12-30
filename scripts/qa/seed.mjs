import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { verifyDatabase } from './database.mjs'
import { restoreSeed } from './template.mjs'
import { prepareFixture } from './fixtures.mjs'

export async function seed(db, env, options, stats) {
  async function run(script, args = []) {
    await verifyDatabase(db)
    // Development migrations trace every SQL statement. Only the end of the
    // review command contains the credential and must never reach the logs.
    const task = spawn('pnpm', ['run', script, ...args], {
      cwd: 'apps/api',
      env,
      timeout: 180000,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let tail = ''
    task.stdout.setEncoding('utf8').on('data', (chunk) => {
      tail = (tail + chunk).slice(-4096)
    })
    const [exit] = await once(task, 'close')
    if (exit !== 0) throw Error('Failed to run ' + script + ' on the disposable database')
    return tail
  }
  const start = Date.now()
  stats.template = await restoreSeed(db, options.cold, async () => {
    await run('migrate:dev')
    await run('seed:dev')
  })
  stats.timings.templateMs = Date.now() - start
  if (options.warm) return
  async function review() {
    const email = 'test-' + randomUUID() + '@wonder.money'
    const output = await run('review:seed:dev', ['--', '--email', email])
    const password = output.match(/Its password, shown this once[^\n]*\n([^\r\n]+)/)?.[1]
    if (!password) throw Error('Reviewer seed did not create an isolated account')
    return { email, password }
  }
  const fixtureStart = Date.now()
  await verifyDatabase(db)
  const account = await prepareFixture(options.fixture, { env, review })
  stats.timings.fixtureMs = Date.now() - fixtureStart
  return account
}
