"use client";

import { useLocale } from "next-intl";

/** The colon after a label. French sets a narrow no-break space before it. */
export function colonFor(locale: string): string {
  return locale.startsWith("fr") ? "\u202f:" : ":";
}

/** The sign after a percentage figure. French sets a no-break space before it. */
export function percentSignFor(locale: string): string {
  return locale.startsWith("fr") ? "\u00a0%" : "%";
}

export function Colon() {
  return colonFor(useLocale());
}

export function PercentSign() {
  return percentSignFor(useLocale());
}
