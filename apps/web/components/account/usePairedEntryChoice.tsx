"use client";

import { useTranslations } from "next-intl";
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
import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";

type Choice = "keep" | "delete";

/** Only the server knows whether a writable, generated entry would be left behind. */
export function usePairedEntryChoice() {
  const t = useTranslations();
  const [answer, setAnswer] = useState<((value: Choice | null) => void) | null>(null);
  const run = async <T,>(save: (choice?: Choice) => Promise<T>) => {
    try {
      return await save();
    } catch (error) {
      if (getApiErrorCode(error) !== API_ERROR_CODE.TRANSFER_DECISION_REQUIRED) throw error;
      const choice = await new Promise<Choice | null>((resolve) => setAnswer(() => resolve));
      return choice === null ? null : save(choice);
    }
  };
  const dialog = (
    <AlertDialog open={answer !== null} onOpenChange={(open) => {
      if (!open) {
        answer?.(null);
        setAnswer(null);
      }
    }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("transferEdit.pairTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("transferEdit.pairDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction className="mt-2 sm:mt-0" onClick={() => answer?.("keep")}>{t("transferEdit.keep")}</AlertDialogAction>
          <AlertDialogAction className="bg-destructive text-destructive-foreground" onClick={() => answer?.("delete")}>{t("transferEdit.remove")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { dialog, run };
}
