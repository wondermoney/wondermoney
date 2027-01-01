import {
  createApiClient,
  type ApiClient,
  type AuthRecoveryCoordinatorPort,
  type HttpRequest,
  type HttpTransport,
} from '@/lib/api/client'

import { provisionAppUser } from '../provision-app-user'
import { createSessionOperationScope } from '../session-operation-scope'

const stubAuthRecovery: AuthRecoveryCoordinatorPort = {
  getTokenSnapshot: async () => ({
    status: 'available',
    snapshot: { accessToken: 'contract-test-access-token', tokenGeneration: 0 },
  }),
  refreshAfterUnauthorized: async () => ({ status: 'unavailable' }),
  recoverTrustedUnauthorized: async () => ({ status: 'auth-session' }),
}

describe('POST /v1/auth/callback contract', () => {
  it('sends POST /v1/auth/callback with Bearer auth and { locale }', async () => {
    const requests: HttpRequest[] = []
    const transport: HttpTransport = {
      request: async (request) => {
        requests.push(request)
        return { status: 200, body: { appuserKey: 1 } }
      },
    }
    const apiClient: ApiClient = createApiClient({
      transport,
      authRecovery: stubAuthRecovery,
      operationScope: createSessionOperationScope(),
    })

    const result = await provisionAppUser(apiClient, 'en')

    expect(result).toBe('provisioned')
    expect(requests).toHaveLength(1)
    expect(requests[0].method).toBe('POST')
    expect(requests[0].path).toBe('/v1/auth/callback')
    expect(requests[0].headers.Authorization).toMatch(/^Bearer /)
    expect(requests[0].body).toEqual({ locale: 'en' })
  })

  it.each([
    ['the same session', 'token-a', true, 2],
    ['another session, stored in between', 'token-b', true, 1],
    ['the same session, once the check was given up during the Play lookup', 'token-a', false, 1],
  ])('creates a new account only with %s', async (_case, secondToken, wantedAfterRead, sent) => {
    const requests: HttpRequest[] = []
    const transport: HttpTransport = {
      request: async (request) => {
        requests.push(request)
        return { status: 200, body: { outcome: requests.length === 1 ? 'new' : 'signup' } }
      },
    }
    let accessToken = 'token-a'
    let wanted = true
    const install = {
      claim: jest.fn(() => wanted),
      close: jest.fn(),
      isWanted: () => wanted,
      read: async () => {
        accessToken = secondToken
        wanted = wantedAfterRead
        return 'pageHome'
      },
    }
    const apiClient = createApiClient({
      transport,
      authRecovery: { ...stubAuthRecovery, getTokenSnapshot: async () => ({ status: 'available', snapshot: { accessToken, tokenGeneration: 0 } }) },
      operationScope: createSessionOperationScope(),
    })

    // Never `failed`, which would sign out whoever is signed in by now.
    await expect(provisionAppUser(apiClient, 'en', undefined, undefined, install)).resolves.toBe(sent === 2 ? 'provisioned' : 'unavailable')
    expect(requests).toHaveLength(sent)
    expect(install.close).toHaveBeenCalledTimes(sent - 1)
  })
})
