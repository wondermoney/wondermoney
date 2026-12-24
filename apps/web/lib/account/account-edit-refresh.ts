import type { QueryClient } from "@tanstack/react-query";

import { creditCardStatementsKey } from "@/lib/api/account/creditCardStatementsKeys";
import { creditCardSummariesRootKey } from "@/lib/api/account/creditCardSummariesKeys";
import { installmentPlansRootKey } from "@/lib/api/installment-plans/keys";
import {
  invalidateAccounts,
  invalidateNetWorth,
  invalidateSpendingOwners,
} from "@/lib/utils/queryInvalidation";

/** What the account edit sheet saved, whether or not a later step failed. */
export interface AccountEditSaved {
  /** The name (and, when it changed, the joint flag) went through. */
  account: boolean;
  /** A new closing or due day for the card went through. */
  cardCycle: boolean;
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
 * - the joint flag moves who the spending belongs to, so every total read per member (net worth too);
 * - ownership moves each member's net worth, today and over time;
 * - anything else: the accounts list (name, card settings), this account and its statements (a
 *   card's cycle sets them), and Home's credit cards (a card's name and cycle show there);
 * - a new card cycle also dates the card's installments, which the plans, the balance forecast and the
 *   bills calendar show.
 *
 * The first two refresh every card's statements and Home's cards with the transaction lists.
 */
export async function refreshAfterAccountEdit(
  qc: QueryClient,
  accountKey: number | string,
  saved: AccountEditSaved,
) {
  if (saved.sharing) {
    await invalidateAccounts(qc);
    return;
  }
  const spending = saved.account && saved.joint;
  await Promise.all([
    ...(spending
      ? []
      : [
          qc.invalidateQueries({ queryKey: creditCardStatementsKey(accountKey) }),
          qc.invalidateQueries({ queryKey: creditCardSummariesRootKey }),
        ]),
    ...(saved.cardCycle
      ? [
          installmentPlansRootKey,
          ["account-forecast"],
          ["recurring-occurrences"],
        ].map((queryKey) => qc.invalidateQueries({ queryKey }))
      : []),
    qc.invalidateQueries({ queryKey: ["accounts"], exact: true }),
    qc.invalidateQueries({ queryKey: ["account", accountKey] }),
    spending
      ? invalidateSpendingOwners(qc)
      : saved.ownership
        ? invalidateNetWorth(qc)
        : undefined,
  ]);
}
