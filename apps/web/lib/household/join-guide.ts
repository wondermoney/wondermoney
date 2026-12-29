/** A single redirect across the full reload that clears the previous household's cache.
 * Keep even the opaque scope out of the URL. Only /join sees this short-lived cookie.
 */
export const JOIN_COOKIE = "wm-joined";
export const joinCookiePath = (locale: string) => `/${locale}/join`;
export const joinGuidePath = (locale: string) => `${joinCookiePath(locale)}?joined=1`;

export function isJoinScope(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

export function rememberJoin(locale: string, scope: unknown): string | null {
  if (!isJoinScope(scope)) return null;
  try {
    document.cookie = `${JOIN_COOKIE}=${scope}; Path=${joinCookiePath(locale)}; Max-Age=60; SameSite=Lax`;
    return joinGuidePath(locale);
  } catch {
    // A blocked cookie must never turn a completed join into a failed signup.
    return null;
  }
}

export function readJoinScope(): string | null {
  if (typeof document === "undefined") return null;
  try {
    const value = document.cookie.split("; ").find((cookie) => cookie.startsWith(`${JOIN_COOKIE}=`))?.split("=")[1];
    return isJoinScope(value) ? value : null;
  } catch {
    return null;
  }
}
