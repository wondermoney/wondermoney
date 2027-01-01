"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type AddedEntryAnswer,
  type AddedEntryQuestion,
  addedEntryQuestion,
  type AddedEntryReply,
  addedEntryTexts,
} from "@/lib/account/added-entry-question";
import { effectiveAmount } from "@/lib/account/transaction-reimbursement";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { cn } from "@/lib/utils";
import { formatLocaleNumberInput, parseAmountInput } from "@/lib/utils/number";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

type Choice = "keep" | "delete";
type Answer = { choice: AddedEntryAnswer; received?: number };
type Asked = {
  /** Null on undo, which asks only whether to keep the entry. */
  about: AddedEntryQuestion | null;
  answer: (answer: Answer | null) => void;
};

/**
 * Only the server knows whether an entry added with a transfer would be left behind, or can't take the
 * payment's new amount. `run` saves, and when the server asks, asks the person and saves again: with
 * `choice` after an undo, with `reply` after a new amount. Null when they cancelled, and nothing was saved.
 *
 * `payments` are the rows the request is about: with one payment among them, the question names its amount.
 */
export function usePairedEntryChoice(payments: readonly Transaction[] = []) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const run = async <T,>(
    save: (choice?: Choice, reply?: AddedEntryReply) => Promise<T>,
  ) => {
    let request = () => save();
    for (;;) {
      try {
        return await request();
      } catch (error) {
        // Asked again when the payment or the entry changed while the person was deciding.
        const about = addedEntryQuestion(error);
        if (about === undefined) throw error;
        const answer = await new Promise<Answer | null>((resolve) =>
          setAsked({ about, answer: resolve }),
        );
        if (answer === null) return null;
        const { choice, received } = answer;
        request = () =>
          about
            ? save(undefined, {
                pairedEntry: choice,
                ...(received !== undefined && { pairedEntryAmount: received }),
                pairedEntryQuestion: about.question,
              })
            : save(choice === "delete" ? "delete" : "keep");
      }
    }
  };
  const dialog = (
    <AlertDialog
      open={asked !== null}
      onOpenChange={(open) => {
        if (open) return;
        asked?.answer(null);
        setAsked(null);
      }}
    >
      {asked && (
        <Question
          key={asked.about?.question}
          about={asked.about}
          transfer={onlyTransfer(payments)}
          onAnswer={asked.answer}
        />
      )}
    </AlertDialog>
  );
  return { dialog, run };
}

/** The one payment an undo or a deletion asks about, when there is only one. */
function onlyTransfer(payments: readonly Transaction[]) {
  if (payments.length === 1) return payments[0];
  const transfers = payments.filter(
    (row) => row.transactionTypeKey?.name === "TRANSFER_OUT",
  );
  return transfers.length === 1 ? transfers[0] : undefined;
}

const UNDO: AddedEntryAnswer[] = ["keep", "delete"];

function Question({
  about,
  transfer,
  onAnswer,
}: {
  about: AddedEntryQuestion | null;
  transfer?: Transaction;
  onAnswer: (answer: Answer) => void;
}) {
  const t = useTranslations();
  const tt = useTranslations("transferEdit");
  const locale = useLocale();
  const formatCurrency = useFormatCurrency();
  const [draft, setDraft] = useState(() =>
    about?.suggested == null ? "" : formatLocaleNumberInput(about.suggested, locale),
  );
  const answers = about?.answers ?? UNDO;
  const texts = about && addedEntryTexts(about);
  const needsReceived = about?.reason === "currency" && answers.includes("update");
  const received = needsReceived
    ? (parseAmountInput(draft, locale, about.entry.currency) ?? 0)
    : undefined;
  // The only answer: the edit is saved and the entry stays, or nothing happens.
  const confirms = answers.length === 1;
  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{tt(texts?.title ?? "pairTitle")}</AlertDialogTitle>
        <AlertDialogDescription>
          {about && texts
            ? tt(texts.description, {
                entry: formatCurrency(about.entry.amount, about.entry.currency),
                payment: formatCurrency(about.payment.amount, about.payment.currency),
              })
            : transfer
              ? tt("pairDescriptionOne", {
                  amount: formatCurrency(
                    Math.abs(effectiveAmount(transfer)),
                    transfer.settlementCurrencyKey.code,
                  ),
                })
              : tt("pairDescription")}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {needsReceived && (
        <label className="grid gap-2 text-sm">
          {tt("received")} ({about.entry.currency})
          <Input
            inputMode="decimal"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          {about.suggested === null && (
            <span className="text-muted-foreground">{tt("noRate")}</span>
          )}
        </label>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
        {answers.includes("keep") && (
          <AlertDialogAction
            className={cn(
              answers.includes("update") && buttonVariants({ variant: "secondary" }),
              "mt-2 sm:mt-0",
            )}
            onClick={() => onAnswer({ choice: "keep" })}
          >
            {confirms ? t("save") : tt("keep")}
          </AlertDialogAction>
        )}
        {answers.includes("update") && (
          <AlertDialogAction
            disabled={received !== undefined && !(received > 0)}
            onClick={() => onAnswer({ choice: "update", received })}
          >
            {tt("changed.update")}
          </AlertDialogAction>
        )}
        {answers.includes("delete") && (
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground"
            onClick={() => onAnswer({ choice: "delete" })}
          >
            {tt("remove")}
          </AlertDialogAction>
        )}
      </AlertDialogFooter>
    </AlertDialogContent>
  );
}
