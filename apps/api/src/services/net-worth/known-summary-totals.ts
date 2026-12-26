import type { NetWorthRowType, NetWorthSummary } from '@service/net-worth/net-worth.service';

/** Whether the summary counts something with a known value, so that its net worth says something. */
export function hasKnownValue({ assets, rows, unsupportedCurrencies }: Pick<NetWorthSummary, 'assets' | 'rows' | 'unsupportedCurrencies'>): boolean {
  // Only a portfolio has a row when it could not be valued; one valued in part is worth something.
  return rows.filter((row) => row.countedInAccountId == null).length > unsupportedCurrencies.portfolios || assets.portfolios !== 0;
}

/**
 * Today's total of each kind, null when the summary counts something of it and none of that is known. The summary
 * itself says zero there, since installed apps read its totals as numbers.
 */
export function knownSummaryTotals({ assets, liabilities, rows, unsupportedCurrencies }: Pick<NetWorthSummary, 'assets' | 'liabilities' | 'rows' | 'unsupportedCurrencies'>): Record<NetWorthRowType, null | number> {
  const known = (kind: NetWorthRowType, total: number): null | number => {
    const counted = rows.filter((row) => row.type === kind && row.countedInAccountId == null).length;
    // Only a portfolio keeps its row when it could not be valued; one valued in part is worth something.
    const valued = kind === 'portfolios' ? counted - unsupportedCurrencies.portfolios : counted;
    return unsupportedCurrencies[kind] > 0 && valued <= 0 && total === 0 ? null : total;
  };
  return {
    accounts: known('accounts', assets.accounts),
    loans: known('loans', liabilities.loans),
    manualAssets: known('manualAssets', assets.manualAssets),
    portfolios: known('portfolios', assets.portfolios),
  };
}
