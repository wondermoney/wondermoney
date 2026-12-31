import { SERVER_ANSWER_DEADLINE_MS } from '../async/with-deadline'
import { REQUEST_LIMIT_MS, requestLimitMs, SLOW_REQUEST_ROUTES } from './request-limits'
import { API_ROUTE_TEMPLATES } from './route-templates'

describe('request limits', () => {
  it.each(SLOW_REQUEST_ROUTES)('%s is a route the API has, with more time than the rest', (route) => {
    const [method, template] = route.split(' ') as [string, string]
    expect(API_ROUTE_TEMPLATES).toContain(template)
    expect(requestLimitMs({ method, path: template.replaceAll(':param', '7') })).toBeGreaterThan(REQUEST_LIMIT_MS)
  })

  it.each([
    ['POST', '/v1/loan', 30],
    ['GET', '/v1/account', 30],
    ['POST', '/v1/not-known-yet/3', 30],
    // A photo of a receipt, but not the list of them.
    ['POST', '/v1/account/transaction/ocr', 240],
    ['GET', '/v1/account/transaction/ocr', 30],
    ['POST', '/v1/account/12/transaction/import/preview', 150],
    // Many transactions at once, but not one.
    ['PATCH', '/v1/account/transaction', 120],
    ['PATCH', '/v1/account/transaction/41', 30],
    ['GET', '/v1/reports/cashflow.csv?from=2026-01-01', 60],
    ['GET', '/v1/reports/cashflow?from=2026-01-01', 30],
  ])('%s %s may take %i seconds', (method, path, seconds) => {
    expect(requestLimitMs({ method, path })).toBe(seconds * 1_000)
  })

  it('leaves the sign-in check longer than its own message, which still takes a later answer', () => {
    expect(requestLimitMs({ method: 'POST', path: '/v1/auth/callback' })).toBeGreaterThan(SERVER_ANSWER_DEADLINE_MS)
  })
})
