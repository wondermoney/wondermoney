import { z } from 'zod'

import { describeContractDrift, routeTemplate } from './contract-drift'
import { readEndpoint } from './runtime-schema'

const failureOf = (schema: z.ZodType, body: unknown): z.ZodError => {
  const parsed = schema.safeParse(body)
  if (parsed.success) throw new Error('Expected the fixture to fail its schema')
  return parsed.error
}

describe('routeTemplate', () => {
  it.each([
    ['GET', '/v1/account', 'GET /v1/account'],
    ['GET', '/v1/loan/12/repayments', 'GET /v1/loan/:param/repayments'],
    ['PATCH', '/v1/loan/12/repayments/7', 'PATCH /v1/loan/:param/repayments/:param'],
    ['GET', '/v1/account/cashflow?fromDate=2026-11-01T00%3A00%3A00.000Z&memberKeys=4', 'GET /v1/account/cashflow'],
    ['GET', '/v1/insights?month=2026-11#top', 'GET /v1/insights'],
    ['GET', '/v1/financial-markets/ticker/AAPL.US/quote', 'GET /v1/financial-markets/ticker/:param/quote'],
    ['GET', '/v1/user/1f0c6a2e-4b7d-4c1e-9a3f-2b6d8e0c4a71', 'GET /v1/user/:param'],
    ['DELETE', '/v1/user/me/push-devices/ExponentPushToken%5Bxyz%5D', 'DELETE /v1/user/me/push-devices/:param'],
    ['POST', '/v1/household/invites/qwertyuiopasdfghjklzxcvbnmqwertyu/accept', 'POST /v1/household/invites/:param/accept'],
  ])('%s %s is named %s', (method, path, expected) => {
    expect(routeTemplate(method, path)).toBe(expected)
  })
})

describe('describeContractDrift', () => {
  const schema = z.object({
    portfolios: z.array(z.object({
      balance: z.number().finite(),
      currencyKey: z.object({ code: z.string().regex(/^[A-Z]{3}$/) }),
      name: z.string(),
    })),
    totals: z.record(z.string(), z.object({ amount: z.number() })),
  })
  const endpoint = readEndpoint({ method: 'GET', path: '/v1/portfolio/42?member=7', schema })

  it('names the route and the failing fields by the schema keys, with array items as []', () => {
    const error = failureOf(schema, {
      portfolios: [{ balance: null, currencyKey: { code: 'EUR' }, name: 'Pension' }],
      totals: {},
    })

    expect(describeContractDrift(endpoint, error)).toEqual({
      route: 'GET /v1/portfolio/:param',
      schemaIssues: ['portfolios[].balance (invalid_type, expected number)'],
    })
  })

  it('never carries a received value or a record key, which is data', () => {
    const error = failureOf(schema, {
      portfolios: [{ balance: 'Maria Silva 1234.56', currencyKey: { code: 'maria@example.com' }, name: 'Pension' }],
      totals: { 'Maria Silva savings': { amount: 'IBAN PT50 0002' } },
    })

    const drift = describeContractDrift(endpoint, error)
    const text = JSON.stringify(drift)

    expect(drift.schemaIssues).toEqual([
      'portfolios[].balance (invalid_type, expected number)',
      'portfolios[].currencyKey.code (invalid_format)',
      'totals[*].amount (invalid_type, expected number)',
    ])
    for (const value of ['Maria', '1234.56', 'example.com', 'IBAN', 'PT50', 'Pension', '42', 'member']) {
      expect(text).not.toContain(value)
    }
  })

  it('follows optional, nullable, union, pipe and lazy schemas to the declared keys', () => {
    const nested = z.object({
      outer: z.lazy(() => z.object({
        choice: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('a'), amount: z.number() }),
          z.object({ kind: z.literal('b'), label: z.string() }),
        ]),
      })).nullable().optional(),
    }).transform((value) => value)
    const error = failureOf(nested, { outer: { choice: { kind: 'a', amount: 'x' } } })

    expect(describeContractDrift(readEndpoint({ method: 'GET', path: '/v1/nested', schema: nested }), error).schemaIssues)
      .toEqual(['outer.choice.amount (invalid_type, expected number)'])
  })

  it('names three issues and counts the rest', () => {
    const flat = z.object({ a: z.string(), b: z.string(), c: z.string(), d: z.string(), e: z.string() })
    const error = failureOf(flat, {})

    expect(describeContractDrift(readEndpoint({ method: 'GET', path: '/v1/flat', schema: flat }), error).schemaIssues).toEqual([
      'a (invalid_type, expected string)',
      'b (invalid_type, expected string)',
      'c (invalid_type, expected string)',
      '+2 more',
    ])
  })

  it('names the root when the whole body is wrong, and only the route without a schema failure', () => {
    const error = failureOf(schema, '<html>Bad gateway</html>')

    expect(describeContractDrift(endpoint, error).schemaIssues).toEqual(['(root) (invalid_type, expected object)'])
    expect(describeContractDrift(endpoint)).toEqual({ route: 'GET /v1/portfolio/:param', schemaIssues: [] })
  })
})
