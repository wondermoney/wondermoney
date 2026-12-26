"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { FirstTransactionsActions } from "@/components/account/FirstTransactionsActions";
import { useSampleTransactions } from "@/components/onboarding/tour-parts";
import { Button } from "@/components/ui/button";
import { PreviewBadge } from "@/components/ui/PreviewBadge";
import { PREVIEW_ACCOUNTS } from "@/lib/preview/sample-accounts";
import { useSampleMoney } from "@/lib/preview/useSampleMoney";
import { cn } from "@/lib/utils";

interface AccountsTransactionsEmptyStateProps {
  onAddAccount: () => void;
  onAddTransaction: () => void;
  /** Opens the statement import; with no account to write to there is nothing to import into. */
  onImport?: () => void;
  noAccounts?: boolean;
}

const AccountsTransactionsEmptyState: React.FC<
  AccountsTransactionsEmptyStateProps
> = ({ onAddAccount, onAddTransaction, onImport, noAccounts = false }) => {
  const t = useTranslations();
  const formatSample = useSampleMoney();
  const transactions = useSampleTransactions();
  // They are all in the sample current account, so the newest leaves its balance.
  const account = PREVIEW_ACCOUNTS[0]!;
  const rows = transactions.map((tx, index) => ({
    ...tx,
    balance: transactions
      .slice(0, index)
      .reduce((balance, newer) => balance - newer.amount, account.balance),
  }));

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {t("transactions")}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {noAccounts
              ? t("accounts-transactions-no-account-description")
              : t("accounts-transactions-empty-description")}
          </p>
        </div>
      </div>

      {/* Preview */}
      <div className="rounded-lg border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="text-sm font-medium text-foreground">
            {t("transactions")}
          </span>
          <PreviewBadge />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  {t("date")}
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  {t("account")}
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  {t("merchant")}
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  {t("category")}
                </th>
                <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">
                  {t("amount")}
                </th>
                <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">
                  {t("balance")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((tx) => (
                <tr key={tx.key} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 text-xs whitespace-nowrap text-muted-foreground">
                    {tx.date}
                  </td>
                  <td className="px-4 py-3 text-xs text-foreground">
                    {t(`onboarding.samples.accounts.${account.nameKey}`)}
                  </td>
                  <td className="px-4 py-3 text-xs text-foreground">
                    {tx.merchant}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {tx.category}
                  </td>
                  <td
                    className={cn(
                      "px-4 py-3 text-right font-mono text-xs font-medium whitespace-nowrap",
                      tx.amount < 0 ? "text-destructive-text" : "text-success-text",
                    )}
                  >
                    {formatSample(tx.amount, { signDisplay: "always" })}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs whitespace-nowrap text-muted-foreground">
                    {formatSample(tx.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* CTA: an account first; with one, its first transactions, added or imported. */}
      <div>
        {noAccounts ? (
          <Button className="gap-2" onClick={onAddAccount}>
            <Plus className="size-4" />
            {t("add-first-account")}
          </Button>
        ) : onImport ? (
          <FirstTransactionsActions
            className="justify-start"
            onAdd={onAddTransaction}
            addLabel={t("accounts-transactions-empty-add-first")}
            onImport={onImport}
          />
        ) : (
          <Button className="gap-2" onClick={onAddTransaction}>
            <Plus className="size-4" />
            {t("accounts-transactions-empty-add-first")}
          </Button>
        )}
      </div>
    </div>
  );
};

export default AccountsTransactionsEmptyState;
