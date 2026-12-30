import {
  captureAnalyticsEvent,
  createAnalytics,
  disabledAnalytics,
  featureScreens,
  initAnalytics,
  isAnalyticsCaptureApproved,
  isAnalyticsInstalled,
  resetAnalytics,
  POSTHOG_HOST,
  setAnalyticsEnabled,
  setAnalyticsIdentity,
  type AnalyticsClientPort,
} from './analytics'

const fakeClient = () => {
  const capture = jest.fn()
  const identify = jest.fn()
  const reset = jest.fn()
  const optOut = jest.fn()
  const optIn = jest.fn()
  const setPersonProperties = jest.fn()
  return { port: { capture, identify, setPersonProperties, reset, optOut, optIn } as AnalyticsClientPort, capture, identify, setPersonProperties, reset, optOut, optIn }
}

const ACCOUNT_ID = 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a'

describe('analytics allowlist boundary', () => {
  afterEach(() => resetAnalytics())

  it('accepts every allowlisted event with exactly its approved properties', () => {
    const { port, capture } = fakeClient()
    const analytics = createAnalytics({ environment: 'local', client: port })

    analytics.capture('onboarding_completed')
    analytics.capture('bank_connection_started', { provider: 'simplefin' })
    analytics.capture('feedback_submitted', { category: 'bug' })
    analytics.capture('feature_screen_viewed', { screen: 'portfolio_detail' })

    // Each with the app, surface and environment every event carries (a local build is development).
    const tags = { app: 'wondermoney', environment: 'development', surface: 'mobile' }
    expect(capture.mock.calls).toEqual([
      ['onboarding_completed', tags],
      ['bank_connection_started', { provider: 'simplefin', ...tags }],
      ['feedback_submitted', { category: 'bug', ...tags }],
      ['feature_screen_viewed', { screen: 'portfolio_detail', ...tags }],
    ])
  })

  it('refuses anything outside the ADR allowlist at compile time', () => {
    const { port } = fakeClient()
    const analytics = createAnalytics({ environment: 'local', client: port })

    // @ts-expect-error event names are a closed set; adding one means editing the ADR first
    analytics.capture('account_transaction_add', { amount: 1000 })
    // @ts-expect-error web captures this with an email; mobile has no such event
    analytics.capture('user_identified', { email: 'a@b.co' })
    // @ts-expect-error the provider enum is closed
    analytics.capture('bank_connection_started', { provider: 'plaid' })
    // @ts-expect-error no extra property may ride along on an approved event
    analytics.capture('bank_connection_started', { provider: 'simplefin', userId: 'user_1' })
    // @ts-expect-error the server records sign-ins; the app never sends them
    analytics.capture('sign_in_completed', { provider: 'email' })
    // @ts-expect-error the server records accounts; the app never sends them
    analytics.capture('first_account_created', { method: 'manual' })
    // @ts-expect-error events approved with no properties take none
    analytics.capture('onboarding_completed', { userId: 'user_1' })
    // @ts-expect-error bank connection steps deliberately carry no institution
    analytics.capture('bank_connection_started', { institution: 'Revolut' })
    // @ts-expect-error screens are identifiers, never raw paths with IDs in them
    analytics.capture('feature_screen_viewed', { screen: '/portfolio/abc123' })
    // @ts-expect-error the feedback message never leaves the mail channel
    analytics.capture('feedback_submitted', { category: 'bug', message: 'it broke' })
  })

  it('exposes capture and the account identity only: no alias, group, traits or free-form capture', () => {
    const { port } = fakeClient()
    const analytics = createAnalytics({ environment: 'staging', client: port })

    expect(Object.keys(analytics)).toEqual(['capture', 'setIdentity'])
    expect(analytics).not.toHaveProperty('identify')
    expect(analytics).not.toHaveProperty('alias')
    expect(analytics).not.toHaveProperty('group')
    expect(analytics).not.toHaveProperty('register')
    expect(analytics).not.toHaveProperty('reset')
    expect(Object.isFrozen(analytics)).toBe(true)
  })

  it('pins the single approved ingest host', () => {
    expect(POSTHOG_HOST).toBe('https://e.wonder.money')
  })
})

