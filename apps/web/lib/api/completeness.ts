/**
 * Whether a total could include every row it covers. Amounts are summed in
 * the user's currency; a row with no exchange rate for its currency has no
 * amount there, so it is left out of the total and counted here instead.
 * Sent by the reports, the dashboard cash flow and the budget months.
 */
export interface AmountsCompleteness {
  currencyCode: string;
  isComplete: boolean;
  unconvertedTransactions: number;
  /** The currencies of the rows left out (dashboard and budgets). */
  unconvertedCurrencies?: string[];
}

/**
 * One completeness for several totals in the same currency (each holding's
 * cost, say): whole only when each is, with the rows left out added up.
 * Undefined when none was sent.
 */
export function combineCompleteness(
  parts: readonly (AmountsCompleteness | undefined)[],
): AmountsCompleteness | undefined {
  const sent = parts.filter(
    (part): part is AmountsCompleteness => part !== undefined,
  );
  const first = sent[0];
  if (!first) return undefined;
  const currencies = [
    ...new Set(sent.flatMap((part) => part.unconvertedCurrencies ?? [])),
  ].sort();
  return {
    currencyCode: first.currencyCode,
    isComplete: sent.every((part) => part.isComplete),
    unconvertedTransactions: sent.reduce(
      (sum, part) => sum + part.unconvertedTransactions,
      0,
    ),
    unconvertedCurrencies: currencies,
  };
}
