/**
 * The page a link from an email or the mobile app opened for one thing, before the person's first
 * run: `FirstRunOnboardingRedirectGate` leaves it alone until they move on to another page. Kept for
 * the person in this tab's session storage, as the card that opens the thing takes the parameter out
 * of the address, and a reload or signing in again must not send them into the first run instead.
 */
const storageKey = (userId: string) => `wm:first-run:opened-link:${userId}`;

export function keepOpenedLinkPage(userId: string, pathname: string): void {
  try {
    window.sessionStorage.setItem(storageKey(userId), pathname);
  } catch {
    // Storage blocked: the page still stays for as long as it is not loaded again.
  }
}

export function isOpenedLinkPage(userId: string, pathname: string): boolean {
  try {
    return window.sessionStorage.getItem(storageKey(userId)) === pathname;
  } catch {
    return false;
  }
}

/** They moved on: from now on the first run starts wherever they go. */
export function forgetOpenedLinkPage(userId: string): void {
  try {
    window.sessionStorage.removeItem(storageKey(userId));
  } catch {
    // Storage blocked: nothing was kept.
  }
}
