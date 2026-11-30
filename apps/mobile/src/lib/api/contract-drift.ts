import type { z } from 'zod'

import { API_ROUTE_TEMPLATES } from './route-templates'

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

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE'])
const ISSUE_CODES: ReadonlySet<string> = new Set<z.core.$ZodIssueCode>([
  'invalid_type', 'too_big', 'too_small', 'invalid_format', 'not_multiple_of',
  'unrecognized_keys', 'invalid_union', 'invalid_key', 'invalid_element', 'invalid_value', 'custom',
])
const TYPE_NAMES = new Set([
  'string', 'number', 'int', 'boolean', 'bigint', 'symbol', 'undefined', 'null', 'never', 'void',
  'date', 'array', 'object', 'tuple', 'record', 'map', 'set', 'file', 'nonoptional', 'nan', 'function',
])

// Prefer static routes to parameter routes of the same length (`/account/cashflow` over
// `/account/:param`). The returned string always comes from this catalogue, never the URL.
const routes = API_ROUTE_TEMPLATES.map((template) => ({ template, segments: template.split('/') }))
  .sort((a, b) => a.segments.filter((part) => part === ':param').length - b.segments.filter((part) => part === ':param').length)

/** `GET /v1/loan/12/repayments?limit=5` → `GET /v1/loan/:param/repayments`. */
export function routeTemplate(method: string, path: string): string {
  const segments = (path.split(/[?#]/)[0] ?? '').replace(/\/$/, '').split('/')
  const route = routes.find((candidate) => candidate.segments.length === segments.length
    && candidate.segments.every((part, index) => part === ':param' ? segments[index] !== '' : part === segments[index]))
  return `${METHODS.has(method) ? method : 'UNKNOWN'} ${route?.template ?? '(unknown route)'}`
}

type SchemaNode = Readonly<{ _zod: Readonly<{ def: Readonly<Record<string, unknown>> }> }>

const isSchemaNode = (value: unknown): value is SchemaNode => (
  typeof value === 'object'
  && value !== null
  && '_zod' in value
  && typeof (value as { _zod?: unknown })._zod === 'object'
  && (value as { _zod: { def?: unknown } })._zod.def !== undefined
)

/** Unwrap only known schema wrappers. Unknown schema kinds reveal no field names. */
function pathNodes(schemas: readonly unknown[]): readonly SchemaNode[] {
  const nodes: SchemaNode[] = []
  const seen = new Set<unknown>()
  const visit = (node: unknown): void => {
    if (!isSchemaNode(node) || seen.has(node)) return
    seen.add(node)
    const def = node._zod.def
    if (def.type === 'union' && Array.isArray(def.options)) def.options.forEach(visit)
    else if (def.type === 'intersection') {
      visit(def.left)
      visit(def.right)
    } else if (def.type === 'pipe') visit(def.in)
    else if (def.type === 'lazy' && typeof def.getter === 'function') {
      try {
        visit((def.getter as () => unknown)())
      } catch {
        // A getter that throws declares nothing more.
      }
    } else if (['optional', 'nullable', 'default', 'prefault', 'catch', 'readonly', 'nonoptional'].includes(String(def.type))) visit(def.innerType)
    else nodes.push(node)
  }
  schemas.forEach(visit)
  return nodes
}

/**
 * Walk the schema at each path position. A record/catchall key is always data, even if a field
 * elsewhere has that name. Union branches that disagree about a key redact it conservatively.
 */
function schemaPath(path: readonly PropertyKey[], schema: unknown): string {
  let rendered = ''
  let schemas: readonly unknown[] = [schema]
  for (const segment of path) {
    const steps = pathNodes(schemas).map((node) => {
      const def = node._zod.def
      if (def.type === 'object' && typeof def.shape === 'object' && def.shape !== null) {
        if (typeof segment === 'string' && Object.hasOwn(def.shape, segment)) {
          return { kind: 'field', child: (def.shape as Record<string, unknown>)[segment] }
        }
        // A strip-only union/intersection branch cannot validate this key. It neither
        // declares the field nor makes a sibling branch's declared field dynamic.
        return isSchemaNode(def.catchall) ? { kind: 'dynamic', child: def.catchall } : undefined
      }
      if (def.type === 'record') return { kind: 'dynamic', child: def.valueType }
      if (typeof segment === 'number' && def.type === 'array') return { kind: 'index', child: def.element }
      if (typeof segment === 'number' && def.type === 'tuple' && Array.isArray(def.items)) return { kind: 'index', child: def.items[segment] ?? def.rest }
      return { kind: 'dynamic', child: undefined }
    }).filter((step) => step !== undefined)
    if (steps.length > 0 && steps.every((step) => step.kind === 'field')) rendered += rendered === '' ? String(segment) : `.${String(segment)}`
    else if (steps.length > 0 && steps.every((step) => step.kind === 'index')) rendered += '[]'
    else rendered += '[*]'
    schemas = steps.map((step) => step.child)
  }
  return rendered === '' ? '(root)' : rendered
}

function describeIssue(issue: z.core.$ZodIssue, schema: unknown): string {
  const code = ISSUE_CODES.has(issue.code) ? issue.code : 'unknown'
  const expected = 'expected' in issue && typeof issue.expected === 'string' && TYPE_NAMES.has(issue.expected)
    ? `, expected ${issue.expected}`
    : ''
  return `${schemaPath(issue.path, schema)} (${code}${expected})`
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
  const described = [...new Set(error.issues.map((issue) => describeIssue(issue, endpoint.schema)))]
  const schemaIssues = described.length > MAX_ISSUES
    ? [...described.slice(0, MAX_ISSUES), `+${described.length - MAX_ISSUES} more`]
    : described
  return { route, schemaIssues }
}

/** The diagnostic suffix the `invalid-response` message carries: `GET /v1/account: accounts[].balance (invalid_type, expected number)`. */
export function formatContractDrift(drift: ContractDrift): string {
  return drift.schemaIssues.length === 0 ? drift.route : `${drift.route}: ${drift.schemaIssues.join('; ')}`
}
