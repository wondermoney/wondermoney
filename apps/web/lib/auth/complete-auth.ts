"use client";

import type { OnboardingGoal } from "@wondermoney/shared/onboarding-goals";

import { identifyNewAccount } from "@/lib/analytics/identify-new-account";
import { SIGNUP_COMPLETION_QUERY_PARAMS } from "@/lib/analytics/signup";
import api from "@/lib/api/api";
import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";
import { buildLocalizedCheckEmailPath } from "@/lib/auth/auth-error-redirect";
import { withKnownLocale } from "@/lib/auth/callback-locale";
import { setProvisioning } from "@/lib/auth/provisioning";
import { getSafeNextPath, withNextParam } from "@/lib/auth/safe-next-path";
import { signOutOnPurpose } from "@/lib/auth/sign-out-state";
import { rememberJoin } from "@/lib/household/join-guide";
import {
  rememberSignupGoal,
  SIGNUP_FLOW_PARAM,
} from "@/lib/onboarding/signup-goal";

export type AuthCallbackOutcome = "demo" | "login" | "signup";

export type AuthCallbackResponse = {
  readonly joinScope?: string;
  readonly method?: string;
  readonly outcome?: AuthCallbackOutcome;
};

export type AuthCallbackBody = {
  /** Whether the person initiated sign-up from the shared demo account. */
  readonly fromDemo?: boolean;
  /** Household invite token from `/join`; the API links the new user into the owner's tenant. */
  readonly inviteToken?: string;
  /** The website page the signup came from (`lib/analytics/landing-source.ts`), only with consent. */
  readonly landingSource?: string;
  /** The website visitor's PostHog id (`landing-source.ts`), only with consent; linked to a new account. */
  readonly landingVisitorId?: string;
  readonly locale?: string;
  /** Where the visitor came to the website from, a coarse class (`landing-source.ts`), only with consent. */
  readonly referrerClass?: string;
  /** The signup page's own PostHog id (`signup-visitor.ts`), only with consent; linked to a new account. */
  readonly signupVisitorId?: string;
};

const DEFAULT_SIGNUP_METHOD = "email";

function shouldTrackSignupCompletion(
  outcome: AuthCallbackOutcome | undefined,
): boolean {
  return outcome === undefined || outcome === "signup";
}

function buildPostAuthRedirectUrl(
  locale: string,
  signupSource: string,
  callbackResult: AuthCallbackResponse | undefined,
  next: string | null,
): string {
  const url = new URL(
    rememberJoin(locale, callbackResult?.joinScope) ?? next ?? `/${locale}`,
    window.location.origin,
  );
  url.searchParams.delete(SIGNUP_FLOW_PARAM);
  // Markers on `next` itself would let a crafted link fake a signup event.
  for (const param of SIGNUP_COMPLETION_QUERY_PARAMS) {
    url.searchParams.delete(param);
  }

  if (shouldTrackSignupCompletion(callbackResult?.outcome)) {
    url.searchParams.set("signup_completed", "1");
    url.searchParams.set(
      "signup_method",
      callbackResult?.method ?? DEFAULT_SIGNUP_METHOD,
    );
    url.searchParams.set("signup_source", signupSource);
  }

  return url.toString();
}

/**
 * Runs the post-session provisioning call (`POST /v1/auth/callback`,
 * authenticated via the better-auth session cookie — see the `withCredentials`
 * axios client in `lib/api/api.ts`) and navigates to the resulting
 * destination.
 *
 * Must only be called once a FULL better-auth session exists: after a
 * non-2FA email/social sign-in, an email sign-up, or a successful
 * `authClient.twoFactor.verifyTotp()`. Shared by LoginForm's non-2FA path,
 * SignupForm, and MfaForm's post-verify step to avoid duplicating the
 * provisioning + redirect logic.
 *
 * `next` is the `?next=` destination the user was originally headed to; it is
 * re-validated here and falls back to `/{locale}` when missing or unsafe.
 *
 * `accountId` is the signed-up account's id, from a signup form: when the API
 * says it created the account, analytics identify it before the page navigates
 * (`lib/analytics/identify-new-account.ts`).
 *
 * Until the call answers, requests that need the household wait (`lib/auth/provisioning.ts`).
 *
 * If an older account needs verification, signs out the provisional session and sends
 * the browser to the email instructions. Other failures return the original error.
 */
export async function completeAuthAndRedirect(
  locale: string,
  body: AuthCallbackBody,
  signupSource: string,
  next: string | null = null,
  options: {
    readonly accountId?: string;
    readonly signupGoal?: OnboardingGoal;
  } = {},
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  const safeNext = getSafeNextPath(next, window.location.origin);
  setProvisioning(true);
  try {
    const { data } = await withKnownLocale(locale, (sentLocale) =>
      api.post<AuthCallbackResponse | undefined>("/v1/auth/callback", {
        ...body,
        locale: sentLocale,
        ...(safeNext ? { next: safeNext } : {}),
      }),
    );
    let destination = safeNext;
    if (data?.outcome === "signup" && options.accountId) {
      identifyNewAccount(options.accountId);
      if (options.signupGoal && !body.inviteToken) {
        rememberSignupGoal(options.signupGoal, {
          accountId: options.accountId,
        });
        destination ??= `/${locale}/onboarding/account`;
      }
    }
    setProvisioning(false);
    window.location.assign(
      buildPostAuthRedirectUrl(locale, signupSource, data, destination),
    );
    return { ok: true };
  } catch (error) {
    // no-excuse-ok: catch -- best-effort rollback of the provisional session.
    try {
      await signOutOnPurpose();
    } catch {
      // Never mask the original provisioning error if rollback fails too.
    }
    if (
      getApiErrorCode(error) ===
      API_ERROR_CODE.ACCOUNT_RECONNECT_EMAIL_UNVERIFIED
    ) {
      window.location.assign(
        withNextParam(buildLocalizedCheckEmailPath(locale), safeNext),
      );
      return { ok: true };
    }
    return { error, ok: false };
  }
}
