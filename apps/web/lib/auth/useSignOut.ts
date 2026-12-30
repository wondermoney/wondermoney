"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { usePostHog } from "posthog-js/react";

import { signOutOnPurpose } from "@/lib/auth/sign-out-state";

/**
 * Signs out and then opens `destination` (the sign-in page, or sign-up from the demo).
 * The cache is dropped first so no query refetches against the closing session; a query that
 * still does answers 401, which is not reported (`signOutOnPurpose`). A failed sign-out is
 * logged and the navigation still happens. The navigation is a full page load, so Back cannot
 * restore the signed-in page from the router cache.
 */
export function useSignOut() {
  const queryClient = useQueryClient();
  const posthog = usePostHog();
  const locale = useLocale();

  return async (
    destination: "/auth/login" | "/auth/signup" | "/auth/signup?from_demo=1",
  ) => {
    await queryClient.cancelQueries();
    queryClient.removeQueries();
    await signOutOnPurpose().catch((signOutError: unknown) => {
      console.error("Error logging out", signOutError);
    });
    posthog.reset();
    window.location.assign(
      new URL(`/${locale}${destination}`, window.location.origin).toString(),
    );
  };
}
