import { useMutation, type UseMutationOptions } from "@tanstack/react-query";

import { rememberJoin } from "@/lib/household/join-guide";

import api from "../api";
import type { ApiError } from "../errors";

interface HouseholdAcceptClient {
  post: (url: string) => Promise<{ data: { joinScope?: string } | undefined }>;
}

/**
 * The explicit confirmation by a signed-in account: it leaves its current
 * household (which must hold no accounts or transactions) for the inviting one.
 */
export async function acceptHouseholdInvite(
  token: string,
  apiClient: HouseholdAcceptClient = api,
): Promise<string | undefined> {
  const { data } = await apiClient.post(
    `/v1/household/invites/${encodeURIComponent(token)}/accept?guide=1`,
  );
  return data?.joinScope;
}

/** Opens the guide or the app home with a full page load, so no cache from the old household survives. */
export function reloadIntoApp(locale: string, scope?: string): void {
  // A full load on purpose, not a router push: the shell and its providers
  // must start over in the new household.
  window.location.replace(
    new URL(rememberJoin(locale, scope) ?? `/${locale}`, window.location.origin).toString(),
  );
}

export function getAcceptHouseholdInviteMutationOptions(
  locale: string,
  apiClient: HouseholdAcceptClient = api,
  onJoined: (locale: string, scope?: string) => void = reloadIntoApp,
): UseMutationOptions<string | undefined, ApiError, string> {
  return {
    mutationFn: (token) => acceptHouseholdInvite(token, apiClient),
    scope: { id: "household" },
    // Every cached query belongs to the household the user just left.
    onSuccess: (scope) => onJoined(locale, scope),
  };
}

export default function useAcceptHouseholdInvite(locale: string) {
  return useMutation(getAcceptHouseholdInviteMutationOptions(locale));
}
