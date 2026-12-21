const mockCapture = jest.fn()
const mockConstructor = jest.fn()
const mockIdentify = jest.fn()
const mockSetPersonProperties = jest.fn()
const mockReset = jest.fn()
const mockOptOut = jest.fn(async () => undefined)
const mockOptIn = jest.fn(async () => undefined)
const mockRegister = jest.fn(async (_properties: Record<string, unknown>) => undefined)
const mockPersisted = new Map<string, unknown>()

jest.mock('posthog-react-native', () => ({
  __esModule: true,
  PostHogPersistedProperty: { Queue: 'queue' },
  default: class {
    setPersistedProperty = (key: string, value: unknown) => {
      mockPersisted.set(key, value)
    }
    capture = mockCapture
    identify = mockIdentify
    setPersonProperties = mockSetPersonProperties
    reset = mockReset
    optOut = mockOptOut
    optIn = mockOptIn
    register = mockRegister
    constructor(apiKey: string, options: Record<string, unknown>) {
      mockConstructor(apiKey, options)
    }
  },
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createPostHogAnalyticsClient } = require('./posthog-analytics-client') as typeof import('./posthog-analytics-client')

describe('createPostHogAnalyticsClient', () => {
  beforeEach(() => {
    mockCapture.mockReset()
    mockConstructor.mockReset()
    mockIdentify.mockReset()
    mockSetPersonProperties.mockReset()
    mockReset.mockReset()
    mockRegister.mockClear()
  })

  it('sends to the approved EU host with every unapproved capture surface switched off', () => {
    createPostHogAnalyticsClient({ apiKey: 'phc_key' })

    expect(mockConstructor).toHaveBeenCalledWith('phc_key', {
      host: 'https://e.wonder.money',
      captureAppLifecycleEvents: false,
      enableSessionReplay: false,
      disableSurveys: true,
      disableRemoteFeatureFlags: true,
      preloadFeatureFlags: false,
      sendFeatureFlagEvent: false,
      personProfiles: 'identified_only',
      persistence: 'memory',
      flushInterval: 10_000,
    })
  })

  it('forwards an allowlisted capture unchanged', () => {
    const client = createPostHogAnalyticsClient({ apiKey: 'phc_key' })

    client.capture('feedback_submitted', { category: 'bug' })

    expect(mockCapture).toHaveBeenCalledWith('feedback_submitted', { category: 'bug' })
  })

  it('forwards a list property, and the person properties it is given, as plain lists', () => {
    const client = createPostHogAnalyticsClient({ apiKey: 'phc_key' })
    const goals = Object.freeze(['credit_card', 'budget'] as const)

    client.capture('onboarding_goals_selected', { goals })
    client.setPersonProperties({ onboarding_goals: goals })

    expect(mockCapture).toHaveBeenCalledWith('onboarding_goals_selected', { goals: ['credit_card', 'budget'] })
    expect(mockSetPersonProperties).toHaveBeenCalledWith({ onboarding_goals: ['credit_card', 'budget'] })
  })

  it('identifies with the id alone, never with person properties, and resets', () => {
    const client = createPostHogAnalyticsClient({ apiKey: 'phc_key' })

    client.identify('d429ca40-d20c-4c37-bfbd-f1dbaeced27a')
    client.reset()

    expect(mockIdentify.mock.calls).toEqual([['d429ca40-d20c-4c37-bfbd-f1dbaeced27a']])
    expect(mockReset).toHaveBeenCalledTimes(1)
    expect(Object.keys(client)).toEqual(['capture', 'identify', 'setPersonProperties', 'reset', 'optOut', 'optIn'])
    expect(client).not.toHaveProperty('alias')
    expect(Object.isFrozen(client)).toBe(true)
  })

  it('registers the app, surface and environment, so the SDK\'s own $identify carries them, again after a reset', () => {
    const superProperties = { app: 'wondermoney', environment: 'production', surface: 'mobile' }
    const client = createPostHogAnalyticsClient({ apiKey: 'phc_key', superProperties })

    expect(mockRegister).toHaveBeenCalledWith(superProperties)
    client.reset()
    expect(mockRegister).toHaveBeenCalledTimes(2)
    expect(mockRegister).toHaveBeenLastCalledWith(superProperties)
  })

  it('opts the SDK out and back in when the person switches usage analytics off and on', () => {
    const client = createPostHogAnalyticsClient({ apiKey: 'phc_key' })

    client.optOut()
    client.optIn()

    expect(mockOptOut).toHaveBeenCalledTimes(1)
    expect(mockOptIn).toHaveBeenCalledTimes(1)
  })

  it('drops the events waiting to be sent when analytics are turned off', () => {
    const client = createPostHogAnalyticsClient({ apiKey: 'phc_key' })
    mockPersisted.set('queue', [{ message: { event: 'feature_screen_viewed' } }])

    client.optOut()

    expect(mockPersisted.get('queue')).toBeNull()
    expect(mockOptOut).toHaveBeenCalled()
  })
})
