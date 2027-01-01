import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { definitions } from '../../../.atlas/definitions.mjs'
import { impact } from '../../../.atlas/impact.mjs'

// Explicitly reviewed web journeys only. The baseline and candidate must
// also agree on the exact flow, ordered screens and managed fixture.
export const reviewed = new Map(
  Object.entries({
    'sign-in': 'anon',
    'first-answer': 'spending-answer',
    'setup-checklist': 'spending-checklist',
    'weekly-review': 'weekly',
    'return-review': 'returning',
    'waiting-bank-import': 'waiting-key',
    overview: 'owner',
    'cash-accounts': 'owner',
    'account-setup': 'owner',
    'account-change': 'owner',
    'forecast-shortfall': 'shortfall',
    ledger: 'owner',
    'first-spending': 'spend',
    'recurring-change': 'changed-charge',
    'recurring-review': 'candidate',
    imports: 'imports',
    'budget-overrun': 'overrun',
    'budget-move': 'budget-move',
    'budget-adjustment': 'budget-adjustment',
    'budget-starting-balance': 'budget-starting-balance',
    'budget-change': 'owner',
    'goal-contribution': 'contribution',
    savings: 'owner',
    debt: 'owner',
    'split-expenses': 'owner',
    investments: 'sales',
    'monthly-review': 'monthly',
    'report-filters': 'owner',
    'report-spending-detail': 'owner',
    'report-months-detail': 'owner',
    'report-plan-detail': 'owner',
    'report-portfolio-detail': 'owner',
    'weekly-reminder': 'review-enrolled',
  }),
)

export const profiles = { desktop: [1440, 960], phone: [390, 844] }
export const limits = { journeys: 2, screens: 6, bytes: 32 * 1024 * 1024, runtime: 14 * 60000 }

export function select(catalog, paths, eligible) {
  const relevant = paths.filter((path) => !path.startsWith('apps/mobile/'))
  const { selected, unmapped } = impact(catalog, relevant)
  const web = selected.filter((j) => j.targets.some((t) => Object.hasOwn(profiles, t.profile)))
  const smoke =
    !selected.length &&
    paths.some(
      (path) => path.startsWith('scripts/qa/visual/') || path === '.github/workflows/visual-review.yml',
    )
  const candidates = smoke
    ? catalog.journeys.filter((j) => ['sign-in', 'first-answer'].includes(j.id))
    : web
  // Prefer the most specific direct match over a directory or shared UI change.
  const rank = (j) =>
    Math.max(
      0,
      ...j.sources
        .filter((s) => relevant.some((p) => p === s || p.startsWith(s + '/')))
        .map((s) => s.length),
    )
  const jobs = []
  let screens = 0,
    deferred = 0
  for (const journey of candidates.toSorted((a, b) => rank(b) - rank(a))) {
    const { id, targets } = journey
    const fixture = reviewed.get(id)
    const flow = targets.find((t) => t.profile === 'desktop')?.flow
    if (
      !fixture ||
      !flow ||
      !Object.keys(profiles).every((profile) =>
        targets.some((t) => t.profile === profile && t.flow === flow && t.fixture === fixture),
      ) ||
      !eligible(journey, flow, fixture)
    )
      continue
    if (jobs.length >= limits.journeys || screens + journey.screens.length > limits.screens) {
      deferred++
      continue
    }
    jobs.push({ id, fixture, flow, screens: journey.screens })
    screens += journey.screens.length
  }
  return {
    jobs,
    summary: {
      smoke,
      affected: web.length,
      unmapped: unmapped.length,
      selected: jobs.length,
      deferred,
      unsupported: candidates.length - jobs.length - deferred,
      expected: screens * Object.keys(profiles).length,
    },
  }
}

