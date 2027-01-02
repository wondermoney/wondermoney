// Say which known screen a phone showed when a smoke test step failed. Only the names below leave
// this file, never text from the device.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { workspace } from './runtime.mjs'

/** What the app's own screens are recognised by, in English like the smoke tests. Each text is on
 * one screen only, and differs from the landmark that can be missing where there is a choice. */
export const appScreens = {
  'password-link': ['Choose a new password for your account'],
  'password-email': ['Back to sign in'],
  'alternate-server': ['Server address'],
  'sign-in': ['Welcome back'],
  'sign-up-welcome': ['I already have an account'],
  'sign-up-goals': ['What’s your main goal?'],
  // Before the screen it opens over.
  'sign-up-security': ['Read-only Open Banking'],
  'sign-up-registration': ['Already a member? Sign in'],
  'sign-up': ['Login here'],
  'the page-not-found screen': ['Page not found'],
  'an error screen': ['Could not load the app', 'WonderMoney could not start', 'Something went wrong'],
}
const named = Object.entries(appScreens).map(([name, texts]) => [
  name,
  (seen) => texts.some((t) => seen.has(t)),
])

const some = (pattern) => (seen) => [...seen].some((text) => pattern.test(text))
const known = [
  // What the system puts over the app comes first.
  ['the iOS "Open in" question', some(/^Open in .+\?$/i)],
  ['an Android chooser', some(/^(Open with\b.*|Complete action using\b.*|Just once)$/i)],
  ['an Android "not responding" dialog', some(/(isn.t responding|keeps stopping|has stopped)$/i)],
  [
    'a development screen',
    some(
      /^(Development servers|No development servers found|Unable to load script|No script URL provided|No bundle URL present|Could not connect to development server|RELOAD \(R, R\)|Reload JS)\b/i,
    ),
  ],
  ...named,
  ['the launch screen', (seen) => seen.has('#launch-screen') || seen.has('Loading')],
]
// The name of the app, the status bar and the scroll bars that iOS lists around every screen.
const around =
  /^(#.*|WonderMoney|\d{1,2}:\d{2}.*|Mobile Service|.*Wi-Fi bars|.*battery power.*|(Vertical|Horizontal) scroll bar.*)$/

function textsAndIds(tree, seen = new Set()) {
  if (tree.id?.startsWith('com.android.systemui:id/')) return seen
  if (tree.text) seen.add(tree.text.trim().replace(/\s+/g, ' '))
  if (tree.id) seen.add('#' + tree.id)
  for (const child of tree.children ?? []) textsAndIds(child, seen)
  return seen
}

export function screenName(tree) {
  const seen = textsAndIds(tree)
  const match = known.find(([, test]) => test(seen))
  if (match) return match[0]
  // The native splash is a picture without a label, so it looks the same.
  return [...seen].every((text) => around.test(text)) ? 'a blank screen or the splash' : 'another screen'
}

/** The step Trazo failed on. Atlas prints Trazo's JSON inside its own, followed by more text. */
function failedStep(output) {
  for (const line of output.split('\n')) {
    if (!line.startsWith('{"error"')) continue
    const json = /^Trazo run failed\. (\{\n.*?\n\})/s.exec(JSON.parse(line).error)?.[1]
    const steps = json ? JSON.parse(json).flows.flatMap((flow) => flow.steps) : []
    const step = steps.find(({ result }) => result === 'failed')
    if (step) return step
  }
}

function describeStep(home, step) {
  try {
    const file = realpathSync(step.tree)
    if (!file.startsWith(realpathSync(home) + sep)) return ''
    const name = screenName(JSON.parse(readFileSync(file, 'utf8')))
    const seconds = Math.round(step.ms / 1000)
    if (!Number.isSafeInteger(seconds)) return 'showing ' + name
    // Trazo times the whole step, and the first one also clears and starts the app.
    return 'showing ' + name + ', after ' + seconds + ' s' + (step.index === 1 ? " with the app's start" : '')
  } catch {
    return ''
  }
}

/** For example `showing sign-up-welcome, after 41 s with the app's start`, or nothing if unknown.
 * `home` is where this run keeps its evidence. Nothing outside it is read. */
export function lastScreen(error, home) {
  try {
    return describeStep(home, failedStep(String(error?.stdout ?? '') + '\n' + String(error?.stderr ?? '')))
  } catch {
    return ''
  }
}

// Atlas truncates failed Trazo output. For a multi-flow iOS capture, only the
// one finished run in this invocation's fresh ATLAS_HOME can identify failures.
// Never infer a pass here. Only a successful Atlas comparison can do that.
export function iosFailures(home, { journeys, started }, classify) {
  let db
  try {
    const dir = join(realpathSync(home), 'projects', 'wondermoney', workspace.slice(0, 12), 'trazo', 'ios')
    const file = join(dir, 'store.sqlite')
    if (realpathSync(file) !== file) return []
    for (const sidecar of [file + '-shm', file + '-wal', file + '-journal'])
      if (existsSync(sidecar) && realpathSync(sidecar) !== sidecar) return []
    db = new DatabaseSync(file, { readOnly: true })
    const [run, extra] = db.prepare('SELECT id, platform, result, started, finished FROM runs LIMIT 2').all()
    if (!run || extra || run.platform !== 'ios' || run.result !== 'failed') return []
    const start = Date.parse(run.started)
    const end = Date.parse(run.finished)
    if (!(started <= start && start <= end && end <= Date.now())) return []
    const flows = db
      .prepare(
        `
      SELECT f.flow, f.result, s.flow AS source, s.platform, s.target, s.idx, s.error, s.tree, s.ms
      FROM flow_runs f LEFT JOIN steps s ON s.flow_run = f.id AND s.result = 'failed'
      WHERE f.run = ? ORDER BY f.id LIMIT ?
    `,
      )
      .all(run.id, journeys.length + 1)
    if (flows.length !== journeys.length) return []
    const failures = []
    for (const [i, step] of flows.entries()) {
      const journey = journeys[i]
      if (step.flow !== journey) return []
      if (step.result === 'ok' && step.idx === null) continue
      if (
        step.result !== 'failed' ||
        step.source !== journey ||
        step.platform !== 'ios' ||
        step.target !== 'app' ||
        !Number.isSafeInteger(step.idx) ||
        step.idx < 1
      )
        return []
      const tree = /^[0-9a-f]{64}$/.test(step.tree)
        ? join(dir, 'objects', step.tree.slice(0, 2), step.tree.slice(2) + '.json')
        : undefined
      const hint = [
        classify({ stderr: step.error }),
        tree && describeStep(dir, { tree, index: step.idx, ms: step.ms }),
      ]
        .filter(Boolean)
        .join(', ')
      failures.push({ journey, hint })
    }
    return failures
  } catch {
    return []
  } finally {
    db?.close()
  }
}
