"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { Input } from "@/components/ui/input";
import { dateAfterMatch } from "@/lib/account/own-date";
import {
  enteredSide,
  matchRefusal,
  matchTransactionTitle,
} from "@/lib/account/transaction-match";
import { transactionTitle } from "@/lib/account/transaction-title";
import {
  invalidateMatchedTransactions,
  type MatchTransaction,
  useAnswerMatch,
  useMatchCandidates,
} from "@/lib/api/account/useTransactionMatch";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

const SEARCH_DEBOUNCE_MS = 300;

interface TransactionMatchDialogProps {
  /** The entered transaction, which stays; null while closed. */
  transaction: Transaction | null;
  /** `compare` answers the suggestion on the row; `choose` picks the bank's transaction by hand. */
  mode: "choose" | "compare";
  onClose: () => void;
}

/**
 * An entry beside the bank's transaction: the same payment, or two. A match keeps the entry with
 * the bank's amount and cannot be undone, so the two are always shown before the answer.
 */
export function TransactionMatchDialog({
  transaction,
  mode,
  onClose,
}: TransactionMatchDialogProps) {
  if (!transaction) return null;
  return (
    <MatchDialog
      key={`${transaction.transactionKey}-${mode}`}
      transaction={transaction}
      suggestion={mode === "compare" ? (transaction.matchSuggestion ?? null) : null}
      onClose={onClose}
    />
  );
}

