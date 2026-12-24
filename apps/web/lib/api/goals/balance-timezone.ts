import { resolveViewerTimeZone } from "@/lib/reports/viewer-timezone";

/**
 * A goal write with the person's time zone when it enters a debt's balance: the API takes the
 * balance to include payments by day, and which day today is depends on where they are.
 */
export function withBalanceTimeZone<T extends { currentBalance?: number }>(
  body: T,
  timezone: string | undefined = resolveViewerTimeZone(),
): T & { timezone?: string } {
  return body.currentBalance !== undefined && timezone
    ? { ...body, timezone }
    : body;
}
