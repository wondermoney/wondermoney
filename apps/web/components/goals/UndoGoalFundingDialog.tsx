"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import useUndoGoalFunding from "@/lib/api/goals/useUndoGoalFunding";

/** Asks before a goal gets back what it paid toward a transaction. */
export default function UndoGoalFundingDialog({
  amount,
  goalKey,
  goalTransactionFundingKey,
  onClose,
}: {
  /** As the activity shows it, in the goal's currency. */
  readonly amount: string;
  readonly goalKey: number;
  readonly goalTransactionFundingKey: number;
  readonly onClose: () => void;
}) {
  const t = useTranslations();
  const mutation = useUndoGoalFunding(goalKey);
  const undoing = useRef(false);
  const [pending, setPending] = useState(false);

  const undo = async () => {
    if (undoing.current) return;
    undoing.current = true;
    setPending(true);
    try {
      await mutation.mutateAsync(goalTransactionFundingKey);
      toast.success(t("goals.goal-activity-transaction_funding_reversed"));
    } catch (error) {
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
        });
      } else {
        toast.error(t("goals.undo-funding-error"));
      }
    } finally {
      undoing.current = false;
      // Closed after an error too: the activity is read again and says whether it was undone.
      onClose();
    }
  };

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !undoing.current) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("goals.undo-funding-title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("goals.undo-funding-description", { amount })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("cancel")}</AlertDialogCancel>
          <Button type="button" loading={pending} onClick={() => void undo()}>
            {t("goals.undo-funding")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
