import { CancelledError } from '@tanstack/react-query'

import { ApiError } from '@/lib/api/errors'
import { createQueryClient } from '@/lib/query/query-client'

import { hasAnythingFailed, noteFailure, resetFailures } from './run-failures'

beforeEach(resetFailures)

describe('what counts as a failure in this run of the app', () => {
  it.each([
    ['a server error', new ApiError('http', 500)],
    ['a lost connection', new ApiError('network')],
    ['a refused change', new ApiError('http', 422)],
    ['anything else', new Error('unexpected')],
  ])('%s does', (_what, error) => {
    noteFailure(error)
    expect(hasAnythingFailed()).toBe(true)
  })

  it.each([
    ['a cancelled request', new ApiError('cancelled')],
    ['a query dropped on sign-out', new CancelledError()],
    ['a second factor still due', new ApiError('mfa-required', 403)],
    ['a route an older server does not have', new ApiError('http', 404)],
    ['a feature the server is not set up for', new ApiError('http', 501)],
    ['a feature the server has off', new ApiError('http', 403, { serverCode: 'feature_disabled' })],
  ])('%s does not', (_what, error) => {
    noteFailure(error)
    expect(hasAnythingFailed()).toBe(false)
  })

  it('hears of every failed query and mutation of the app', async () => {
    const client = createQueryClient()
    await client.query({ queryKey: ['a'], queryFn: () => Promise.reject(new ApiError('http', 500)) }).catch(() => undefined)
    expect(hasAnythingFailed()).toBe(true)
    resetFailures()
    await client.getMutationCache().build(client, { mutationFn: () => Promise.reject(new ApiError('network')) }).execute(undefined).catch(() => undefined)
    expect(hasAnythingFailed()).toBe(true)
    resetFailures()
    // An account call that could not reach the server answers so, without throwing.
    await client.getMutationCache().build(client, { mutationFn: () => Promise.resolve({ status: 'unavailable' }) }).execute(undefined)
    expect(hasAnythingFailed()).toBe(true)
    resetFailures()
    await client.getMutationCache().build(client, { mutationFn: () => Promise.resolve({ status: 'cancelled' }) }).execute(undefined)
    expect(hasAnythingFailed()).toBe(false)
    client.clear()
  })
})
