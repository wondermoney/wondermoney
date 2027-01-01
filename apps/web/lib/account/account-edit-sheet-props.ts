import type { Account } from "@/lib/api/account/useAccounts";

/** What the edit sheet needs to know of an account, wherever it opens: the list or its own page. */
export function accountEditSheetProps(
  account: Pick<
    Account,
    | "accountKey"
    | "accountName"
    | "accountType"
    | "creditCard"
    | "isJoint"
    | "myAccess"
    | "source"
  >,
) {
  return {
    accountKey: account.accountKey,
    // An account with no name starts empty, not with the "Unknown" label shown for it.
    accountName: account.accountName ?? "",
    isOwner: account.myAccess === "owner",
    isJoint: account.isJoint === true,
    creditCard: account.creditCard ?? null,
    cardChangesDates:
      account.source === "open_banking" &&
      account.accountType !== "CREDIT_CARD",
  };
}
