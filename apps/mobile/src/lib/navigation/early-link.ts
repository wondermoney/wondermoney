/**
 * A page link tapped while the app is loading. Expo Router drops one that arrives before the
 * navigator is mounted, so `+native-intent` keeps it here and the root router follows it once the
 * app is ready (`features/root/use-early-link.ts`). Invites and password resets are not kept:
 * their hooks read the phone's last link themselves.
 */
let navigatorMounted = false
let signedOut = false
let pending: string | null = null
let held: string | null = null
let startLink: string | null = null
let heardLink: string | null = null
let startChecked = false

export function setNavigatorMounted(mounted: boolean): void {
  navigatorMounted = mounted
}

export function isNavigatorMounted(): boolean {
  return navigatorMounted
}

/** The screens someone signed out can open, by their first path segment (`features/root/root-router.tsx`). */
export const SIGNED_OUT_SCREENS: readonly string[] = ['welcome', 'sign-in', 'connect-server', 'sign-up', 'forgot-password', 'reset-password']

/** Whether the guards show the signed-out screens, for `+native-intent`, which runs outside React. */
export function setSignedOut(value: boolean): void {
  signedOut = value
}

export function isSignedOut(): boolean {
  return signedOut
}

/** The address Expo Router starts the app on. */
export function setStartLink(link: string): void {
  startLink = link
}

export function getStartLink(): string | null {
  return startLink
}

/**
 * The last link the phone announced while the app ran, so one a person tapped. A link it only
 * holds may be an old one: older Android builds may replay the original intent from Recents.
 */
export function setHeardLink(link: string | null): void {
  heardLink = link
}

export function wasHeard(link: string): boolean {
  return link === heardLink
}

/**
 * Whether `latest`, the phone's last link when the navigator first mounts, was tapped after Expo
 * Router read the start one and before it listened for more. Asked once: every later link has a
 * listener.
 */
export function wasMissedAtStart(latest: string | null): latest is string {
  if (startChecked) return false
  startChecked = true
  return latest !== null && startLink !== null && latest !== startLink
}

/** For tests: a new run of the app. */
export function resetEarlyLinks(): void {
  navigatorMounted = false
  signedOut = false
  pending = null
  held = null
  startLink = null
  heardLink = null
  startChecked = false
}

/** The last link tapped wins, one that is not a page included (`null`). */
export function setEarlyLink(link: string | null): void {
  pending = link
}

export function takeEarlyLink(): string | null {
  const link = pending
  pending = null
  return link
}

/** A page link tapped while the app lock covers the open page. It is followed after the unlock; as above, the last one wins. */
export function holdLink(link: string | null): void {
  held = link
}

export function takeHeldLink(): string | null {
  const link = held
  held = null
  return link
}
