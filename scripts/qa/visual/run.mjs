import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { collect, installControls } from './capture.mjs'
import { limits, plan, profiles } from './plan.mjs'

export function readFrame(store, path) {
  const stat = lstatSync(path)
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.size > 10 * 1024 * 1024 ||
    !realpathSync(path).startsWith(realpathSync(store) + sep)
  )
    throw Error('Invalid capture path')
  const bytes = readFileSync(path)
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')
    throw Error('Expected WebP')
  return bytes
}

// Trazo's Chromium driver uses deviceScaleFactor 2. Compare in the original
// pixel grid. Only freshly encoded RGBA images leave the private scratch dir.
export async function compare(tools, profile, base, head, i) {
  const load = createRequire(join(tools, 'package.json'))
  const sharp = load('sharp')
  const match = load('pixelmatch').default
  const [width, height] = profiles[profile].map((n) => n * 2)
  const total = width * height
  const decode = async ({ store, paths }) => {
    const { info, data } = await sharp(readFrame(store, paths[i]), { limitInputPixels: total })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    if (info.width !== width || info.height !== height || info.channels !== 4)
      throw Error('Wrong dimensions')
    return data
  }
  const before = await decode(base)
  const after = await decode(head)
  const diff = Buffer.alloc(total * 4)
  const changed = match(before, after, diff, width, height, { threshold: 0.1, includeAA: false })
  const files = {}
  for (const [name, bytes] of Object.entries({ before, after, diff })) {
    files[name] = await sharp(bytes, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer()
  }
  return { changed, total, files }
}

export async function review({ jobs, tools, output }, before, after) {
  const rows = []
  let bytes = 0
  for (const { id, screens } of jobs)
    for (const profile of Object.keys(profiles)) {
      const key = id + '/' + profile
      const base = before.get(key)
      const head = after.get(key)
      if (base.error || head.error) {
        rows.push({ id, profile, base: base.error, head: head.error })
        continue
      }
      for (const [i, screen] of screens.entries()) {
        const row = { id, screen, profile }
        try {
          const { changed, total, files } = await compare(tools, profile, base, head, i)
          const size = Object.values(files).reduce((sum, buf) => sum + buf.length, 0)
          if (bytes + size > limits.bytes) {
            rows.push({ ...row, error: 'budget' })
            continue
          }
          for (const [name, buf] of Object.entries(files))
            writeFileSync(join(output, [id, profile, screen, name].join('--') + '.png'), buf, {
              flag: 'wx',
            })
          bytes += size
          rows.push({ ...row, changed, total })
        } catch {
          rows.push({ ...row, error: 'image' })
        }
      }
    }
  return rows
}

export async function run({ jobs, summary }, base, tools, output) {
  if (!jobs.length) return { ...summary, rows: [] }
  const end = Date.now() + limits.runtime
  const expired = () => Date.now() >= end
  const timeout = (ms) => {
    const remaining = end - Date.now()
    if (remaining <= 0) throw Error('Time budget exceeded')
    return Math.min(ms, remaining)
  }
  mkdirSync(output, { mode: 0o700 })
  const scratch = mkdtempSync(join(tmpdir(), 'visual-'))
  const controls = join(scratch, 'controls.cjs')
  const options = { jobs, scratch, base, controls, tools, output, timeout, expired }
  try {
    installControls(base, controls)
    const before = await collect(options, 'before', base)
    const after = await collect(options, 'after', 'HEAD')
    return { ...summary, rows: await review(options, before, after) }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [base, tools, output] = process.argv.slice(2)
  try {
    const report = await run(plan(base), base, resolve(tools), resolve(output))
    const json = JSON.stringify(report)
    console.log(json)
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        'hasImages=' + report.rows.some((row) => row.total) + '\nreport=' + json + '\n',
      )
  } catch {
    // Do not expose child process stdout, session material or raw trace logs.
    console.error('Visual review could not prepare or clean up its disposable fixtures.')
    process.exitCode = 1
  }
}
