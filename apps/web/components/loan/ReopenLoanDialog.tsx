"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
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
import {
  isAnswerLost,
  isDemoReadOnlyError,
  isHouseholdReadOnlyError,
} from "@/lib/api/errors";
import { invalidateAfterLoanChange } from "@/lib/api/loan/loanInvalidation";
import type { LoanDetail } from "@/lib/api/loan/types";
import useUpdateLoan from "@/lib/api/loan/useUpdateLoan";

/** Asks first: no screen can close the loan again, and its debt counts in net worth from now on. */
export default function ReopenLoanDialog({
  loan,
  open,
  onOpenChange,
}: {
  loan: Pick<LoanDetail, "loanKey" | "status">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("loans");
  const tCommon = useTranslations();
  const queryClient = useQueryClient();
  const update = useUpdateLoan();

  const reopen = async () => {
    try {
      await update.mutateAsync({
        loanId: loan.loanKey,
        payload: { status: "ACTIVE" },
      });
      onOpenChange(false);
    } catch (error) {
      // HouseholdReadOnlyNotifier already tells a viewer why.
      if (isHouseholdReadOnlyError(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(tCommon("demo-read-only-title"), {
          description: tCommon("demo-read-only-description"),
        });
        return;
      }
      if (isAnswerLost(error)) {
        // It may be open again: read it, which closes this dialog if it is.
        void invalidateAfterLoanChange(queryClient, loan.loanKey);
        toast.error(t("detail.reopen.unknown"));
        return;
      }
      toast.error(t("detail.reopen.failed"));
    }
  };

  return (
    <AlertDialog
      open={open && loan.status !== "ACTIVE"}
      onOpenChange={(next) => {
        if (!update.isPending) onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("detail.reopen.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("detail.reopen.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={update.isPending}>
            {tCommon("cancel")}
          </AlertDialogCancel>
          <Button
            type="button"
            loading={update.isPending}
            onClick={() => void reopen()}
          >
            {t("actions.reopen")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
