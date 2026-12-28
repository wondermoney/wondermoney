/**
 * When the app may ask for a store rating (#2089), as plain functions of what is known.
 *
 * It follows both stores' guidance. Apple: ask only after engagement, never at launch, during
 * onboarding or in the middle of a task, and leave a week or two between requests
 * (https://developer.apple.com/design/human-interface-guidelines/ratings-and-reviews). Google: no
 * question before the prompt, no button that opens it, and not often
 * (https://developer.android.com/guide/playcore/in-app-review). Both decide on their own whether
 * the prompt shows and never say, so nothing here assumes that it did.
 */

/** Different days the app has to have been opened on. */
export const OPENED_DAYS_NEEDED = 3
/** Apple asks for "at least a week or two" between requests, and releases can be closer than that. */
export const DAYS_BETWEEN_REQUESTS = 14

/** The last time the system was asked to show the prompt. */
export type RatingRequest = Readonly<{ version: string; day: string }>

export type RatingFacts = Readonly<{
  openedDays: number
  /** A bank sync or an import has brought data. */
  broughtData: boolean
  /** `null` when this phone never asked, `unreadable` when that is not known. */
  lastRequest: RatingRequest | null | 'unreadable'
  /** The installed app's version; `null` when the build does not say. */
  version: string | null
  /** Today on the phone's calendar (`YYYY-MM-DD`). */
  today: string
}>

const DAY_MS = 24 * 60 * 60 * 1000

export function isRatingDue({ openedDays, broughtData, lastRequest, version, today }: RatingFacts): boolean {
  if (!broughtData || openedDays < OPENED_DAYS_NEEDED || version === null || lastRequest === 'unreadable') return false
  if (lastRequest === null) return true
  if (lastRequest.version === version) return false
  // A day that does not read compares as NaN, which is never enough.
  return (Date.parse(today) - Date.parse(lastRequest.day)) / DAY_MS >= DAYS_BETWEEN_REQUESTS
}

/** What is on the screen, and whose. Everything unknown counts against asking. */
export type RatingMoment = Readonly<{
  /** Home is the screen in front, not one under a form or another page. */
  homeInFront: boolean
  /** Home shows the household's figures and nothing on it is loading. */
  settled: boolean
  /** Home says that something went wrong: a failed load, a bank connection that needs attention. */
  trouble: boolean
  /** The app is in the foreground. */
  appActive: boolean
  /** The account is the shared demo; `undefined` while that is not known. */
  demo: boolean | undefined
  /** Onboarding is behind them; false while that is not known. */
  onboarded: boolean
  /** The example data is open. */
  inExample: boolean
  /** A sheet or a menu is open. */
  overlayOpen: boolean
  /**
   * The app lock is on; `null` while that is not known. Someone who turned it on is not asked: the
   * store's prompt can count as leaving the app (on Android it is another activity), so the lock
   * would close under it.
   */
  appLock: boolean | null
}>

export function isQuietMoment(moment: RatingMoment): boolean {
  return moment.homeInFront
    && moment.settled
    && !moment.trouble
    && moment.appActive
    && moment.demo === false
    && moment.onboarded
    && !moment.inExample
    && !moment.overlayOpen
    && moment.appLock === false
}
