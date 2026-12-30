// Build the web app once for managed stacks started with `pnpm wm env up --built`. Pages open
// without compiling, but the build does not follow source changes. Run it again after an edit.
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { host } from './database.mjs'
import { checkWeb, webBuild, webEnvironment } from './services.mjs'

const ports = { api: 43110, web: 43111 }
const origin = (port) => ({ port, url: 'http://' + host + ':' + port })

checkWeb('production')
const { status } = spawnSync('pnpm', ['--dir', 'apps/web', 'exec', 'next', 'build', '--webpack'], {
  env: webEnvironment(origin(ports.api), origin(ports.web), true),
  stdio: 'inherit',
})
if (status) process.exit(status)
writeFileSync(webBuild, JSON.stringify(ports))
