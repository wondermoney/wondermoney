/**
 * The currency a report's amounts are in, as the response names it: the viewer's own, or for budget
 * vs actual the budget's. Never guessed from the household's accounts, whose first one may belong to
 * a member who keeps another currency. Null until the report has loaded, and from an older API that
 * does not name it, so the amounts read as plain numbers rather than carrying a symbol they may not
 * be in.
 */
export function reportCurrencyCode(response: { completeness?: { currencyCode: string }; currencyCode?: string } | undefined): string | null {
  return response?.completeness?.currencyCode ?? response?.currencyCode ?? null
}
