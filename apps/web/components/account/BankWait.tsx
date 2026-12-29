"use client";

import { Landmark } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { badgeVariants } from "@/components/ui/badge";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { accountAccessErrorKey } from "@/lib/account/access-error-messages";
import { bankWaitAnswer, bankWaitState } from "@/lib/account/bank-wait";
import {
  isBankWaitGone,
  useAnswerBankWait,
} from "@/lib/api/account/useAnswerBankWait";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { isDemoReadOnlyError, isHouseholdReadOnlyError } from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { cn } from "@/lib/utils";

/**
 * "Waiting for the bank" or "Not sent by the bank" on an entry's row; opens its details, which say what
 * that means. Nothing for an entry still to come, or one already in the bank's balance.
 */
export function BankWaitBadge({
  transaction,
  onOpen,
  className,
}: {
  transaction: Transaction;
  onOpen: () => void;
  className?: string;
}) {
  const t = useTranslations("bankWait");
  const state = bankWaitState(transaction);
  if (state !== "waiting" && state !== "not_sent") return null;
  return (
    <button
      type="button"
      data-inline
      aria-haspopup="dialog"
      className={cn(
        badgeVariants({ variant: "secondary" }),
        "text-muted-foreground hover:text-foreground h-5 shrink-0 rounded-full px-2 text-xs font-normal whitespace-nowrap",
        className,
      )}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {t(state === "waiting" ? "waiting" : "not-sent")}
    </button>
  );
}

/** How an entry stands with the bank's balance and what that means, in its details. */
export function BankWaitStatus({ transaction }: { transaction: Transaction }) {
  const t = useTranslations("bankWait");
  const state = bankWaitState(transaction);
  if (!state) return null;
  // A hidden entry is in no expected balance, so nothing is said of when it counts.
  const counted = !transaction.hidden;
  const label =
    state === "waiting"
      ? t("waiting")
      : state === "not_sent"
        ? t("not-sent")
        : state === "in_balance"
          ? t("in-balance")
          : null;
  const note =
    state === "not_sent"
      ? [
          t("note-not-sent"),
          bankWaitAnswer(transaction) === null
            ? null
            : t("note-not-sent-answer"),
        ]
          .filter(Boolean)
          .join(" ")
      : state === "waiting" && counted
        ? t("note-waiting")
        : state === "upcoming" && counted
          ? t("note-upcoming")
          : null;
  if (!label && !note) return null;
  return (
    // Says the new state after an answer, which changes it in place.
    <div role="status" className="border-border space-y-1 border-b pb-3">
      {label ? <p className="text-sm font-medium">{label}</p> : null}
      {note ? <p className="text-muted-foreground text-sm">{note}</p> : null}
    </div>
  );
}

/** The answer in a row's menu, beside matching the entry with the bank's transaction. */
export function BankWaitMenuItem({ transaction }: { transaction: Transaction }) {
  const t = useTranslations("bankWait");
  const { answer } = useBankWaitAnswer();
  const included = bankWaitAnswer(transaction);
  if (included === null) return null;
  const label = t(bankWaitAnswerKey(included));
  return (
    <DropdownMenuItem
      className="flex items-center gap-2"
      onClick={async (event) => {
        event.stopPropagation();
        // The menu is gone by the time it is saved, so a toast says it was.
        if (await answer(transaction.transactionKey, included))
          toast.success(label);
      }}
    >
      <Landmark className="text-muted-foreground size-4" /> {label}
    </DropdownMenuItem>
  );
}

/** Which words offer the answer `included`. */
export const bankWaitAnswerKey = (included: boolean) =>
  included ? ("in-balance" as const) : ("not-in-balance" as const);

/** Gives an answer (`useAnswerBankWait`) and says why it was refused. True when it was saved. */
export function useBankWaitAnswer() {
  const t = useTranslations();
  const notifyIfRateLimited = useRateLimitToast();
  const { isPending, mutateAsync } = useAnswerBankWait();
  const answer = async (transactionKey: number, included: boolean) => {
    try {
      await mutateAsync({ included, transactionKey });
      return true;
    } catch (error) {
      if (notifyIfRateLimited(error)) return false;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
        });
      } else if (
        // A viewer's or a view-only member's refusal has its own toast (HouseholdReadOnlyNotifier).
        !accountAccessErrorKey(error) &&
        !isHouseholdReadOnlyError(error)
      ) {
        toast.error(
          t(
            isBankWaitGone(error)
              ? "bankWait.changed"
              : "transactionMatch.errors.failed",
          ),
        );
      }
      return false;
    }
  };
  return { answer, isPending };
}
