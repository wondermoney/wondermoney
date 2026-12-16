import type { ReportResponse } from "./types";

/**
 * The currency a report's amounts are in, as the response names it: the
 * viewer's own, or for budget vs actual the budget's. Never guessed from the
 * household's accounts, whose first one may belong to a member who keeps
 * another currency. Undefined until the report has loaded, and from an API
 * that does not name it, so the amount reads "currency unknown" rather than
 * carrying a symbol it may not be in.
 */
export function reportCurrencyCode(
  response:
    | Pick<ReportResponse<unknown>, "completeness" | "currencyCode">
    | undefined,
): string | undefined {
  return response?.completeness?.currencyCode ?? response?.currencyCode;
}
