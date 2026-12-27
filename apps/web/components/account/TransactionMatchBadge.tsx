"use client";

import { Copy } from "lucide-react";
import { useTranslations } from "next-intl";

import { badgeVariants } from "@/components/ui/badge";
import { matchTransactionTitle } from "@/lib/account/transaction-match";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { cn } from "@/lib/utils";

/** "Possible match" on an entry the bank may have sent too; opens the two side by side. */
export function TransactionMatchBadge({
  transaction,
  onCompare,
  className,
}: {
  transaction: Transaction;
  onCompare: () => void;
  className?: string;
}) {
  const t = useTranslations("transactionMatch");
  const suggestion = transaction.matchSuggestion;
  if (!suggestion) return null;
  return (
    <button
      type="button"
      data-inline
      aria-label={t("badge-label", {
        name: matchTransactionTitle(suggestion) ?? "—",
      })}
      className={cn(
        badgeVariants({ variant: "secondary" }),
        "text-warning-text h-5 shrink-0 gap-1 rounded-full px-2 text-xs font-medium",
        className,
      )}
      onClick={(event) => {
        event.stopPropagation();
        onCompare();
      }}
    >
      <Copy className="size-3" aria-hidden />
      {t("badge")}
    </button>
  );
}
