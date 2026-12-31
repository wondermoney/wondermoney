"use client";

import {
  isBelowSmallestAmount,
  roundDownToCurrency,
  smallestAmount,
} from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { toast } from "sonner";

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
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import useDeleteGoal from "@/lib/api/goals/useDeleteGoal";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";

type ArchiveGoalDialogProps = {
  readonly availableAmount: number;
  readonly currencyCode?: string;
  readonly goalKey: number;
  readonly isOpen: boolean;
  readonly onMoveMoneyOut: () => void;
  readonly onOpenChange: (open: boolean) => void;
};

export default function ArchiveGoalDialog({
  availableAmount,
  currencyCode,
  goalKey,
  isOpen,
  onMoveMoneyOut,
  onOpenChange,
}: ArchiveGoalDialogProps) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const router = useRouter();
  const mutation = useDeleteGoal(goalKey);
  const hasBalance = availableAmount > 0;
  const code = currencyCode ?? "";
  const isOnlyRest = isBelowSmallestAmount(availableAmount, code);
  const archiving = useRef(false);
  const [pending, setPending] = useState(false);

  const archive = async () => {
    if (archiving.current || hasBalance) return;
    archiving.current = true;
    setPending(true);
    try {
      await mutation.mutateAsync();
      toast.success(t("goals.archive-success"));
      onOpenChange(false);
      router.push("/goals");
    } catch (error) {
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
        });
        return;
      }
      toast.error(t("goals.archive-error"));
    } finally {
      archiving.current = false;
      setPending(false);
    }
  };

  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => {
      if (!archiving.current) onOpenChange(open);
    }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("goals.archive-confirm-title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {hasBalance
              ? t(
                  isOnlyRest
                    ? "goals.confirm-archive-with-rest"
                    : "goals.confirm-archive-with-balance",
                  {
                    amount: formatGoalCurrency(
                      isOnlyRest
                        ? smallestAmount(code)
                        : roundDownToCurrency(availableAmount, code),
                      currencyCode,
                      locale,
                    ),
                  },
                )
              : t("goals.archive-confirm-description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("cancel")}</AlertDialogCancel>
          {hasBalance ? (
            <AlertDialogAction onClick={onMoveMoneyOut}>
              {t("goals.move-money-out")}
            </AlertDialogAction>
          ) : (
            <Button
              type="button"
              variant="destructive"
              loading={pending}
              onClick={() => void archive()}
            >
              {t("goals.archive")}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
