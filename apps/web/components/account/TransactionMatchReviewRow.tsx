"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { DateBlock } from "@/components/ui/DateBlock";
import { matchTransactionTitle } from "@/lib/account/transaction-match";
import { getTransactionDisplayName } from "@/lib/account/transaction-review-groups";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

/** An entry in the review list that the bank may have sent too, with the bank's copy under it. */
export function TransactionMatchReviewRow({
  transaction,
  onCompare,
}: {
  transaction: Transaction;
  onCompare: () => void;
}) {
  const t = useTranslations();
  const formatShortDate = useFormatShortDate();
  const bank = transaction.matchSuggestion;
  if (!bank) return null;
  const name = getTransactionDisplayName(transaction, t);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-3">
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-3">
        <DateBlock date={transactionDisplayDate(transaction.transactionDate)} />
        <div className="min-w-0 space-y-1">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="text-muted-foreground truncate text-xs">
            {transaction.accountKey.accountName ?? t("unknown")}
          </p>
          <p className="text-muted-foreground text-xs">
            {t("transactionMatch.review-bank", {
              date: bank.transactionDate
                ? formatShortDate(transactionDisplayDate(bank.transactionDate))
                : "—",
              name: matchTransactionTitle(bank) ?? "—",
            })}
          </p>
        </div>
      </div>
      <div className="flex w-full shrink-0 items-center justify-between gap-4 sm:w-auto">
        <Amount
          value={transaction.settlementAmount}
          currency={transaction.settlementCurrencyKey.code}
          className="font-mono text-sm"
        />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-label={t("transactionMatch.compare-label", { name })}
          onClick={onCompare}
        >
          {t("transactionMatch.compare")}
        </Button>
      </div>
    </div>
  );
}
