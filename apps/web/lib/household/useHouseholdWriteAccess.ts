"use client";

import useHousehold from "@/lib/api/household/useHousehold";

import { findMe } from "./permissions";

/**
 * The one rule for offering a change to what the household shares. A viewer reads it all and
 * changes none of it (every write answers 403 `household_read_only`), so wait for the household
 * before showing one: `canWrite` is false until it is known who is asking, and `checking` says
 * that is still loading (`WritersOnly` keeps the control's place meanwhile). A failed refresh
 * keeps the last answer. Once the first read has failed, the person is taken for a writer until an
 * answer says otherwise: nobody loses their buttons without a word, and `HouseholdReadOnlyNotifier`
 * explains a refusal. An API that does not say who the caller is leaves them a writer.
 * An account shared to view only still has its own rule, and the API stays the authority.
 */
export function useHouseholdWriteAccess() {
  // Not `isError`, which is false again during each new attempt.
  const { data, errorUpdateCount } = useHousehold();
  const viewer = data ? findMe(data, null)?.role === "viewer" : false;
  const checking = data === undefined && errorUpdateCount === 0;
  return { viewer, canWrite: !checking && !viewer, checking };
}
