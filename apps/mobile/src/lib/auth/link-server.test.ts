import * as SecureStore from 'expo-secure-store'

import { bindTokenToServer, linkToken } from './link-server'

const mockKeychain = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItem: jest.fn((key: string) => mockKeychain.get(key) ?? null),
  setItem: jest.fn((key: string, value: string) => { mockKeychain.set(key, value) }),
}))
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { HEX: 'hex' },
  digestStringAsync: async (_algorithm: string, value: string) => (
    jest.requireActual<typeof import('node:crypto')>('node:crypto').createHash('sha256').update(value).digest('hex')
  ),
}))

const A = 'https://a.example.test'
const B = 'https://b.example.test'
const TOKEN = 'invite-token-0123456789abcdef'
const DAY = 24 * 60 * 60 * 1000

describe('the server a link belongs to', () => {
  beforeEach(() => mockKeychain.clear())
  afterEach(() => jest.useRealTimers())

  it('is the first one it was seen on, until it is tapped on another', async () => {
    expect(await bindTokenToServer(TOKEN, A, 'replayable')).toBe(true)
    expect(await bindTokenToServer(TOKEN, B, 'replayable')).toBe(false)
    expect(await bindTokenToServer(TOKEN, `${A}/`, 'replayable')).toBe(true)

    expect(await bindTokenToServer(TOKEN, B, 'tapped')).toBe(true)
    expect(await bindTokenToServer(TOKEN, B, 'replayable')).toBe(true)
    expect(await bindTokenToServer(TOKEN, A, 'replayable')).toBe(false)
  })

  it('is kept without the token itself', async () => {
    await bindTokenToServer(TOKEN, A, 'tapped')
    const stored = [...mockKeychain.values()].join()
    expect(stored).toContain(A)
    expect(stored).not.toContain(TOKEN)
  })

  it('is forgotten once no server would still take the token', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') })
    await bindTokenToServer(TOKEN, A, 'tapped')
    jest.setSystemTime(Date.now() + 8 * DAY)
    expect(await bindTokenToServer(TOKEN, B, 'replayable')).toBe(false)
    jest.setSystemTime(Date.now() + 30 * DAY)
    await bindTokenToServer('another', B, 'tapped')
    expect([...mockKeychain.values()].join()).not.toContain(A)
  })

  it('keeps the record small, dropping the oldest', async () => {
    for (let link = 0; link < 40; link += 1) await bindTokenToServer(`token-${link}`, `https://server-${link}.a-rather-long-name.example.test:8443`, 'tapped')
    expect(await bindTokenToServer('token-39', A, 'replayable')).toBe(false)
    expect([...mockKeychain.values()].join().length).toBeLessThan(2048)
  })

  it.each([
    ['read', () => jest.mocked(SecureStore.getItem).mockImplementationOnce(() => { throw new Error('locked') })],
    ['understood', () => mockKeychain.set('wondermoney.linkServers', 'not json')],
    ['written', () => jest.mocked(SecureStore.setItem).mockImplementationOnce(() => { throw new Error('full') })],
  ])('refuses the link when the record cannot be %s', async (_case, breakIt) => {
    breakIt()
    expect(await bindTokenToServer(TOKEN, A, 'replayable')).toBe(false)
  })

  it('reads the token of an invite and of a password reset only', () => {
    expect(linkToken('wondermoney://join?token=abc')).toBe('abc')
    expect(linkToken('wondermoney://reset-password?token=def')).toBe('def')
    expect(linkToken('wondermoney://goals?token=ghi')).toBeNull()
    expect(linkToken(null)).toBeNull()
  })
})
