"use client";

import useHousehold from "@/lib/api/household/useHousehold";

import { findMe } from "./permissions";

/** Wait for the household before showing shared writes. Legacy servers can
 * return the household without a viewer key. Account shares still apply. */
export function useHouseholdWriteAccess() {
  const { data, isSuccess } = useHousehold();
  const viewer = data ? findMe(data, null)?.role === "viewer" : false;
  return { viewer, canWrite: isSuccess && !viewer };
}
