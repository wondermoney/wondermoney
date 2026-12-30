// Build the web app once for managed stacks started with `pnpm wm env up --built`. Pages open
// without compiling, but the build does not follow source changes. Run it again after an edit.
import { execFileSync, spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { host } from './database.mjs'
import { checkWeb, webBuild, webEnvironment } from './services.mjs'

const ports = { api: 43110, web: 43111 }
const origin = (port) => ({ port, url: 'http://' + host + ':' + port })

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
// Captures only accept a build of exactly the commit they are labelled with.
const commit = git('status', '--porcelain') ? null : git('rev-parse', 'HEAD')

checkWeb('production')
const { status } = spawnSync('pnpm', ['--dir', 'apps/web', 'exec', 'next', 'build', '--webpack'], {
  env: webEnvironment(origin(ports.api), origin(ports.web), true),
  stdio: 'inherit',
})
if (status) process.exit(status)
writeFileSync(webBuild, JSON.stringify({ ...ports, commit }))
