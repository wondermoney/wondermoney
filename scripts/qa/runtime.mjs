// Each worktree has a private directory. Child services only receive explicitly selected settings.
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const root = join(homedir(), '.wondermoney', 'qa')
export const workspace = createHash('sha256').update(process.cwd()).digest('hex').slice(0, 20)
export const dir = join(root, workspace)
export const host = '127.0.0.1'

export function runtimeEnv() {
  const { PATH, HOME, TMPDIR } = process.env
  return { PATH, HOME, TMPDIR, LANG: 'en_US.UTF-8', TZ: 'UTC', NODE_ENV: 'development' }
}

export async function reservePort(fixed = 0) {
  const server = createServer((socket) => socket.destroy())
  server.listen(fixed, host)
  await once(server, 'listening')
  const port = server.address().port
  return { port, url: 'http://' + host + ':' + port, release: () => server.close() }
}
