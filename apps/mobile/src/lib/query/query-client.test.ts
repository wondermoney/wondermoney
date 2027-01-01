import { ApiError } from '@/lib/api/errors'

import { createQueryClient, DROP_WHEN_REFUSED } from './query-client'

describe('what a query keeps after a read that failed', () => {
  const key = ['role']
  const setup = async (meta?: Record<string, unknown>) => {
    const client = createQueryClient()
    const read = (answer: () => Promise<string>) => client.fetchQuery({ queryKey: key, queryFn: answer, meta, staleTime: 0 }).catch(() => undefined)
    const fail = (error: ApiError) => read(() => Promise.reject(error))
    await read(() => Promise.resolve('owner'))
    return { client, fail, read }
  }

  it.each([['network', undefined], ['http', 502]] as const)('is the last answer after %s %s', async (code, status) => {
    const { client, fail } = await setup(DROP_WHEN_REFUSED)
    await fail(new ApiError(code, status))
    expect(client.getQueryData(key)).toBe('owner')
    client.clear()
  })

  it.each([401, 403, 404])('is nothing after a %i, and a network error does not bring it back', async (status) => {
    const { client, fail, read } = await setup(DROP_WHEN_REFUSED)
    await fail(new ApiError('http', status))
    expect(client.getQueryState(key)).toMatchObject({ data: undefined, status: 'error' })
    await fail(new ApiError('network'))
    expect(client.getQueryData(key)).toBeUndefined()
    await read(() => Promise.resolve('viewer'))
    expect(client.getQueryData(key)).toBe('viewer')
    client.clear()
  })

  it('is left to the page where the query does not ask for it', async () => {
    const { client, fail } = await setup()
    await fail(new ApiError('http', 403))
    expect(client.getQueryData(key)).toBe('owner')
    client.clear()
  })
})
