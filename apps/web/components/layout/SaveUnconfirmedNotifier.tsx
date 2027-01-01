"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { toast } from "sonner";

import { isSaveUnconfirmedError } from "@/lib/api/errors";

/** Pressing Save again before the list was read answers the same, in the same toast. */
const TOAST_ID = "save-unconfirmed";
/** Long enough to look for the thing in the list behind the form. */
const TOAST_DURATION_MS = 20_000;

/**
 * Something was added and its answer got lost (`useAdditiveMutation`): it may be there already.
 * Says so for every form, which stays open as typed and shows no error of its own.
 */
export function SaveUnconfirmedNotifier() {
  const queryClient = useQueryClient();
  const t = useTranslations("saveUnconfirmed");

  useEffect(
    () =>
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        if (!isSaveUnconfirmedError(event.action.error)) return;
        toast.warning(t("title"), {
          description: t("description"),
          duration: TOAST_DURATION_MS,
          id: TOAST_ID,
        });
      }),
    [queryClient, t],
  );

  return null;
}
