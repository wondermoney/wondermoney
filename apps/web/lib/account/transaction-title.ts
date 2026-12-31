import type { Transaction } from "@/lib/api/account/useTransactions";

import { isTransferType, transferDestinationName } from "./transaction-transfer";

type Translate = (key: string, values?: Record<string, string>) => string;

/**
 * What a transfer with no text of its own is called, or null for any other row. Made for display
 * and never stored. It names only the destination the API sent: that is null when the reader can't
 * see the account, and an incoming transfer never says where it came from.
 */
export function transferTitle(
  transaction: Pick<Transaction, "transactionTypeKey" | "transferDestination">,
  t: Translate,
): string | null {
  const type = transaction.transactionTypeKey?.name;
  if (!isTransferType(type)) return null;
  if (type === "TRANSFER_IN") return t("transferEdit.incoming");
  const destination = transaction.transferDestination;
  if (!destination) return t("transferEdit.outgoing");
  return t("transferEdit.badge-to", {
    name: transferDestinationName(
      destination,
      t("transferEdit.destination-unnamed-account"),
    ),
  });
}

/** A row's title: its merchant, else its description, else what kind of transfer it is; null when it has none. */
export function transactionTitle(
  transaction: Pick<
    Transaction,
    | "description"
    | "transactionMerchantKey"
    | "transactionTypeKey"
    | "transferDestination"
  >,
  t: Translate,
): string | null {
  return (
    transaction.transactionMerchantKey?.name?.trim() ||
    transaction.description?.trim() ||
    transferTitle(transaction, t)
  );
}
