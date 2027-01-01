"use client";

import type { ReactNode } from "react";

import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useStaysOpen } from "@/lib/household/useStaysOpen";

/**
 * Controls that change what the household shares, for the people who may. Until the household has
 * loaded they hold their place but can't be seen, focused or read out, so nothing is offered too
 * early and nothing moves when they appear. `formOpen` says a form in here is in use, which then
 * stays until it closes, whoever may write meanwhile (`useStaysOpen`).
 */
export function WritersOnly({
  children,
  formOpen = false,
}: {
  children: ReactNode;
  formOpen?: boolean;
}) {
  const { canWrite, checking } = useHouseholdWriteAccess();
  const staysOpen = useStaysOpen(formOpen, canWrite);
  if (canWrite || staysOpen) return children;
  if (!checking) return null;
  return (
    <span style={{ display: "contents", visibility: "hidden" }}>{children}</span>
  );
}