describe('isAnalyticsCaptureApproved', () => {
  it('approves local, staging, and production', () => {
    expect(isAnalyticsCaptureApproved('local')).toBe(true)
    expect(isAnalyticsCaptureApproved('staging')).toBe(true)
    expect(isAnalyticsCaptureApproved('production')).toBe(true)
  })

  it.each(['prod', 'preview', 'test', '', 'LOCAL', 'staging '])('refuses %p', (environment) => {
    expect(isAnalyticsCaptureApproved(environment)).toBe(false)
  })
})

describe('createAnalytics', () => {
  it('reaches the client in production, an approved environment', () => {
    const { port, capture } = fakeClient()

    const analytics = createAnalytics({ environment: 'production', client: port })
    analytics.capture('feedback_submitted', { category: 'bug' })

    expect(capture).toHaveBeenCalledWith('feedback_submitted', { category: 'bug', app: 'wondermoney', environment: 'production', surface: 'mobile' })
  })

  it("says a staging build's events are staging's", () => {
    const { port, capture } = fakeClient()

    createAnalytics({ environment: 'staging', client: port }).capture('onboarding_completed')

    expect(capture).toHaveBeenCalledWith('onboarding_completed', { app: 'wondermoney', environment: 'staging', surface: 'mobile' })
  })

  it('never reaches the client outside an approved environment', () => {
    const { port, capture } = fakeClient()

    const analytics = createAnalytics({ environment: 'preview', client: port })
    analytics.capture('feedback_submitted', { category: 'bug' })
    analytics.capture('onboarding_completed')

    expect(capture).not.toHaveBeenCalled()
    expect(analytics).toBe(disabledAnalytics)
  })

  it('is inert without a client', () => {
    const analytics = createAnalytics({ environment: 'local', client: null })
    expect(analytics.capture('onboarding_completed')).toBeUndefined()
  })
})

describe('initAnalytics', () => {
  afterEach(() => resetAnalytics())

  it('captures nothing until it is installed', () => {
    const { port, capture } = fakeClient()
    captureAnalyticsEvent('onboarding_completed')
    expect(capture).not.toHaveBeenCalled()

    initAnalytics({ config: { environment: 'local', apiKey: 'phc_test' }, createClient: () => port })
    captureAnalyticsEvent('onboarding_completed')

    expect(capture).toHaveBeenCalledWith('onboarding_completed', { app: 'wondermoney', environment: 'development', surface: 'mobile' })
  })

  it('passes the validated key straight to the client factory', () => {
    const { port } = fakeClient()
    const createClient = jest.fn(() => port)

    initAnalytics({ config: { environment: 'staging', apiKey: 'phc_key' }, createClient })

    expect(createClient).toHaveBeenCalledWith({ apiKey: 'phc_key', superProperties: { app: 'wondermoney', environment: 'staging', surface: 'mobile' } })
  })

  it('never constructs a client for an unapproved environment', () => {
    const createClient = jest.fn(() => fakeClient().port)

    const analytics = initAnalytics({
      config: { environment: 'preview', apiKey: 'phc_key' },
      createClient,
    })

    expect(createClient).not.toHaveBeenCalled()
    expect(analytics).toBe(disabledAnalytics)
  })

  it('never constructs a client when the environment could not be validated', () => {
    const createClient = jest.fn(() => fakeClient().port)

    const analytics = initAnalytics({ config: undefined, createClient })

    expect(createClient).not.toHaveBeenCalled()
    expect(analytics).toBe(disabledAnalytics)
  })
})

describe('featureScreens', () => {
  it('is a closed set of identifiers, never paths', () => {
    for (const screen of featureScreens) {
      expect(screen).toMatch(/^[a-z][a-z0-9_]*$/)
    }
    expect(new Set(featureScreens).size).toBe(featureScreens.length)
  })
})

