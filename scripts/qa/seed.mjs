import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { verifyDatabase } from './database.mjs'

export async function seed(db, env, fixture) {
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
  await run('migrate:dev')
  await run('seed:dev')
  if (fixture === 'anon') return
  const email = 'test-' + randomUUID() + '@wonder.money'
  const output = await run('review:seed:dev', ['--', '--email', email])
  const password = output.match(/Its password, shown this once[^\n]*\n([^\r\n]+)/)?.[1]
  if (!password) throw Error('Reviewer seed did not create an isolated account')
  return { email, password }
}
