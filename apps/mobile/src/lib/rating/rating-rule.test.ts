import { isQuietMoment, isRatingDue, type RatingFacts, type RatingMoment } from './rating-rule'

const due: RatingFacts = { openedDays: 3, broughtData: true, lastRequest: null, version: '1.2.0', today: '2026-12-28' }

describe('isRatingDue', () => {
  it('is due once a sync or an import brought data and the app was opened on three days', () => {
    expect(isRatingDue(due)).toBe(true)
  })

  it.each<[string, Partial<RatingFacts>]>([
    ['on the second day', { openedDays: 2 }],
    ['before any sync or import brought data', { broughtData: false }],
    ['when the version is not known', { version: null }],
    ['when the last request cannot be read', { lastRequest: 'unreadable' }],
    ['twice in one version, however long ago', { lastRequest: { version: '1.2.0', day: '2025-01-01' } }],
    ['again within two weeks, on a new version', { lastRequest: { version: '1.1.0', day: '2026-12-15' } }],
    ['when the last request is dated ahead (the clock was wrong)', { lastRequest: { version: '1.1.0', day: '2027-06-01' } }],
    ['when the last request has no readable day', { lastRequest: { version: '1.1.0', day: 'soon' } }],
  ])('is not due %s', (_when, facts) => {
    expect(isRatingDue({ ...due, ...facts })).toBe(false)
  })

  it('is due again on a new version two weeks later', () => {
    expect(isRatingDue({ ...due, lastRequest: { version: '1.1.0', day: '2026-12-14' } })).toBe(true)
  })
})

const quiet: RatingMoment = {
  homeInFront: true, settled: true, trouble: false, appActive: true, demo: false, onboarded: true, inExample: false, overlayOpen: false, appLock: false,
}

describe('isQuietMoment', () => {
  it('is Home in front, settled, with nothing over it', () => {
    expect(isQuietMoment(quiet)).toBe(true)
  })

  it.each<[string, Partial<RatingMoment>]>([
    ['another screen or a form is in front', { homeInFront: false }],
    ['Home is loading', { settled: false }],
    ['Home shows a problem', { trouble: true }],
    ['the app is in the background', { appActive: false }],
    ['it is the demo', { demo: true }],
    ['the account is not known yet', { demo: undefined }],
    ['onboarding is not finished', { onboarded: false }],
    ['the example data is open', { inExample: true }],
    ['a sheet or a menu is open', { overlayOpen: true }],
    ['the app lock is on', { appLock: true }],
    ['the app lock is not known yet', { appLock: null }],
  ])('is not one while %s', (_when, moment) => {
    expect(isQuietMoment({ ...quiet, ...moment })).toBe(false)
  })
})
