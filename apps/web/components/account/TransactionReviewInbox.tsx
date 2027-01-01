"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useMemo, useState } from "react";

import { PageHeader } from "@/components/layout/PageHeader";
import { MerchantAvatar } from "@/components/merchant/MerchantAvatar";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/RuledSection";
import { Link } from "@/i18n/navigation";
import {
  getTransactionReviewBuckets,
  groupTransactionsByMerchant,
} from "@/lib/account/transaction-review-groups";
import type { Transaction } from "@/lib/api/account/useTransactions";
import type { Category } from "@/lib/api/category/useCategories";

import { TransactionMatchDialog } from "./TransactionMatchDialog";
import { TransactionMatchReviewRow } from "./TransactionMatchReviewRow";
import TransactionReviewEmptyState from "./TransactionReviewEmptyState";
import TransactionReviewRow from "./TransactionReviewRow";
import { useTransactionReviewActions } from "./useTransactionReviewActions";

interface TransactionReviewInboxProps {
  categories: Category[];
  /** The rows loaded so far: the first pages of the unreviewed list. */
  transactions: Transaction[];
  /** The server has more unreviewed rows than {@link transactions} holds. */
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  /** Every unreviewed row the list matches, loaded or not. */
  serverTotal?: number;
}

export default function TransactionReviewInbox({
  categories,
  transactions,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  serverTotal,
}: TransactionReviewInboxProps) {
  const t = useTranslations();
  const buckets = useMemo(
    () => getTransactionReviewBuckets(transactions),
    [transactions],
  );
  const suggestedGroups = useMemo(
    () =>
      groupTransactionsByMerchant(buckets.suggestedCategory, t).map((group) => ({
        ...group,
        key: `${group.label.toLowerCase()}::${group.settlementCurrencyCode.toLowerCase()}`,
        // The group is named after its merchant when its rows have one.
        merchant: group.transactions.find((transaction) =>
          transaction.transactionMerchantKey?.name.trim(),
        )?.transactionMerchantKey,
      })),
    [buckets.suggestedCategory, t],
  );
  const { approveTransactions, categorizeTransactions, isTransactionPending } =
    useTransactionReviewActions();
  const [comparing, setComparing] = useState<Transaction | null>(null);
  const hasPendingSuggested = buckets.suggestedCategory.some((transaction) =>
    isTransactionPending(transaction),
  );

  // Never "all reviewed" while pages remain: every loaded row can be done with more on the next
  // page. The server lists only rows this member can change (`unreviewedOnly`).
  if (buckets.totalUnreviewed === 0 && !hasMore)
    return <TransactionReviewEmptyState />;

  // While pages remain, the loaded rows are only the first of them: the count left is
  // the server's, and the split into the two sections is only known once all are in.
  const remaining =
    hasMore && serverTotal !== undefined
      ? Math.max(serverTotal, buckets.totalUnreviewed)
      : buckets.totalUnreviewed;

  const leadFigure = (chunks: ReactNode) => (
    <span className="text-foreground block font-mono text-4xl leading-tight font-medium tracking-tight sm:text-5xl lg:text-6xl">
      {chunks}
    </span>
  );
  const figure = (chunks: ReactNode) => (
    <span className="text-foreground block font-mono text-lg">{chunks}</span>
  );

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-6">
        <PageHeader
          title={t("transaction-review-title")}
          actions={
            <Button asChild variant="secondary">
              <Link href="/accounts/transactions">{t("view-all")}</Link>
            </Button>
          }
        />
        <p className="text-muted-foreground text-sm">
          {t.rich("transaction-review-left", {
            count: remaining,
            figure: leadFigure,
          })}
        </p>
        {hasMore ? null : (
          <ul className="text-muted-foreground flex flex-wrap gap-x-8 gap-y-4 text-sm">
            {buckets.possibleMatches.length > 0 ? (
              <li>
                {t.rich("transactionMatch.review-count", {
                  count: buckets.possibleMatches.length,
                  figure,
                })}
              </li>
            ) : null}
            <li>
              {t.rich("transaction-review-needs-category-count", {
                count: buckets.needsCategory.length,
                figure,
              })}
            </li>
            <li>
              {t.rich("transaction-review-suggested-count", {
                count: buckets.suggestedCategory.length,
                figure,
              })}
            </li>
          </ul>
        )}
      </div>

      {buckets.possibleMatches.length > 0 && (
        <Section
          id="review-possible-matches"
          title={t("transactionMatch.review-title")}
        >
          <p className="text-muted-foreground -mt-4 mb-4 max-w-prose text-sm">
            {t("transactionMatch.review-description")}
          </p>
          <ul className="divide-border border-border divide-y border-y">
            {buckets.possibleMatches.map((transaction) => (
              <li key={transaction.transactionKey}>
                <TransactionMatchReviewRow
                  transaction={transaction}
                  onCompare={() => setComparing(transaction)}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}
      <TransactionMatchDialog
        transaction={comparing}
        mode="compare"
        onClose={() => setComparing(null)}
      />

      {buckets.needsCategory.length > 0 && (
        <Section
          id="review-needs-category"
          title={t("transaction-review-needs-category-title")}
        >
          <p className="text-muted-foreground -mt-4 mb-4 max-w-prose text-sm">
            {t("transaction-review-needs-category-description")}
          </p>
          <ul className="divide-border border-border divide-y border-y">
            {buckets.needsCategory.map((transaction) => (
              <li key={transaction.transactionKey}>
                <TransactionReviewRow
                  categories={categories}
                  isPending={isTransactionPending(transaction)}
                  mode="needs-category"
                  onApprove={() => approveTransactions([transaction])}
                  onCategorize={(categoryId) =>
                    categorizeTransactions([transaction], categoryId)
                  }
                  transaction={transaction}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {buckets.suggestedCategory.length > 0 && (
        <Section
          id="review-suggested"
          title={t("transaction-review-suggested-title")}
          aside={
            <Button
              type="button"
              onClick={() => approveTransactions(buckets.suggestedCategory)}
              disabled={hasPendingSuggested}
              loading={hasPendingSuggested}
            >
              {t("transaction-review-approve-all")}
            </Button>
          }
        >
          <p className="text-muted-foreground -mt-4 mb-4 max-w-prose text-sm">
            {t("transaction-review-suggested-description")}
          </p>
          {/* One list for the section. A merchant with several transactions
              gets a header row carrying its count and a batch approve, so the
              action sits beside what it acts on. */}
          <ul className="divide-border border-border divide-y border-y">
            {suggestedGroups.map((group) => {
              const groupPending = group.transactions.some((transaction) =>
                isTransactionPending(transaction),
              );
              return (
                <li key={group.key}>
                  {group.transactions.length > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3">
                      <div className="flex min-w-0 flex-1 basis-40 items-center gap-2">
                        {group.merchant ? (
                          <MerchantAvatar merchant={group.merchant} />
                        ) : null}
                        <h3 className="text-foreground truncate text-sm font-medium">
                          {group.label}
                        </h3>
                        <span className="text-muted-foreground shrink-0 text-sm">
                          {t("transaction-review-group-summary", {
                            count: group.transactions.length,
                          })}
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="shrink-0"
                        disabled={groupPending}
                        loading={groupPending}
                        onClick={() => approveTransactions(group.transactions)}
                      >
                        {t("transaction-review-approve-group", {
                          count: group.transactions.length,
                        })}
                      </Button>
                    </div>
                  )}
                  <ul className="divide-border divide-y">
                    {group.transactions.map((transaction) => (
                      <li key={transaction.transactionKey}>
                        <TransactionReviewRow
                          categories={categories}
                          isPending={isTransactionPending(transaction)}
                          mode="suggested"
                          onApprove={() => approveTransactions([transaction])}
                          onCategorize={(categoryId) =>
                            categorizeTransactions([transaction], categoryId)
                          }
                          transaction={transaction}
                        />
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {hasMore && onLoadMore ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={onLoadMore}
            disabled={isLoadingMore}
          >
            {isLoadingMore ? t("loading") : t("load-more")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
