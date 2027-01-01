"use client";

import { useState } from "react";

import { useHouseholdWriteAccess } from "./useHouseholdWriteAccess";

/**
 * Whether a form that `open` asks for shows. `allowed` is asked when it opens and not again: someone
 * who may only look by the time a refresh answers keeps what they typed, and the refused save says
 * why. A link that opens a form waits here until it is known that the person may use it.
 */
export function useStaysOpen(open: boolean, allowed: boolean): boolean {
  const [shown, setShown] = useState(false);
  const next = open && (shown || allowed);
  if (next !== shown) setShown(next);
  return next;
}

/** `useStaysOpen` for a form that changes what the household shares. */
export function useWriterForm(open: boolean): boolean {
  return useStaysOpen(open, useHouseholdWriteAccess().canWrite);
}
