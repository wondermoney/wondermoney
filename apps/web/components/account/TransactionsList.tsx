"use client";

import { useTranslations } from "next-intl";

import {
  TransactionAmount,
  transactionDisplayAmount,
} from "@/components/account/TransactionAmount";
import { InstallmentBadge } from "@/components/installments/InstallmentBadge";
import { CategoryTile } from "@/components/ui/CategoryTile";
import { DateBlock } from "@/components/ui/DateBlock";
import { transactionTitle } from "@/lib/account/transaction-title";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { cn } from "@/lib/utils";
import { getCategoryLabel } from "@/lib/utils/categories";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";

/**
 * The latest transactions: the day, the category's tile, who it was with and
 * the amount. Money in is green with its plus; money out stays plain.
 */
export default function TransactionsList({
  transactions,
  limit = 8,
}: {
  transactions: Transaction[];
  limit?: number;
}) {
  const t = useTranslations();

  const recentTxs = transactions.slice(0, limit);

  return (
    <ul className="divide-border divide-y">
      {recentTxs.map((tx) => {
        const category = tx.appuserTransactionCategories?.[0];
        const { value } = transactionDisplayAmount(tx);

        return (
          <li
            key={tx.transactionKey}
            className="flex items-center gap-3 py-3 first:pt-0"
          >
            <DateBlock date={transactionDisplayDate(tx.transactionDate)} />
            <CategoryTile category={category} />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <p className="text-foreground truncate text-sm font-medium">
                  {transactionTitle(tx, t)}
                </p>
                <InstallmentBadge installment={tx.installment} />
              </div>
              <p className="text-muted-foreground truncate text-xs">
                {category
                  ? getCategoryLabel(t, category)
                  : t("uncategorized")}
              </p>
            </div>
            {/* With no exchange rate, the original amount in its own
                currency, marked as not converted. */}
            <TransactionAmount
              transaction={tx}
              signed
              className={cn(
                "shrink-0 font-mono text-sm",
                value !== null && value > 0
                  ? "text-success-text"
                  : "text-foreground",
              )}
            />
          </li>
        );
      })}
    </ul>
  );
}