function MatchDialog({
  transaction,
  suggestion,
  onClose,
}: {
  transaction: Transaction;
  suggestion: MatchTransaction | null;
  onClose: () => void;
}) {
  const t = useTranslations("transactionMatch");
  const tCommon = useTranslations();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const notifyIfRateLimited = useRateLimitToast();
  const answer = useAnswerMatch();
  const [chosen, setChosen] = useState<MatchTransaction | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const bank = suggestion ?? chosen;
  const sending = answer.isPending ? answer.variables?.answer : undefined;

  const submit = async (choice: "keep-both" | "match") => {
    if (!bank || answer.isPending) return;
    setRefusal(null);
    try {
      await answer.mutateAsync({
        answer: choice,
        bankTransactionId: bank.transactionKey,
        transactionKey: transaction.transactionKey,
      });
    } catch (error) {
      if (notifyIfRateLimited(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(tCommon("demo-read-only-title"), {
          description: tCommon("demo-read-only-description"),
        });
        return;
      }
      const reason = matchRefusal(error);
      setRefusal(
        reason.kind === "linked"
          ? t("errors.linked", {
              links: new Intl.ListFormat(locale, { type: "conjunction" }).format(
                reason.links.map((kind) => t(`links.${kind}`)),
              ),
            })
          : t(`errors.${reason.kind}`),
      );
      // The rows may have changed since they were listed.
      if (reason.kind === "not-possible")
        void invalidateMatchedTransactions(
          queryClient,
          transaction.transactionKey,
        );
      return;
    }
    void invalidateMatchedTransactions(queryClient, transaction.transactionKey);
    toast.success(t(choice === "match" ? "matched" : "kept-both"));
    onClose();
  };

  return (
    <DrawerDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dismissible={!answer.isPending}
      page={bank ? "compare" : "choose"}
      title={t(bank ? "title" : "choose-title")}
      description={t(bank ? "description" : "choose-description")}
      contentClassName="md:max-w-xl"
      footer={
        bank ? (
          <>
            <Button
              type="button"
              variant="outline"
              loading={sending === "keep-both"}
              disabled={answer.isPending}
              onClick={() => {
                if (suggestion) void submit("keep-both");
                else {
                  setRefusal(null);
                  setChosen(null);
                }
              }}
            >
              {t(suggestion ? "keep-both" : "back")}
            </Button>
            <Button
              type="button"
              loading={sending === "match"}
              disabled={answer.isPending}
              onClick={() => void submit("match")}
            >
              {t("match")}
            </Button>
          </>
        ) : undefined
      }
    >
      {bank ? (
        <Comparison
          bank={bank}
          date={dateAfterMatch(transaction, bank)}
          entered={enteredSide(transaction)}
          enteredTitle={transactionTitle(transaction, tCommon)}
          refusal={refusal}
        />
      ) : (
        <CandidatePicker
          transactionKey={transaction.transactionKey}
          onChoose={setChosen}
        />
      )}
    </DrawerDialog>
  );
}

function Comparison({
  bank,
  date,
  entered,
  enteredTitle,
  refusal,
}: {
  bank: MatchTransaction;
  /** The date the transaction that stays has. */
  date: string | null;
  entered: MatchTransaction;
  /** A transfer with no text is named after what it is; the bank's side says no type. */
  enteredTitle: string | null;
  refusal: string | null;
}) {
  const t = useTranslations("transactionMatch");
  const formatDate = useMatchDate();
  return (
    <div className="space-y-4">
      <div className="divide-border border-border divide-y border-y">
        <Side
          label={t("entered")}
          title={enteredTitle}
          transaction={entered}
        />
        <Side
          label={t(bank.pending ? "bank-pending" : "bank")}
          title={matchTransactionTitle(bank)}
          transaction={bank}
        />
      </div>
      <p className="text-sm">
        {t.rich("keeps", {
          amount: () => (
            <Amount
              value={bank.settlementAmount}
              currency={bank.settlementCurrencyKey?.code}
              className="font-mono"
            />
          ),
          date: formatDate({ transactionDate: date }),
        })}
      </p>
      <p className="text-muted-foreground text-sm">{t("no-undo")}</p>
      {refusal ? (
        <p role="alert" className="text-destructive-text text-sm">
          {refusal}
        </p>
      ) : null}
    </div>
  );
}

function Side({
  label,
  title,
  transaction,
}: {
  label: string;
  title: string | null;
  transaction: MatchTransaction;
}) {
  const formatDate = useMatchDate();
  return (
    <section className="space-y-1 py-3" aria-label={label}>
      <h3 className="text-muted-foreground text-xs">{label}</h3>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium break-words">{title ?? "—"}</p>
          {transaction.description?.trim() &&
          transaction.description.trim() !== title ? (
            <p className="text-muted-foreground text-xs break-words">
              {transaction.description}
            </p>
          ) : null}
          <p className="text-muted-foreground text-xs">
            {formatDate(transaction)}
          </p>
        </div>
        <Amount
          value={transaction.settlementAmount}
          currency={transaction.settlementCurrencyKey?.code}
          className="shrink-0 font-mono text-sm"
        />
      </div>
    </section>
  );
}

function CandidatePicker({
  transactionKey,
  onChoose,
}: {
  transactionKey: number;
  onChoose: (transaction: MatchTransaction) => void;
}) {
  const t = useTranslations("transactionMatch");
  const tCommon = useTranslations();
  const formatDate = useMatchDate();
  const [search, setSearch] = useState("");
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setSettled(search.trim()),
      SEARCH_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [search]);
  const candidates = useMatchCandidates(transactionKey, settled);
  const list = candidates.data ?? [];

  return (
    <div className="space-y-3">
      <Input
        type="search"
        aria-label={t("search-label")}
        placeholder={t("search-placeholder")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {candidates.isPending ? (
        <p className="text-muted-foreground text-sm" aria-live="polite">
          {tCommon("loading")}
        </p>
      ) : candidates.isError ? (
        <div className="flex items-center gap-2" role="status">
          <p className="text-destructive-text text-sm">{t("errors.load")}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            loading={candidates.isFetching}
            onClick={() => void candidates.refetch()}
          >
            {tCommon("try-again")}
          </Button>
        </div>
      ) : list.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {settled ? t("empty-search", { search: settled }) : t("empty")}
        </p>
      ) : (
        <ul className="divide-border border-border divide-y border-y">
          {list.map((candidate) => (
            <li key={candidate.transactionKey}>
              <button
                type="button"
                className="hover:bg-accent focus-visible:ring-ring flex min-h-11 w-full items-center justify-between gap-3 px-2 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                onClick={() => onChoose(candidate)}
              >
                <span className="min-w-0 space-y-0.5">
                  <span className="block truncate text-sm">
                    {matchTransactionTitle(candidate) ?? "—"}
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    {[
                      formatDate(candidate),
                      candidate.pending ? t("pending") : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Amount
                  value={candidate.settlementAmount}
                  currency={candidate.settlementCurrencyKey?.code}
                  className="shrink-0 font-mono text-sm"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function useMatchDate() {
  const formatShortDate = useFormatShortDate();
  return ({ transactionDate }: Pick<MatchTransaction, "transactionDate">) =>
    transactionDate
      ? formatShortDate(transactionDisplayDate(transactionDate), {
          alwaysShowYear: true,
        })
      : "—";
}
