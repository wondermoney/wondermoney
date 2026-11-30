import type { z } from 'zod'

/**
 * What an `invalid-response` error says about the response that failed its schema, so a crash
 * report names the endpoint and the field: the route template (`GET /v1/loan/:param/repayments`)
 * and the schema paths of the first few issues (`portfolios[].balance (invalid_type, expected
 * number)`).
 *
 * Nothing here comes from the response. The route keeps only the path's literal segments, the
 * issue paths only the field names the endpoint's own schema declares, and the issue codes are
 * Zod's fixed vocabulary. An id, a token, a symbol, a query value, a record key (which is data:
 * a currency, a category name) and every received value are left out by construction, which is
 * the rule `docs/telemetry-adr-sentry.md` sets for an error message that reaches Sentry.
 */
export type ContractDrift = Readonly<{
  route: string
  schemaIssues: readonly string[]
}>

/** Issues named on one error; the rest are counted. */
const MAX_ISSUES = 3

/**
 * A literal path segment of this API: lowercase words joined by hyphens (`category-spending`), or
 * the version (`v1`). Anything else in a path (a number, a UUID, a token, a ticker, an encoded
 * value) is a parameter. Random identifiers are long, so a segment past this length is one too.
 */
const LITERAL_SEGMENT = /^(?:v\d{1,3}|[a-z]+(?:-[a-z]+)*)$/
const MAX_LITERAL_LENGTH = 32

const ISSUE_CODE = /^[a-z_]{1,40}$/
const TYPE_NAME = /^[a-z_]{1,20}$/

/** `GET /v1/loan/12/repayments?limit=5` → `GET /v1/loan/:param/repayments`. */
export function routeTemplate(method: string, path: string): string {
  const pathname = path.split('#')[0]?.split('?')[0] ?? ''
  const template = pathname
    .split('/')
    .map((segment) => (
      segment === '' || (segment.length <= MAX_LITERAL_LENGTH && LITERAL_SEGMENT.test(segment)) ? segment : ':param'
    ))
    .join('/')
  return `${method} ${template}`
}

type SchemaNode = Readonly<{ _zod: Readonly<{ def: Readonly<Record<string, unknown>> }> }>

const isSchemaNode = (value: unknown): value is SchemaNode => (
  typeof value === 'object'
  && value !== null
  && '_zod' in value
  && typeof (value as { _zod?: unknown })._zod === 'object'
  && (value as { _zod: { def?: unknown } })._zod.def !== undefined
)

/**
 * Every object key the schema declares, at any depth: through arrays, records, unions,
 * intersections, optionals, pipes, transforms and lazy schemas. Walks the schema's definition
 * generically, so a wrapper Zod adds later is still followed.
 */
function declaredKeys(schema: unknown): ReadonlySet<string> {
  const keys = new Set<string>()
  const seen = new Set<unknown>()
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (!isSchemaNode(node) || seen.has(node)) return
    seen.add(node)
    const def = node._zod.def
    if (def.type === 'object' && typeof def.shape === 'object' && def.shape !== null) {
      for (const [key, child] of Object.entries(def.shape)) {
        keys.add(key)
        visit(child)
      }
    }
    if (def.type === 'lazy' && typeof def.getter === 'function') {
      try {
        visit((def.getter as () => unknown)())
      } catch {
        // A getter that throws declares nothing more.
      }
    }
    for (const value of Object.values(def)) visit(value)
  }
  visit(schema)
  return keys
}

/**
 * `['portfolios', 0, 'balance']` → `portfolios[].balance`. An array index becomes `[]`, a key the
 * schema declares stays, and any other key (a record's, which is data) becomes `[*]`.
 */
function schemaPath(path: readonly PropertyKey[], keys: ReadonlySet<string>): string {
  let rendered = ''
  for (const segment of path) {
    if (typeof segment === 'number') rendered += '[]'
    else if (typeof segment === 'string' && keys.has(segment)) rendered += rendered === '' ? segment : `.${segment}`
    else rendered += '[*]'
  }
  return rendered === '' ? '(root)' : rendered
}

function describeIssue(issue: z.core.$ZodIssue, keys: ReadonlySet<string>): string {
  const code = ISSUE_CODE.test(issue.code) ? issue.code : 'unknown'
  const expected = 'expected' in issue && typeof issue.expected === 'string' && TYPE_NAME.test(issue.expected)
    ? `, expected ${issue.expected}`
    : ''
  return `${schemaPath(issue.path, keys)} (${code}${expected})`
}

/**
 * The drift of one endpoint's response. `error` is the schema's own failure; without it (the
 * schema threw instead of failing) only the route is known.
 */
export function describeContractDrift(
  endpoint: Readonly<{ method: string; path: string; schema: unknown }>,
  error?: z.ZodError,
): ContractDrift {
  const route = routeTemplate(endpoint.method, endpoint.path)
  if (!error) return { route, schemaIssues: [] }
  const keys = declaredKeys(endpoint.schema)
  const described = [...new Set(error.issues.map((issue) => describeIssue(issue, keys)))]
  const schemaIssues = described.length > MAX_ISSUES
    ? [...described.slice(0, MAX_ISSUES), `+${described.length - MAX_ISSUES} more`]
    : described
  return { route, schemaIssues }
}

/** The diagnostic suffix the `invalid-response` message carries: `GET /v1/account: accounts[].balance (invalid_type, expected number)`. */
export function formatContractDrift(drift: ContractDrift): string {
  return drift.schemaIssues.length === 0 ? drift.route : `${drift.route}: ${drift.schemaIssues.join('; ')}`
}
