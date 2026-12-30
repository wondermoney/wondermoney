import * as Sentry from "@sentry/nextjs";
import { NextRequest, NextResponse } from "next/server";

import {
  FROM_DEMO_PARAM,
  LANDING_SOURCE_PARAM,
  LANDING_VISITOR_PARAM,
  REFERRER_CLASS_PARAM,
  SIGNUP_VISITOR_PARAM,
} from "@/lib/analytics/landing-source";
import { SIGNUP_COMPLETION_QUERY_PARAMS } from "@/lib/analytics/signup";
import api from "@/lib/api/api";
import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";
import { getServerApiUrl } from "@/lib/api/server-api-url";
import {
  buildLocalizedAuthErrorPath,
  buildLocalizedCheckEmailPath,
  buildSafeAuthOrigin,
  resolveAuthLocale,
} from "@/lib/auth/auth-error-redirect";
import { withKnownLocale } from "@/lib/auth/callback-locale";
import { getSafeNextPath, withNextParam } from "@/lib/auth/safe-next-path";
import { expireBetterAuthCookies } from "@/lib/auth/stale-session";
import { isJoinScope, JOIN_COOKIE, joinCookiePath, joinGuidePath } from "@/lib/household/join-guide";
import { SIGNUP_FLOW_PARAM } from "@/lib/onboarding/signup-goal";

type AuthCallbackResponse = {
  joinScope?: string;
  outcome?: "demo" | "login" | "signup";
  method?: string;
};

type BetterAuthSession = {
  session: Record<string, unknown>;
  user: Record<string, unknown>;
};

function shouldMarkAuthCompleteSignup(callbackResult?: AuthCallbackResponse) {
  return (
    callbackResult?.outcome === undefined || callbackResult.outcome === "signup"
  );
}

// Mirrors the authoritative session check in `lib/auth/server-auth.ts`'s
// `requireServerAuth`, but returns null on a missing/invalid session instead
// of redirecting — this route needs to distinguish "no session yet" (most
// likely a pending 2FA challenge) from "session confirmed" itself.
async function fetchBetterAuthSession(
  cookieHeader: string,
): Promise<BetterAuthSession | null> {
  const response = await fetch(`${getServerApiUrl()}/api/auth/get-session`, {
    headers: { cookie: cookieHeader },
    cache: "no-store",
  });

  if (!response.ok) return null;

  const data = (await response
    .json()
    .catch(() => null)) as BetterAuthSession | null;

  if (!data?.session || !data.user) return null;

  return data;
}

