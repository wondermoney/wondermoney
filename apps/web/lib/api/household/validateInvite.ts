import { useQuery } from "@tanstack/react-query";

import api from "../api";
import type { GrantableHouseholdRole } from "./types";

/** What the public invite lookup tells the /join page before any account exists. */
export interface InviteValidation {
  email: string;
  expiresAt: string;
  householdName?: null | string;
  inviterName: null | string;
  /** Absent from an API older than roles, whose invites were all member invites. */
  role?: GrantableHouseholdRole;
}

/**
 * An invite link as the /join page reads it: `valid` with the invite, `invalid` (unknown, used,
 * revoked or expired: the API answers 400), or `unavailable` (a rate limit, an outage), which
 * says nothing about the invite itself.
 */
export type InviteLink =
  | { invite: InviteValidation; status: "valid" }
  | { status: "invalid" }
  | { status: "unavailable" };

export interface InviteReader {
  get: (url: string) => Promise<{ data: unknown }>;
}

const statusOf = (error: unknown) =>
  (error as { response?: { status?: unknown } } | undefined)?.response?.status;

/**
 * Reads an invite through the public API lookup, keyed only by its token, to greet the invitee,
 * name the household and the role, and lock the email before any account exists. It runs in the
 * invitee's browser, never on the web server: the API limits this lookup per address, and a
 * server-side read would put every invitee on the web server's one budget.
 */
export async function validateInvite(
  token: string,
  client: InviteReader = api,
): Promise<InviteLink> {
  try {
    const { data } = await client.get(
      `/v1/household/invites/validate?token=${encodeURIComponent(token)}`,
    );
    if (!data || typeof (data as { email?: unknown }).email !== "string") {
      return { status: "unavailable" };
    }
    return { invite: data as InviteValidation, status: "valid" };
  } catch (error) {
    return statusOf(error) === 400
      ? { status: "invalid" }
      : { status: "unavailable" };
  }
}

/**
 * The /join page's read of its invite, once per page view and again on "Try again". Its key sits
 * outside `householdQueryKeys.all`, so accepting the invite (which refreshes the household) does
 * not read the now-used invite again and show it as invalid.
 */
export function useInviteLink(token: string) {
  return useQuery({
    queryFn: () => validateInvite(token),
    queryKey: ["household-invite-link", token],
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: Infinity,
  });
}
