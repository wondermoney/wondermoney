"use client";

import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

export function useAccountCreationAccess() {
  const { viewer, canWrite } = useHouseholdWriteAccess();
  return { viewer, canAddAccount: canWrite };
}
