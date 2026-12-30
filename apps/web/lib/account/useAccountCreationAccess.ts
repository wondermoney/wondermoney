"use client";

import useHousehold from "@/lib/api/household/useHousehold";
import { findMe } from "@/lib/household/permissions";

/**
 * First-run links can open a form as soon as Accounts renders. Wait for the
 * household before enabling creation, including for older APIs that return
 * a household without the caller's key. Only a known viewer gets viewer copy.
 */
export function useAccountCreationAccess() {
  const { data, isSuccess } = useHousehold();
  const viewer = data ? findMe(data, null)?.role === "viewer" : false;
  return { viewer, canAddAccount: isSuccess && !viewer };
}
