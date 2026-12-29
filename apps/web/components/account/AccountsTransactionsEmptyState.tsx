"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { FirstTransactionsActions } from "@/components/account/FirstTransactionsActions";
import { useSampleTransactions } from "@/components/onboarding/tour-parts";
import { PreviewCard, PreviewTable } from "@/components/preview/PreviewCard";
import { Button } from "@/components/ui/button";
import { TableCell } from "@/components/ui/Table/Cell";
import { TableHead } from "@/components/ui/Table/Head";
import { TableRow } from "@/components/ui/Table/Row";
import { PREVIEW_ACCOUNTS } from "@/lib/preview/sample-accounts";
import { useSampleMoney } from "@/lib/preview/useSampleMoney";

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
          <h1 className="text-foreground text-xl font-semibold tracking-tight">
            {t("transactions")}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {noAccounts
              ? t("accounts-transactions-no-account-description")
              : t("accounts-transactions-empty-description")}
          </p>
        </div>
      </div>

      {/* CTA: an account first; with one, its first transactions, added or imported. */}
      <div>
        {noAccounts ? (
          <Button className="max-sm:min-h-11" onClick={onAddAccount}>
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
          <Button className="max-sm:min-h-11" onClick={onAddTransaction}>
            <Plus className="size-4" />
            {t("accounts-transactions-empty-add-first")}
          </Button>
        )}
      </div>

      {/* Preview */}
      <PreviewCard title={t("transactions")}>
        <PreviewTable>
          <thead>
            <TableRow>
              <TableHead scope="col">{t("date")}</TableHead>
              <TableHead scope="col">{t("account")}</TableHead>
              <TableHead scope="col">{t("merchant")}</TableHead>
              <TableHead scope="col">{t("category")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("amount")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("balance")}
              </TableHead>
            </TableRow>
          </thead>
          <tbody>
            {rows.map((tx) => (
              <TableRow key={tx.key} className="last:border-0">
                <TableCell
                  mobileLabel={t("date")}
                  className="text-muted-foreground text-xs whitespace-nowrap"
                >
                  {tx.date}
                </TableCell>
                <TableCell
                  mobileLabel={t("account")}
                  className="text-foreground text-xs"
                >
                  {t(`onboarding.samples.accounts.${account.nameKey}`)}
                </TableCell>
                <TableCell
                  mobileLabel={t("merchant")}
                  className="text-foreground text-xs"
                >
                  {tx.merchant}
                </TableCell>
                <TableCell
                  mobileLabel={t("category")}
                  className="text-muted-foreground text-xs"
                >
                  {tx.category}
                </TableCell>
                <TableCell
                  mobileLabel={t("amount")}
                  className="text-right font-mono text-xs font-medium whitespace-nowrap"
                >
                  <span
                    className={
                      tx.amount > 0 ? "text-success-text" : "text-foreground"
                    }
                  >
                    {formatSample(tx.amount, { signDisplay: "exceptZero" })}
                  </span>
                </TableCell>
                <TableCell
                  mobileLabel={t("balance")}
                  className="text-muted-foreground text-right font-mono text-xs whitespace-nowrap"
                >
                  {formatSample(tx.balance)}
                </TableCell>
              </TableRow>
            ))}
          </tbody>
        </PreviewTable>
      </PreviewCard>
    </div>
  );
};

export default AccountsTransactionsEmptyState;
