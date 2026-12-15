import type { QueryClient } from "@tanstack/react-query";

import {
  invalidateAccounts,
  invalidateNetWorth,
  invalidateSpendingTotals,
} from "@/lib/utils/queryInvalidation";

/** What the account edit sheet saved, whether or not a later step failed. */
export interface AccountEditSaved {
  /** The name (and, when it changed, the joint flag) went through. */
  account: boolean;
  /** The joint flag was among what went through. */
  joint: boolean;
  /** Who sees and edits the account. */
  sharing: boolean;
  /** Each member's share of the balance. */
  ownership: boolean;
}

/**
 * One refresh for everything the account edit sheet saved, so no query is fetched twice:
 *
 * - sharing moves what every list, total and detail shows, so everything an account feeds;
 * - the joint flag moves who the spending belongs to, so every spending total (net worth too);
 * - ownership moves each member's net worth, today and over time;
 * - anything else: the accounts list (name, card settings), this account and its statements.
 */
export async function refreshAfterAccountEdit(
  qc: QueryClient,
  accountKey: number | string,
  saved: AccountEditSaved,
) {
  const statements = qc.invalidateQueries({
    queryKey: ["credit-card-statements", accountKey],
  });
  if (saved.sharing) {
    await Promise.all([statements, invalidateAccounts(qc)]);
    return;
  }
  await Promise.all([
    statements,
    qc.invalidateQueries({ queryKey: ["accounts"], exact: true }),
    qc.invalidateQueries({ queryKey: ["account", accountKey] }),
    saved.account && saved.joint
      ? invalidateSpendingTotals(qc)
      : saved.ownership
        ? invalidateNetWorth(qc)
        : undefined,
  ]);
}
