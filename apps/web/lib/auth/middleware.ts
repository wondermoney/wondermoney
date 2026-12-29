import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

import { routing } from "@/i18n/routing";

import { getSafeNextPath } from "./safe-next-path";
import {
  BETTER_AUTH_COOKIE_PREFIX,
  expireBetterAuthCookies,
  isSessionExpiredLogin,
} from "./stale-session";

/**
 * Optimistic, UX-only session gate. better-auth's session cookie is opaque
 * (not a JWT), so it cannot be verified from the Edge without asking the
 * better-auth server. This only checks that a session cookie is *present* —
 * no network call — to avoid flashing protected UI before the authoritative
 * check in `lib/auth/server-auth.ts` runs. Never treat this as authorization.
 *
 * `response` is next-intl's answer to the same request (`proxy.ts`).
 */
export async function updateSession(
  request: NextRequest,
  response: NextResponse,
) {
  // next-intl answers an address without a language (or with one in another case, `/PT`) with a
  // redirect to the localised address: the cookie's language, then the browser's, then English.
  // Reading that path back keeps this gate from choosing a language of its own. Only the path: the
  // host stays the one that was asked for.
  const url = request.nextUrl.clone();
  const localisedAddress = response.headers.get("location");
  if (localisedAddress) {
    const { pathname, search } = new URL(localisedAddress, request.url);
    url.pathname = pathname;
    url.search = search;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const hasLocalePrefix =
    segments.length > 0 && routing.locales.includes(segments[0]);
  // Only an address next-intl cannot decode still has no language here.
  const locale = hasLocalePrefix ? segments[0] : routing.defaultLocale;
  const pathAfterLocale = hasLocalePrefix
    ? `/${segments.slice(1).join("/")}`
    : url.pathname;

  // Abort early if we're on the oauth callback route
  if (pathAfterLocale.startsWith("/auth/callback")) {
    return response;
  }

  const hasSessionCookie = Boolean(
    getSessionCookie(request, { cookiePrefix: BETTER_AUTH_COOKIE_PREFIX }),
  );

  // The authoritative server check rejected this cookie and sent the browser
  // here. Expire it and show the login page; treating it as signed in
  // would bounce straight back into the app and loop.
  if (hasSessionCookie && isSessionExpiredLogin(url, pathAfterLocale)) {
    expireBetterAuthCookies(request, response);
    return response;
  }

  const isLoggedIn = hasSessionCookie;

  const isAuthRoute =
    pathAfterLocale === "/auth" || pathAfterLocale.startsWith("/auth/");
  // Household invite-accept (B5): reachable while logged out (to sign up) AND
  // while logged in (to confirm joining with the existing account), so it's
  // excluded from the logged-out gate but NOT bounced when logged in.
  const isJoinRoute =
    pathAfterLocale === "/join" || pathAfterLocale.startsWith("/join/");
  // The pivot-announcement banner (PivotBanner) links to /faq for logged-out
  // visitors too, so it must stay reachable without a session or the click
  // just redirect-loops into login.
  const isFaqRoute =
    pathAfterLocale === "/faq" || pathAfterLocale.startsWith("/faq/");
  // First-run setup of a new server: signed out by definition. The sign-in and sign-up pages
  // send visitors there while the server has no account (they ask the API; this gate never does),
  // and the page sends them back to sign in once it has one.
  const isSetupRoute =
    pathAfterLocale === "/setup" || pathAfterLocale.startsWith("/setup/");
  // A notification email's unsubscribe link: its token is the authority, so it works signed out
  // and signed in alike, in any browser the email is opened in.
  const isUnsubscribeRoute = pathAfterLocale === "/unsubscribe";
  // The share-preview image (`app/[locale]/opengraph-image.tsx`) of public pages such as an
  // invite link: it holds the translated headline, the logo and the public instance name, and
  // reads no session, so crawlers fetch it signed out.
  const isOgImageRoute = pathAfterLocale === "/opengraph-image";

  // Preserve any cookies next-intl set on the routing response when we swap
  // in a redirect. No auth cookies are refreshed here — better-auth sessions
  // are managed by the API, so there is nothing to copy on that front.
  const copyResponseCookies = (target: NextResponse) => {
    response.cookies
      .getAll()
      .forEach(({ name, value, ...options }) =>
        target.cookies.set(name, value, options),
      );
  };

  // Redirect if user is logged in and trying to access the login/signup page
  if (
    isLoggedIn &&
    (pathAfterLocale.startsWith("/auth/login") ||
      pathAfterLocale.startsWith("/auth/signup"))
  ) {
    // Already signed in (e.g. a second tab): honour a safe `next` instead of
    // dropping the user on the home page.
    const next = getSafeNextPath(url.searchParams.get("next"), url.origin);
    const signedInResponse = NextResponse.redirect(
      new URL(next ?? `/${locale}`, url.origin),
    );
    copyResponseCookies(signedInResponse);
    return signedInResponse;
  }

  // Redirect if user is not logged in and trying to access a protected page
  if (
    !isLoggedIn &&
    !isAuthRoute &&
    !isJoinRoute &&
    !isFaqRoute &&
    !isSetupRoute &&
    !isUnsubscribeRoute &&
    !isOgImageRoute
  ) {
    // Only `next` rides on the login URL: the page's own query string goes
    // inside it, so /en/accounts?tab=x comes back with its tab. Readers
    // validate it with getSafeNextPath before redirecting anywhere.
    const loginRedirectUrl = url.clone();
    loginRedirectUrl.pathname = `/${locale}/auth/login`;
    loginRedirectUrl.search = "";
    loginRedirectUrl.hash = "";
    // The bare landing page needs no `next`, unless its query asks for
    // something (`/en?start=import`, which the activation email links).
    const isLandingPage = pathAfterLocale === "/" || pathAfterLocale === "";
    if (!isLandingPage) {
      loginRedirectUrl.searchParams.set(
        "next",
        `/${locale}${pathAfterLocale}${url.search}`,
      );
    } else if (url.search) {
      loginRedirectUrl.searchParams.set("next", `/${locale}${url.search}`);
    }
    const redirectResponse = NextResponse.redirect(loginRedirectUrl);
    copyResponseCookies(redirectResponse);
    return redirectResponse;
  }

  return response;
}