async function completeAuth(request: NextRequest) {
  const locale = resolveAuthLocale(
    request.nextUrl.pathname.split("/")[1] ?? "",
  );
  const safeOrigin = buildSafeAuthOrigin(request.nextUrl.origin);
  const fallbackErrorUrl = new URL(
    buildLocalizedAuthErrorPath(locale),
    request.url,
  );

  if (!safeOrigin) {
    Sentry.captureMessage(
      "Missing NEXT_PUBLIC_APP_URL for auth complete redirects",
      {
        level: "error",
        extra: {
          locale,
          pathname: request.nextUrl.pathname,
        },
      },
    );

    return {
      errorUrl: fallbackErrorUrl,
      ok: false as const,
      successUrl: new URL(`/${locale}/auth/mfa`, request.url),
    };
  }

  const errorUrl = new URL(buildLocalizedAuthErrorPath(locale), safeOrigin);
  // `next` comes from the Google callbackURL LoginForm built. Validate against
  // the configured origin, never the request's, and never log it.
  const next = getSafeNextPath(
    request.nextUrl.searchParams.get("next"),
    safeOrigin,
  );
  const mfaUrl = new URL(withNextParam(`/${locale}/auth/mfa`, next), safeOrigin);
  const successUrl = new URL(next ?? `/${locale}`, safeOrigin);
  successUrl.searchParams.delete(SIGNUP_FLOW_PARAM);
  // Markers on `next` itself would let a crafted link fake a signup event.
  for (const param of SIGNUP_COMPLETION_QUERY_PARAMS) {
    successUrl.searchParams.delete(param);
  }

  const cookieHeader = request.headers.get("cookie") ?? "";
  // A household invite carried through single sign-on (OidcSignInButton); the API checks it
  // against the signed-in address and ignores it for an existing account.
  const inviteToken = request.nextUrl.searchParams.get("invite") || undefined;
  // The website page a Google signup came from. SignupForm adds it to the callback URL only
  // with the app's analytics consent; the API drops any value that is not a route id.
  const landingSource =
    request.nextUrl.searchParams.get(LANDING_SOURCE_PARAM) || undefined;
  // Where the visitor came to the website from, under the same consent; the API keeps only a
  // known class.
  const referrerClass =
    request.nextUrl.searchParams.get(REFERRER_CLASS_PARAM) || undefined;
  // The website visitor's PostHog id, under the same consent; the API links it to a new account.
  const landingVisitorId =
    request.nextUrl.searchParams.get(LANDING_VISITOR_PARAM) || undefined;
  // The signup page's own PostHog id, under the app's consent (SignupForm), so the page's
  // `signup_started` joins the new account; the API keeps only an anonymous visitor's id.
  const signupVisitorId =
    request.nextUrl.searchParams.get(SIGNUP_VISITOR_PARAM) || undefined;
  const fromDemo =
    request.nextUrl.searchParams.get(FROM_DEMO_PARAM) === "1"
      ? true
      : undefined;

  let session: BetterAuthSession | null;
  try {
    session = await fetchBetterAuthSession(cookieHeader);
  } catch (error) { // no-excuse-ok: catch -- HTTP boundary normalizes the session check
    Sentry.captureException(error);
    return { errorUrl, ok: false as const, successUrl };
  }

  if (!session) {
    // No full session yet — better-auth deletes the credential session and
    // issues a short-lived two-factor cookie instead when a 2FA challenge is
    // pending, so this is the expected state for a Google sign-in that still
    // needs a TOTP code. Route there; MfaForm's verify call fails cleanly if
    // there's no actual challenge pending.
    // STAGING-VERIFY: confirm this is the only way a Google OAuth completion
    // reaches here without a full session.
    return { errorUrl, ok: true as const, successUrl: mfaUrl };
  }

  try {
    const { data: callbackResult } = await withKnownLocale(
      locale,
      (sentLocale) =>
        api.post<AuthCallbackResponse>(
          "/v1/auth/callback",
          {
            ...(fromDemo ? { fromDemo } : {}),
            inviteToken,
            landingSource,
            landingVisitorId,
            locale: sentLocale,
            ...(next ? { next } : {}),
            referrerClass,
            signupVisitorId,
          },
          {
            baseURL: getServerApiUrl(),
            // The API refuses a cookie-authenticated POST without an allowed
            // Origin (csrf-origin.ts). A browser would send one; this request is
            // the web server's own, so it states the app origin the API expects.
            headers: { Cookie: cookieHeader, Origin: safeOrigin },
          },
        ),
    );

    const flow = request.nextUrl.searchParams.get(SIGNUP_FLOW_PARAM);
    if (
      callbackResult?.outcome === "signup" &&
      !inviteToken &&
      flow &&
      /^[a-f0-9-]{36}$/u.test(flow)
    ) {
      if (!next) successUrl.pathname = `/${locale}/onboarding/account`;
      successUrl.searchParams.set(SIGNUP_FLOW_PARAM, flow);
    }
    if (shouldMarkAuthCompleteSignup(callbackResult)) {
      successUrl.searchParams.set("signup_completed", "1");
      successUrl.searchParams.set(
        "signup_method",
        callbackResult?.method ?? "oauth",
      );
      successUrl.searchParams.set("signup_source", "auth_complete");
    }

    if (isJoinScope(callbackResult?.joinScope)) {
      const guide = new URL(joinGuidePath(locale), safeOrigin);
      for (const param of SIGNUP_COMPLETION_QUERY_PARAMS) {
        const value = successUrl.searchParams.get(param);
        if (value) guide.searchParams.set(param, value);
      }
      return { cookiePath: joinCookiePath(locale), errorUrl, ok: true as const, scope: callbackResult.joinScope, successUrl: guide };
    }
    return { errorUrl, ok: true as const, successUrl };
  } catch (error) { // no-excuse-ok: catch -- HTTP boundary normalizes callback failures
    if (getApiErrorCode(error) === API_ERROR_CODE.ACCOUNT_RECONNECT_EMAIL_UNVERIFIED) {
      const checkEmail = withNextParam(buildLocalizedCheckEmailPath(locale), next);
      return { clearProvisionalCookies: true, errorUrl: new URL(checkEmail, safeOrigin), ok: false as const, successUrl };
    }
    Sentry.captureException(error);

    return { errorUrl, ok: false as const, successUrl };
  }
}

export async function GET(request: NextRequest) {
  const result = await completeAuth(request);

  const response = NextResponse.redirect(result.ok ? result.successUrl : result.errorUrl);
  if (result.scope) {
    response.cookies.set(JOIN_COOKIE, result.scope, { maxAge: 60, path: result.cookiePath, sameSite: "lax" });
  }
  if (result.clearProvisionalCookies) expireBetterAuthCookies(request, response);
  return response;
}
