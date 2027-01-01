import { act, renderHook } from '@testing-library/react-native'

import { pairingCookieStorageKey } from '@/lib/auth/pairing'

import { usePairing } from './use-pairing'

const mockServerSwitch = {
  // The build's default; the QR points at another server.
  apiBaseUrl: 'https://default.example.test',
  switchServer: jest.fn(),
  usesDefaultServer: true,
}

jest.mock('@/components/providers/server-switch-provider', () => ({
  useServerSwitch: () => mockServerSwitch,
}))

const instance = {
  apiVersion: 1,
  features: {
    ai: { assistant: false, csvMapping: false, enrichment: false, monthlyStory: false, ocr: false },
    bankSync: false,
    contactForm: false,
    email: false,
    fileStorage: false,
    marketData: false,
  },
  minAppVersion: null,
  name: 'WonderMoney',
  signupMode: 'open',
}

const jsonResponse = (body: unknown, status = 200) =>
  ({ json: () => Promise.resolve(body), ok: status >= 200 && status < 300, status }) as Response

const payload = { code: 'abcdefghijklmnop', server: 'https://api.example.test' }

function fetchFor(pairStatus: number, pairBody: unknown) {
  return jest.fn((input: string | URL | Request) => {
    const url = String(input)
    if (url.endsWith('/v1/instance')) return Promise.resolve(jsonResponse(instance))
    return Promise.resolve(jsonResponse(pairBody, pairStatus))
  }) as typeof fetch
}

const storageSpy = () => ({ setItem: jest.fn(() => Promise.resolve()) })

describe('usePairing', () => {
  beforeEach(() => {
    mockServerSwitch.switchServer.mockReset()
    mockServerSwitch.switchServer.mockResolvedValue(undefined)
  })

  it('holds a code for confirmation without fetching, storing or switching', async () => {
    const storage = storageSpy()
    const fetchImpl = fetchFor(201, {
      session: { cookieName: 'better-auth.session_token', cookieValue: 'token.signature', expiresAt: '2026-01-08T00:00:00.000Z' },
    })
    const { result } = await renderHook(() => usePairing({ appVersion: '1.0.2', fetchImpl, storage }))

    await act(async () => {
      result.current.request(payload)
    })

    expect(result.current.pending).toEqual(payload)
    expect(result.current.status).toBe('idle')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(mockServerSwitch.switchServer).not.toHaveBeenCalled()
  })

  it('stores the session cookie before switching servers, once the code is confirmed', async () => {
    const calls: string[] = []
    const storage = {
      setItem: jest.fn(() => {
        calls.push('store')
        return Promise.resolve()
      }),
    }
    mockServerSwitch.switchServer.mockImplementation(() => {
      calls.push('switch')
      return Promise.resolve()
    })
    const fetchImpl = fetchFor(201, {
      session: { cookieName: 'better-auth.session_token', cookieValue: 'token.signature', expiresAt: '2026-01-08T00:00:00.000Z' },
    })
    const { result } = await renderHook(() => usePairing({ appVersion: '1.0.2', fetchImpl, storage }))

    await act(async () => {
      result.current.request(payload)
    })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.confirm()
    })

    expect(outcome).toBe('paired')
    expect(calls).toEqual(['store', 'switch'])
    expect(storage.setItem).toHaveBeenCalledWith(
      pairingCookieStorageKey('https://api.example.test'),
      expect.stringContaining('token.signature'),
    )
    expect(mockServerSwitch.switchServer).toHaveBeenCalledWith('https://api.example.test')
    expect(result.current.pending).toBeNull()
    expect(result.current.status).toBe('paired')
  })

  it('drops a code on cancel, fetching, storing and switching nothing', async () => {
    const storage = storageSpy()
    const fetchImpl = fetchFor(201, {
      session: { cookieName: 'better-auth.session_token', cookieValue: 'token.signature', expiresAt: '2026-01-08T00:00:00.000Z' },
    })
    const { result } = await renderHook(() => usePairing({ appVersion: '1.0.2', fetchImpl, storage }))

    await act(async () => {
      result.current.request(payload)
    })
    await act(async () => {
      result.current.cancel()
    })

    expect(result.current.pending).toBeNull()
    expect(result.current.status).toBe('idle')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(mockServerSwitch.switchServer).not.toHaveBeenCalled()
  })

  it('does not switch servers when the code is refused', async () => {
    const storage = storageSpy()
    const fetchImpl = fetchFor(404, { code: 'pairing_code_invalid' })
    const { result } = await renderHook(() => usePairing({ appVersion: '1.0.2', fetchImpl, storage }))

    await act(async () => {
      result.current.request(payload)
    })
    await act(async () => {
      expect(await result.current.confirm()).toBe('invalid-code')
    })

    expect(storage.setItem).not.toHaveBeenCalled()
    expect(mockServerSwitch.switchServer).not.toHaveBeenCalled()
    expect(result.current.status).toBe('invalid-code')
  })

  it('reports an unreachable server without storing anything', async () => {
    const storage = storageSpy()
    const fetchImpl: typeof fetch = jest.fn(() => Promise.reject(new Error('offline')))
    const { result } = await renderHook(() => usePairing({ appVersion: '1.0.2', fetchImpl, storage }))

    await act(async () => {
      result.current.request(payload)
    })
    await act(async () => {
      expect(await result.current.confirm()).toBe('unreachable')
    })

    expect(storage.setItem).not.toHaveBeenCalled()
  })
})
