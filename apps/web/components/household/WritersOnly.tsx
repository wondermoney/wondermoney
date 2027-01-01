"use client";

import type { ReactNode } from "react";

import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

/**
 * Controls that change what the household shares, for the people who may. Until the household has
 * loaded they hold their place but can't be seen, focused or read out, so nothing is offered too
 * early and nothing moves when they appear.
 */
export function WritersOnly({ children }: { children: ReactNode }) {
  const { canWrite, checking } = useHouseholdWriteAccess();
  if (canWrite) return children;
  if (!checking) return null;
  return (
    <span style={{ display: "contents", visibility: "hidden" }}>{children}</span>
  );
}
