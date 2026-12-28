"use client";

import { useLocale } from "next-intl";
import { useEffect, useEffectEvent } from "react";

import { authClient } from "@/lib/auth/client";
import { signOutOnPurpose } from "@/lib/auth/sign-out-state";

import {
  BANK_KEY_STEP_PARAM,
  claimReopenAfterSignIn,
  type EnableBankingSetupStep,
  isSessionFreshForSetup,
  markReopenAfterSignIn,
  type ReopenAfterSignIn,
} from "./enable-banking-setup-steps";

/**
 * Signing in again for a change to the Enable Banking key, which needs a session from the last
 * 24 hours: sign out, go to the login page, and come back to this page, where `reopen` opens
 * itself again (`useReopenAfterSignIn`). With `setupStep`, for the setup opened on Home, it comes
 * back through the link that opens the setup at that step (`BANK_KEY_STEP_PARAM`) instead: Home has
 * no setup of its own to reopen while no key waits.
 */
export function useSignInAgain(): (
  reopen: ReopenAfterSignIn,
  setupStep?: EnableBankingSetupStep,
) => Promise<void> {
  const locale = useLocale();
  return async (reopen, setupStep) => {
    const search = new URLSearchParams(window.location.search);
    if (setupStep) search.set(BANK_KEY_STEP_PARAM, setupStep);
    else markReopenAfterSignIn(window.location.pathname, reopen);
    const query = search.toString();
    const next = `${window.location.pathname}${query ? `?${query}` : ""}`;
    await signOutOnPurpose().catch(() => undefined);
    const login = new URL(`/${locale}/auth/login`, window.location.origin);
    login.searchParams.set("next", next);
    window.location.assign(login.toString());
  };
}

/** Back from signing in again for `target` on this page: open it, once. */
export function useReopenAfterSignIn(
  target: ReopenAfterSignIn,
  open: () => void,
): void {
  const reopen = useEffectEvent(open);
  useEffect(() => {
    if (claimReopenAfterSignIn(window.location.pathname, target)) reopen();
  }, [target]);
}

/**
 * What a change to the key needs from the signed-in session: whether it is recent enough, and
 * whether the authenticator code is asked for up front.
 */
export function useSensitiveSession(): {
  sessionFresh: boolean;
  twoFactorEnabled: boolean;
} {
  const { data: session } = authClient.useSession();
  return {
    sessionFresh: isSessionFreshForSetup(session?.session?.createdAt),
    twoFactorEnabled: Boolean(session?.user?.twoFactorEnabled),
  };
}
