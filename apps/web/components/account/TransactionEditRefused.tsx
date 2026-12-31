import { roundDownToCurrency } from "@wondermoney/shared/budget-recurrence";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import type { TransactionEditRefusal } from "@/lib/account/transaction-edit-refusal";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

/** Why the transaction was not changed and what to do instead, beside the editor's Save. */
export function TransactionEditRefused({
  refusal,
  transaction,
}: {
  refusal: TransactionEditRefusal;
  transaction: Transaction;
}) {
  const t = useTranslations("transactionEditRefused");
  const formatCurrency = useFormatCurrency();
  const loan =
    refusal.key === "loan-repayment" ? transaction.loanRepayment : undefined;
  const loanKeys = [...new Set(loan ? (loan.loanKeys ?? [loan.loanKey]) : [])];
  // Of several loans one can be another member's, and which one refused is not said.
  const loanReason = loan?.loanNameHidden
    ? "loan-repayment-other"
    : loanKeys.length > 1
      ? "loan-repayment-several"
      : "loan-repayment";

  return (
    <div
      role="alert"
      className="border-border shrink-0 space-y-1 border-t px-4 pt-4 text-sm md:px-0 md:pb-4"
    >
      <p className="text-destructive-text">
        {refusal.key === "above-original"
          ? t("above-original", {
              // Rounded up, it would be refused again.
              amount: formatCurrency(
                roundDownToCurrency(
                  refusal.limit.amount,
                  refusal.limit.currency,
                ),
                refusal.limit.currency,
              ),
            })
          : t(refusal.key === "loan-repayment" ? loanReason : refusal.key)}
      </p>
      {/* Another member's loan cannot be opened. */}
      {loanKeys.length > 0 && !loan?.loanNameHidden ? (
        <Button asChild variant="link" className="h-auto p-0 max-sm:min-h-11">
          <Link
            href={loanKeys.length === 1 ? `/loans/${loanKeys[0]}` : "/loans"}
          >
            {t("open-loan", { count: loanKeys.length })}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
