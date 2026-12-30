import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { runtimeEnv } from '../database.mjs'
import { profiles } from './plan.mjs'

const env = runtimeEnv()
const quiet = { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
const git = (...args) => execFileSync('git', args, { ...quiet, timeout: 120000 })

// Compile Next routes before the browser's navigation timeout. Never send
// even a disposable login to a redirect outside this exact loopback origin.
async function warm({ web, storage }, paths, timeout) {
  const headers = {}
  if (storage)
    headers.cookie = JSON.parse(readFileSync(storage))
      .cookies.filter((c) => c.path === '/')
      .map((c) => c.name + '=' + c.value)
      .join('; ')
  for (const path of paths) {
    let url = new URL(path, web)
    for (let i = 0; i < 5 && url.origin === web; i++) {
      const res = await fetch(url, {
        headers,
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeout(90000)),
      })
      if (res.status >= 500) throw Error('Page unavailable')
      if (!res.headers.has('location')) break
      url = new URL(res.headers.get('location'), url)
    }
  }
}

export function images(result, job) {
  const [flow] = result.flows
  const steps = flow.steps.filter((step) => step.screen)
  if (
    result.result !== 'ok' ||
    result.flows.length !== 1 ||
    flow.name !== job.id + '-web' ||
    flow.result !== 'ok' ||
    steps.length !== job.screens.length ||
    !steps.every(
      (step, i) =>
        step.result === 'ok' &&
        step.platform === 'web' &&
        step.screen === job.screens[i] &&
        typeof step.image === 'string',
    )
  )
    throw Error('Incomplete flow')
  return steps.map((step) => step.image)
}

function capture({ scratch, tools, timeout, controls }, cwd, job, source, info, profile) {
  const dir = mkdtempSync(join(scratch, 'capture-'))
  const flows = join(dir, 'flows')
  const store = join(dir, 'store')
  const config = join(dir, 'config.yaml')
  mkdirSync(flows)
  const name = job.id + '-web'
  writeFileSync(join(flows, name + '.flow.yaml'), source)
  writeFileSync(
    config,
    JSON.stringify({
      flows,
      store,
      devices: { physical: 'refuse' },
      targets: { app: { kind: 'app', web: info.web + '/' } },
    }),
  )
  const cli = join(tools, 'node_modules/@sivefunc/trazo/main.js')
  const raw = execFileSync(
    process.execPath,
    [
      cli,
      'run',
      name,
      '--platform',
      'web',
      '--viewport',
      profiles[profile].join('x'),
      '--config',
      config,
      '--json',
    ],
    {
      ...quiet,
      cwd,
      timeout: timeout(90000),
      env: {
        ...env,
        WM_QA: '1',
        ATLAS_WEB_ORIGIN: info.web,
        ATLAS_API_ORIGIN: info.api,
        ATLAS_WEB_STATE: profile === 'phone' && info.phoneStorage ? info.phoneStorage : info.storage,
        ATLAS_WEB_NATIVE_IDS: source.includes('atlas-') ? '0' : '1',
        NODE_OPTIONS: [controls, join(import.meta.dirname, 'privacy.cjs')]
          .map((path) => '--require=' + JSON.stringify(path))
          .join(' '),
      },
    },
  )
  return { store, paths: images(JSON.parse(raw), job) }
}

export async function collect(options, side, ref) {
  const { jobs, scratch, timeout } = options
  const cwd = join(scratch, side)
  const results = new Map()
  const qa = (ms, ...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['scripts/qa/cli.mjs', 'env', ...args], {
        ...quiet,
        cwd,
        timeout: ms,
      }),
    )
  let stage = 'checkout'
  let added = false
  try {
    if (options.expired()) throw Error('Time budget exceeded')
    git('worktree', 'add', '--detach', cwd, ref)
    added = true
    stage = 'install'
    console.log(side, stage)
    qa(timeout(300000), 'warm', '--install')
    for (const job of jobs) {
      stage = 'fixture'
      try {
        console.log(side, job.id, stage)
        const info = qa(timeout(120000), 'up', '--fixture', job.fixture, '--minutes', '15')
        if (
          info.phase !== 'ready' ||
          info.worker ||
          info.fixture !== job.fixture ||
          ![info.api, info.web].every((url) => /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(url)) ||
          (['spending-answer', 'review-enrolled'].includes(job.fixture) &&
            (!info.phoneStorage || info.phoneStorage === info.storage)) ||
          Boolean(info.storage) !== (job.fixture !== 'anon')
        )
          throw Error('Invalid local fixture')
        const source = git('show', options.base + ':' + job.flow)
        stage = 'page'
        await warm(
          info,
          new Set([
            '/',
            ...parse(source)
              .steps.map((step) => step.open)
              .filter(Boolean),
          ]),
          timeout,
        )
        stage = 'capture'
        for (const profile of Object.keys(profiles)) {
          const key = job.id + '/' + profile
          console.log(side, key, stage)
          try {
            results.set(key, capture(options, cwd, job, source, info, profile))
          } catch {
            results.set(key, { error: options.expired() ? 'budget' : stage })
          }
        }
      } catch {
        for (const profile of Object.keys(profiles))
          results.set(job.id + '/' + profile, { error: options.expired() ? 'budget' : stage })
      } finally {
        stage = 'cleanup'
        qa(60000, 'down')
      }
    }
  } catch {
    console.log(side, stage, 'failed')
    for (const job of jobs)
      for (const profile of Object.keys(profiles)) {
        const key = job.id + '/' + profile
        if (!results.has(key)) results.set(key, { error: options.expired() ? 'budget' : stage })
      }
  } finally {
    if (added) {
      try {
        qa(60000, 'down')
      } finally {
        git('worktree', 'remove', '--force', cwd)
      }
    }
  }
  return results
}

export function installControls(base, path) {
  writeFileSync(path, git('show', base + ':.atlas/fixtures/controls.cjs'), { flag: 'wx' })
}
