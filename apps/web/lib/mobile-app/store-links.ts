export interface MobileStoreLinks {
  appStore: string;
  googlePlay: string;
}

/** Both official listings must be configured on this web server. */
export function mobileStoreLinks(
  env: Record<string, string | undefined>,
): MobileStoreLinks | null {
  const apple = URL.parse(env.APP_STORE_URL ?? "");
  const google = URL.parse(env.PLAY_STORE_URL ?? "");
  if (
    apple?.protocol !== "https:" ||
    apple.host !== "apps.apple.com" ||
    apple.username ||
    apple.password ||
    !/\/id\d+\/?$/u.test(apple.pathname) ||
    google?.protocol !== "https:" ||
    google.host !== "play.google.com" ||
    google.username ||
    google.password ||
    google.pathname !== "/store/apps/details" ||
    !google.searchParams.get("id")?.trim()
  ) {
    return null;
  }
  return { appStore: apple.href, googlePlay: google.href };
}
