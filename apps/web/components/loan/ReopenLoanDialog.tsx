"use client";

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
import { isDemoReadOnlyError, isHouseholdReadOnlyError } from "@/lib/api/errors";
import useUpdateLoan from "@/lib/api/loan/useUpdateLoan";

/** Asks first: no screen can close the loan again, and its debt counts in net worth from now on. */
export default function ReopenLoanDialog({
  loanKey,
  open,
  onOpenChange,
}: {
  loanKey: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("loans");
  const tCommon = useTranslations();
  const update = useUpdateLoan();

  const reopen = async () => {
    try {
      await update.mutateAsync({
        loanId: loanKey,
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
      toast.error(t("detail.reopen.failed"));
    }
  };

  return (
    <AlertDialog
      open={open}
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