describe('the account identity', () => {
  afterEach(() => resetAnalytics())

  it("identifies the person with their account's id once, and goes anonymous once when it is taken away", () => {
    const { port, identify, reset } = fakeClient()
    initAnalytics({ config: { environment: 'production', apiKey: 'phc_key' }, createClient: () => port })

    setAnalyticsIdentity(null)
    setAnalyticsIdentity(ACCOUNT_ID)
    setAnalyticsIdentity(ACCOUNT_ID)
    setAnalyticsIdentity(null)
    setAnalyticsIdentity(null)

    expect(identify.mock.calls).toEqual([[ACCOUNT_ID]])
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('never identifies with anything but an account id: no email, no name, no other id', () => {
    const { port, identify } = fakeClient()
    const analytics = createAnalytics({ environment: 'production', client: port })

    for (const value of ['person@example.com', 'Person Name', ACCOUNT_ID.toUpperCase(), '42']) analytics.setIdentity(value)

    expect(identify).not.toHaveBeenCalled()
  })

  it('identifies nobody outside an approved environment', () => {
    const { port, identify } = fakeClient()
    const analytics = createAnalytics({ environment: 'preview', client: port })

    analytics.setIdentity(ACCOUNT_ID)

    expect(identify).not.toHaveBeenCalled()
  })
})

describe('the onboarding goals person property', () => {
  afterEach(() => resetAnalytics())

  it('sets the chosen goals on the identified person, and nothing else on anyone', () => {
    const { port, capture, setPersonProperties } = fakeClient()
    const analytics = createAnalytics({ environment: 'production', client: port })
    analytics.setIdentity(ACCOUNT_ID)

    analytics.capture('onboarding_completed')
    analytics.capture('feature_screen_viewed', { screen: 'portfolio_detail' })
    analytics.capture('onboarding_goals_selected', { goals: ['credit_card', 'budget'] })

    expect(setPersonProperties.mock.calls).toEqual([[{ onboarding_goals: ['credit_card', 'budget'] }]])
    expect(capture).toHaveBeenLastCalledWith('onboarding_goals_selected', {
      goals: ['credit_card', 'budget'],
      app: 'wondermoney',
      environment: 'production',
      surface: 'mobile',
    })
  })

  it('sets nothing on an anonymous person, and keeps nothing for whoever is identified next', () => {
    const { port, setPersonProperties } = fakeClient()
    const analytics = createAnalytics({ environment: 'production', client: port })

    analytics.capture('onboarding_goals_selected', { goals: ['spending'] })
    analytics.setIdentity(ACCOUNT_ID)

    expect(setPersonProperties).not.toHaveBeenCalled()
  })

  it('sets nothing while analytics is off', () => {
    const { port, capture, setPersonProperties } = fakeClient()
    initAnalytics({ config: { environment: 'production', apiKey: 'phc_key' }, createClient: () => port, enabled: false })

    setAnalyticsIdentity(ACCOUNT_ID)
    captureAnalyticsEvent('onboarding_goals_selected', { goals: ['spending'] })

    expect(capture).not.toHaveBeenCalled()
    expect(setPersonProperties).not.toHaveBeenCalled()
  })
})

describe('the usage analytics switch', () => {
  afterEach(() => resetAnalytics())
  const config = { environment: 'production', apiKey: 'phc_key' }

  it('does not send review activity with usage off or on a server without analytics', () => {
    const { port, capture } = fakeClient()
    for (const installed of [undefined, config]) {
      initAnalytics({ config: installed, createClient: () => port, enabled: !installed })
      captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'weekly_review', action: 'shown' })
      captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'monthly_review', action: 'completed' })
    }
    expect(capture).not.toHaveBeenCalled()
  })

  it('sends a discarded portfolio file only with consent and only as a format and kind', () => {
    const { port, capture } = fakeClient()
    initAnalytics({ config, createClient: () => port, enabled: false })
    const cancel = () => captureAnalyticsEvent('import_cancelled', { kind: 'portfolio', format: 'broker_csv' })
    cancel()
    expect(capture).not.toHaveBeenCalled()
    setAnalyticsEnabled(true)
    cancel()
    setAnalyticsEnabled(false)
    cancel()
    expect(capture.mock.calls).toEqual([['import_cancelled', { kind: 'portfolio', format: 'broker_csv', app: 'wondermoney', environment: 'production', surface: 'mobile' }]])
  })

  it('gates statement failure diagnostics with the same usage analytics choice', () => {
    const { port, capture } = fakeClient()
    initAnalytics({ config, createClient: () => port, enabled: false })
    const failure = { kind: 'transactions', format: 'statement', step: 'upload', phase: 'presign', reason: 'verification_required' } as const
    captureAnalyticsEvent('import_failed', failure)
    expect(capture).not.toHaveBeenCalled()
    setAnalyticsEnabled(true)
    captureAnalyticsEvent('import_failed', failure)
    expect(capture.mock.calls).toEqual([['import_failed', { ...failure, app: 'wondermoney', environment: 'production', surface: 'mobile' }]])
    setAnalyticsEnabled(false)
    captureAnalyticsEvent('import_failed', failure)
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('never constructs a client at launch when the device has analytics turned off', () => {
    const createClient = jest.fn(() => fakeClient().port)

    initAnalytics({ config, createClient, enabled: false })
    captureAnalyticsEvent('onboarding_completed')
    setAnalyticsIdentity(ACCOUNT_ID)

    expect(createClient).not.toHaveBeenCalled()
    expect(isAnalyticsInstalled()).toBe(true)
  })

  it('builds the client when the person turns analytics on after such a launch', () => {
    const { port, capture } = fakeClient()
    const createClient = jest.fn(() => port)
    initAnalytics({ config, createClient, enabled: false })

    setAnalyticsEnabled(true)
    captureAnalyticsEvent('onboarding_completed')

    expect(createClient).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledWith('onboarding_completed', { app: 'wondermoney', environment: 'production', surface: 'mobile' })
  })

  it('never replays a mail handoff or a rating request made with analytics off', () => {
    const { port, capture } = fakeClient()
    initAnalytics({ config, createClient: () => port })
    setAnalyticsEnabled(false)
    captureAnalyticsEvent('feedback_submitted', { category: 'bug' })
    captureAnalyticsEvent('rating_prompt_requested')
    setAnalyticsEnabled(true)
    expect(capture).not.toHaveBeenCalled()

    captureAnalyticsEvent('rating_prompt_requested')
    expect(capture.mock.calls).toEqual([['rating_prompt_requested', { app: 'wondermoney', environment: 'production', surface: 'mobile' }]])
  })

  it('goes anonymous and stops every capture when turned off, and resumes when turned back on', () => {
    const { port, capture, identify, reset, optOut, optIn } = fakeClient()
    const createClient = jest.fn(() => port)
    initAnalytics({ config, createClient })
    setAnalyticsIdentity(ACCOUNT_ID)

    setAnalyticsEnabled(false)
    captureAnalyticsEvent('onboarding_completed')
    setAnalyticsIdentity(ACCOUNT_ID)

    expect(capture).not.toHaveBeenCalled()
    expect(identify).toHaveBeenCalledTimes(1)
    // The reset first: PostHog's reset would clear an opt-out made before it.
    expect(reset.mock.invocationCallOrder[0]).toBeLessThan(optOut.mock.invocationCallOrder[0] ?? 0)

    setAnalyticsEnabled(true)
    captureAnalyticsEvent('onboarding_completed')
    setAnalyticsIdentity(ACCOUNT_ID)

    expect(optIn).toHaveBeenCalledTimes(1)
    expect(createClient).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledWith('onboarding_completed', { app: 'wondermoney', environment: 'production', surface: 'mobile' })
    expect(identify).toHaveBeenCalledTimes(2)
  })

  it('changes nothing where analytics is not installed', () => {
    const createClient = jest.fn(() => fakeClient().port)
    initAnalytics({ config: { environment: 'preview', apiKey: 'phc_key' }, createClient })

    setAnalyticsEnabled(true)

    expect(createClient).not.toHaveBeenCalled()
    expect(isAnalyticsInstalled()).toBe(false)
  })
})