export function approvedFlow(source, id) {
  const doc = parse(source)
  if (
    doc.name !== id + '-web' ||
    !Object.keys(doc).every((key) => ['name', 'title', 'steps'].includes(key)) ||
    !Array.isArray(doc.steps) ||
    !doc.steps.length
  )
    return false
  return doc.steps.every(
    (step) =>
      step.on === 'app' &&
      Object.keys(step).every((key) =>
        ['on', 'open', 'screen', 'do', 'capture', 'landmarks'].includes(key),
      ) &&
      (step.open === undefined ||
        (typeof step.open === 'string' && /^\/en(?:\/[a-z\d-]+)*(?:\?tab=appearance)?$/.test(step.open))) &&
      (step.do ?? []).every(
        (action) =>
          Object.keys(action).length === 1 && ['wait', 'tap', 'scroll'].includes(Object.keys(action)[0]),
      ),
  )
}

export function eligible(journey, flow, fixture, prior, original, current) {
  return (
    Object.keys(profiles).every((profile) =>
      prior.some(
        ([, id, p, f, , file, screens]) =>
          id === journey.id &&
          profile === p &&
          fixture === f &&
          flow === file &&
          screens === journey.screens.join(', '),
      ),
    ) &&
    original === current &&
    approvedFlow(original, journey.id)
  )
}

/**
 * The commit the checked out candidate was merged with: the first parent of GitHub's merge commit.
 * Read from the checkout and never from the event, whose base is older once develop has moved on.
 * Null when the checkout merges another commit than `head`, the one this run is about.
 */
export function mergedBase(head, cwd = process.cwd()) {
  const parents = execFileSync('git', ['rev-parse', 'HEAD^@'], { cwd, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
  if (parents.length !== 2) throw Error('The checkout is not a merge of the pull request into its base')
  return parents[1] === head ? parents[0] : null
}

export function plan(base) {
  if (!/^[a-f0-9]{40}$/.test(base)) throw Error('Use the full PR base SHA')
  const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const paths = git('diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--')
    .split('\0')
    .filter(Boolean)
  const prior = git('show', base + ':.atlas/inventory/matrix.tsv')
    .trimEnd()
    .split('\n')
    .map((line) => line.split('\t'))
  const matchingProfiles = [
    git('show', base + ':.atlas/config.yaml'),
    readFileSync('.atlas/config.yaml', 'utf8'),
  ]
    .map((source) => parse(source).profiles)
    .every((config) =>
      Object.entries(profiles).every(
        ([key, dimensions]) =>
          config[key]?.platform === 'web' && config[key].viewport?.join() === dimensions.join(),
      ),
    )
  return select(
    definitions(),
    paths,
    (journey, flow, fixture) =>
      matchingProfiles &&
      prior.some((row) => row[5] === flow) &&
      eligible(journey, flow, fixture, prior, git('show', base + ':' + flow), readFileSync(flow, 'utf8')),
  )
}

function output(values) {
  if (!process.env.GITHUB_OUTPUT) return
  const lines = Object.entries(values).map(([key, value]) => key + '=' + value + '\n')
  appendFileSync(process.env.GITHUB_OUTPUT, lines.join(''))
}

// `plan.mjs <base>` compares with that commit. CI runs `plan.mjs --merged <PR head>`, which finds it.
function main([first, head]) {
  let base = first
  if (first === '--merged') {
    try {
      base = mergedBase(head)
    } catch (error) {
      console.error('::error title=No base to compare with::' + error.message.split('\n')[0])
      process.exitCode = 1
      return
    }
    if (!base) {
      console.log(
        '::notice title=Web comparison skipped::The checkout merges another commit than the one this run is about.',
      )
      output({ selected: 0 })
      return
    }
  }
  try {
    const { summary } = plan(base)
    console.log('Visual review scope against ' + base, summary)
    output({ base, selected: summary.selected, report: JSON.stringify(summary) })
  } catch {
    console.error('Unable to verify the two Atlas catalogs.')
    process.exitCode = 1
  }
}

if (import.meta.main) main(process.argv.slice(2))
