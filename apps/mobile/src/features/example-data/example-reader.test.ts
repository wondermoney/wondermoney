import type { ApiClient } from '@/lib/api/client'
import type { ReadEndpoint } from '@/lib/api/runtime-schema'

import { createExampleReader, examplePath } from './example-reader'

describe('the example reader', () => {
  it('puts every path under the example household, query and all', async () => {
    const read = jest.fn(async () => 'answer')
    const reader = createExampleReader({ read, write: jest.fn() } as unknown as ApiClient)
    const endpoint = { method: 'GET', path: '/v1/net-worth?timezone=Europe%2FLisbon' } as unknown as ReadEndpoint<string>

    await expect(reader.read(endpoint)).resolves.toBe('answer')

    expect(read).toHaveBeenCalledWith({ method: 'GET', path: '/v1/example/net-worth?timezone=Europe%2FLisbon' })
    expect(examplePath('/v1/')).toBe('/v1/example/')
  })

  it('has nothing to write with', () => {
    expect(Object.keys(createExampleReader({ read: jest.fn(), write: jest.fn() } as unknown as ApiClient))).toEqual(['read'])
  })
})
